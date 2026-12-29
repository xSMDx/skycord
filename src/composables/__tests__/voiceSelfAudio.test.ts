/**
 * Your own Mute and Deafen, and what you set for each person, hold.
 *
 * Two reports from 2026-12-09.
 *
 * Settings did not stick. User Volume, Stream Volume and a person's local
 * Mute lived in a map in memory, so a reload or an app restart forgot them,
 * though the stream-volume spec says they are "remembered per person". Mute
 * and Deafen were the call's own state, set back to off by every leave, and
 * what you chose outside a call never reached the call you then joined.
 *
 * Deafen leaked after a reconnect. When the media connection dropped, the
 * rejoin opened the microphone whatever you had chosen, so a muted or
 * deafened person was back on the air. And livekit-client answers every new
 * microphone (or screen sound) capture with Room.startAudio, which sets
 * `muted = false` on every remote audio element in the room: any voice
 * already playing by then was heard by someone still deafened.
 *
 * The real useVoice runs against a fake LiveKit room whose microphone does
 * what the SDK's does: the first capture on a room runs startAudio.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

/** The chimes for someone else arriving and leaving, to count. */
const chimes = vi.hoisted(() => ({ userJoin: vi.fn(), userLeave: vi.fn() }))

vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return {
    connected: ref(false),
    getSocket: () => ({ emit: () => {} }),
    emitCallJoin: () => {}, emitCallLeave: () => {}, emitCallRejoin: () => {},
    callServerMoved: ref(null),
    soundCallJoin: () => {}, soundCallLeave: () => {},
    soundUserJoin: chimes.userJoin, soundUserLeave: chimes.userLeave,
    soundMute: () => {}, soundUnmute: () => {},
    soundDeafen: () => {}, soundUndeafen: () => {},
  }
})

interface FakeEl {
  volume: number
  muted: boolean
  autoplay: boolean
  style: Record<string, string>
  inDom: boolean
  remove: () => void
  srcObject: { getAudioTracks: () => Array<{ id: string; kind: string }> }
}
interface FakeTrack {
  kind: 'audio' | 'video'
  sid: string
  source: string
  el: FakeEl
  attached: FakeEl[]
  attach: () => FakeEl
  detach: () => FakeEl[]
}
interface FakePub {
  trackSid: string
  source: string
  kind: 'audio' | 'video'
  trackName: string
  desired: boolean
  track?: FakeTrack
  readonly isDesired: boolean
  setSubscribed: (on: boolean) => void
  setVideoQuality: () => void
  setEnabled: () => void
}
interface FakePerson {
  identity: string
  name: string
  isSpeaking: boolean
  isMicrophoneEnabled: boolean
  trackPublications: Map<string, FakePub>
  readonly videoTrackPublications: Map<string, FakePub>
}
interface FakeMic {
  micTrack: boolean
  micOn: boolean
  readonly isMicrophoneEnabled: boolean
  setMicrophoneEnabled: ReturnType<typeof vi.fn>
}
interface FakeRoomShape {
  connect: ReturnType<typeof vi.fn>
  localParticipant: FakeMic
  remoteParticipants: Map<string, FakePerson>
  emit: (event: string, ...args: unknown[]) => void
  subscribe: (identity: string, pub: FakePub) => FakeEl
  startAudio: () => void
}

const h = vi.hoisted(() => ({
  getVoiceToken: vi.fn(),
  rooms: [] as FakeRoomShape[],
  seed: (() => ({})) as () => Record<string, FakePub[]>,
  person: null as unknown as (identity: string, pubs: FakePub[]) => FakePerson,
  /** Held, the first microphone capture on a room waits here. */
  micGate: null as Promise<void> | null,
  /** Set, the first microphone capture on a room fails with it. */
  micError: null as Error | null,
}))

vi.mock('../useApi', () => ({
  useApi: () => ({ getVoiceToken: h.getVoiceToken, moveVoiceCall: vi.fn() }),
}))

vi.mock('livekit-client', async (importOriginal) => {
  const real = await importOriginal<typeof import('livekit-client')>()
  const { RoomEvent } = real

  h.person = (identity, pubs) => ({
    identity, name: identity, isSpeaking: false, isMicrophoneEnabled: true,
    trackPublications: new Map(pubs.map(p => [p.trackSid, p])),
    get videoTrackPublications() {
      return new Map([...this.trackPublications].filter(([, p]) => p.kind === 'video'))
    },
  })

  const fakeTrack = (pub: FakePub): FakeTrack => {
    let volume = 1
    const mediaTrack = { id: pub.trackSid, kind: 'audio' }
    const el: FakeEl = {
      get volume() { return volume },
      // As HTMLMediaElement: anything outside 0..1 is an IndexSizeError.
      set volume(v: number) {
        if (!(v >= 0 && v <= 1)) throw new RangeError(`volume ${v} is outside [0, 1]`)
        volume = v
      },
      muted: false, autoplay: false, style: {}, inDom: false,
      remove: () => { el.inDom = false },
      srcObject: { getAudioTracks: () => (pub.kind === 'audio' ? [mediaTrack] : []) },
    }
    const t: FakeTrack = {
      kind: pub.kind, sid: pub.trackSid, source: pub.source, el, attached: [],
      // As Track.attach -> attachToElement: an element holding an audio track
      // is set to play, `muted = false`.
      attach: () => {
        if (!t.attached.includes(el)) t.attached.push(el)
        el.muted = false
        return el
      },
      detach: () => { const out = t.attached; t.attached = []; return out },
    }
    return t
  }

  class FakeRoom implements FakeRoomShape {
    private handlers = new Map<string, Array<(...args: unknown[]) => void>>()
    private autoSubscribe = true
    localParticipant: FakeMic
    remoteParticipants = new Map<string, FakePerson>()

    constructor() {
      h.rooms.push(this)
      const lp: FakeMic & Record<string, unknown> = {
        identity: 'me', name: 'Me', isSpeaking: false,
        micTrack: false, micOn: false,
        get isMicrophoneEnabled() { return lp.micOn },
        /**
         * As LocalParticipant.setMicrophoneEnabled: with no microphone track
         * yet, turning it on captures one (createTracks), which emits
         * AudioStreamAcquired, which the Room answers with startAudio. Off,
         * and on again, mutes and unmutes the same track: no new capture.
         */
        setMicrophoneEnabled: vi.fn(async (on: boolean) => {
          if (on && !lp.micTrack) {
            if (h.micGate) await h.micGate
            if (h.micError) throw h.micError
            lp.micTrack = true
            this.startAudio()
          }
          lp.micOn = on
        }),
        getTrackPublication: () => undefined,
      }
      this.localParticipant = lp
    }
    on(event: string, fn: (...args: unknown[]) => void) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn])
      return this
    }
    emit(event: string, ...args: unknown[]) { this.handlers.get(event)?.forEach(fn => fn(...args)) }

    connect = vi.fn(async (_url: string, _token: string, opts?: { autoSubscribe?: boolean }) => {
      this.autoSubscribe = opts?.autoSubscribe ?? true
      for (const [identity, pubs] of Object.entries(h.seed())) {
        pubs.forEach(p => { p.desired = this.autoSubscribe })
        this.remoteParticipants.set(identity, h.person(identity, pubs))
      }
      this.emit(RoomEvent.Connected)
    })
    disconnect = vi.fn(async () => {})

    subscribe(identity: string, pub: FakePub): FakeEl {
      const p = this.remoteParticipants.get(identity)!
      pub.track = fakeTrack(pub)
      this.emit(RoomEvent.TrackSubscribed, pub.track, pub, p)
      return pub.track.el
    }

    /**
     * Room.startAudio in livekit-client 2.20: every element attached to every
     * remote audio track in the room, `muted = false`, then play(). The Room
     * runs it on the local participant's AudioStreamAcquired — every new
     * microphone capture, and a screen share with sound — and, on iOS, each
     * time the page becomes visible again.
     */
    startAudio() {
      this.remoteParticipants.forEach(p => p.trackPublications.forEach(pub => {
        if (pub.kind === 'audio' && pub.track) pub.track.attached.forEach(el => { el.muted = false })
      }))
    }
  }
  return { ...real, Room: FakeRoom }
})

/** A storage that keeps what it is given, as the browser's does across a reload. */
const store = new Map<string, string>()
const memoryStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size },
} as unknown as Storage

let Track: typeof import('livekit-client').Track
let RoomEvent: typeof import('livekit-client').RoomEvent
let nextTick: typeof import('vue').nextTick
let V: typeof import('../useVoice')
let SA: typeof import('../useSelfAudio')
let music: typeof import('../useMusic').music
let MUSIC_IDENTITY: string
let setVoiceSettings: typeof import('../useVoiceSettings').setVoiceSettings

/** The modules under test, imported afresh: a page reload, or an app restart. */
const boot = async () => {
  ;({ Track, RoomEvent } = await import('livekit-client'))
  ;({ nextTick } = await import('vue'))
  V = await import('../useVoice')
  SA = await import('../useSelfAudio')
  ;({ music, MUSIC_IDENTITY } = await import('../useMusic'))
  ;({ setVoiceSettings } = await import('../useVoiceSettings'))
}
const reload = async () => {
  await V.useVoice().leave()
  vi.resetModules()
  await boot()
}

beforeAll(async () => {
  globalThis.localStorage = memoryStorage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: inertEl,
    querySelector: () => null,
    head: inertEl(),
    body: {
      appendChild: (el: FakeEl) => { el.inDom = true; return el },
      contains: (el: FakeEl) => el.inDom,
    },
    addEventListener() {}, removeEventListener() {},
  } as unknown as Document
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
  await boot()
})

let sid = 0
const pubOf = (source: string, kind: 'audio' | 'video', trackSid = `TR_${++sid}`): FakePub => {
  const p: FakePub = {
    trackSid, source, kind, trackName: '',
    desired: false,
    get isDesired() { return p.desired },
    setSubscribed: (on: boolean) => { p.desired = on },
    setVideoQuality: () => {},
    setEnabled: () => {},
  }
  return p
}
const mic = (trackSid?: string) => pubOf(Track.Source.Microphone, 'audio', trackSid)
const screen = (trackSid?: string) => pubOf(Track.Source.ScreenShare, 'video', trackSid)
const screenAudio = (trackSid?: string) => pubOf(Track.Source.ScreenShareAudio, 'audio', trackSid)

/** Whether this element is putting sound out of the speakers. */
const audible = (el: FakeEl) => !el.muted && el.volume > 0

const token = (extra: Record<string, unknown> = {}) =>
  ({ token: 't', url: 'wss://sfu.test', voiceServer: null, voiceActivity: true, ...extra })

const join = async (extra: Record<string, unknown> = {}) => {
  h.getVoiceToken.mockResolvedValue(token(extra))
  await V.useVoice().connect('c1', 'channel', 'Lounge')
  await vi.waitFor(() => expect(V.voice.connected).toBe(true))
  return h.rooms.at(-1)!
}

/** The media connection drops; the app rejoins. Resolves once it is back. */
const dropAndRejoin = async (room: FakeRoomShape) => {
  const before = h.rooms.length
  room.emit(RoomEvent.Disconnected)
  await vi.waitFor(() => expect(h.rooms.length).toBe(before + 1))
  await vi.waitFor(() => expect(V.voice.connected).toBe(true))
  return h.rooms.at(-1)!
}

const stageOf = (el: FakeEl) => {
  const id = el.srcObject.getAudioTracks()[0]?.id
  return V.debugAudio().audioElements.find(e => e.sid === id)?.stageGain
}

beforeEach(async () => {
  h.rooms.length = 0
  h.seed = () => ({})
  h.micGate = null
  h.micError = null
  h.getVoiceToken.mockReset()
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  // A secure page: the microphone can be asked for.
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [] })) },
  })
  // Push to talk listens for its key on the window.
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, matchMedia: globalThis.matchMedia })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  // Start every test unmuted and undeafened, through the controls themselves,
  // then forget everything stored.
  const self = SA.useSelfAudio()
  if (self.deafened.value) self.toggleDeafen()
  if (self.muted.value) self.toggleMute()
  for (const id of Object.keys(V.userPrefs)) delete V.userPrefs[id]
  setVoiceSettings({ inputMode: 'voice' })
  store.clear()
})
afterEach(async () => {
  await V.useVoice().leave()
  music.listeningTo = null
  await nextTick()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ── 2. Deafen and Mute through a reconnect ────────────────────────────────

describe('a deafened person stays deaf through a reconnect', () => {
  it('voices that arrive before the rejoin opens the microphone stay silent', async () => {
    h.seed = () => ({ u1: [mic('M1')] })
    const first = await join()
    const el1 = first.subscribe('u1', [...first.remoteParticipants.get('u1')!.trackPublications.values()][0])
    V.useVoice().toggleDeafen()
    expect(audible(el1)).toBe(false)

    // The rejoin's first microphone capture is held open, as getUserMedia
    // is, while the voices in the room are already arriving.
    let release!: () => void
    h.micGate = new Promise<void>(r => { release = r })
    const m1 = mic('M1')
    h.seed = () => ({ u1: [m1] })
    first.emit(RoomEvent.Disconnected)
    await vi.waitFor(() => expect(h.rooms).toHaveLength(2))
    const second = h.rooms[1]
    await vi.waitFor(() => expect(second.remoteParticipants.has('u1')).toBe(true))
    const el2 = second.subscribe('u1', m1)
    expect(audible(el2)).toBe(false)

    release()
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))
    await nextTick()

    expect(V.voice.localDeafened).toBe(true)
    expect(audible(el2)).toBe(false)
  })

  it('the rejoin does not open the microphone, and undeafening gives back the mute you had', async () => {
    const first = await join()
    V.useVoice().toggleMute()
    V.useVoice().toggleDeafen()

    const second = await dropAndRejoin(first)
    expect(second.localParticipant.micOn).toBe(false)
    expect(V.voice.localDeafened).toBe(true)
    expect(V.voice.localMuted).toBe(true)

    // Muted before deafening, so muted after.
    V.useVoice().toggleDeafen()
    await nextTick()
    expect(V.voice.localDeafened).toBe(false)
    expect(V.voice.localMuted).toBe(true)
    expect(second.localParticipant.micOn).toBe(false)
  })

  it('undeafening after the rejoin puts you back on the air, within the channel ceiling', async () => {
    const first = await join({ bitrate: 32 })
    V.useVoice().toggleDeafen()

    const second = await dropAndRejoin(first)
    expect(second.localParticipant.micOn).toBe(false)

    V.useVoice().toggleDeafen()
    await vi.waitFor(() => expect(second.localParticipant.micOn).toBe(true))
    expect(V.voice.localMuted).toBe(false)
    // The microphone's first publish in this room: through publishMic, so
    // the channel's audio ceiling applies to it.
    const [on, , publish] = second.localParticipant.setMicrophoneEnabled.mock.calls.at(-1)!
    expect(on).toBe(true)
    expect(publish).toEqual({ audioPreset: { maxBitrate: 32_000 } })
  })
})

describe('a muted person stays muted through a reconnect', () => {
  it('the rejoin leaves the microphone shut', async () => {
    const first = await join()
    expect(first.localParticipant.micOn).toBe(true)
    V.useVoice().toggleMute()

    const second = await dropAndRejoin(first)

    expect(second.localParticipant.micOn).toBe(false)
    expect(V.voice.localMuted).toBe(true)
    expect(V.voice.mic).toBe('muted')
  })

  it('a choice made while the call is reconnecting is the one it comes back with', async () => {
    const first = await join()
    // The first attempt to rejoin cannot get a token: the call waits to
    // retry, and the controls are pressed in that gap.
    h.getVoiceToken.mockRejectedValueOnce(new Error('offline'))
    first.emit(RoomEvent.Disconnected)
    await vi.waitFor(() => expect(V.voice.connectStage).toBe('no-route'))
    SA.useSelfAudio().toggleDeafen()
    expect(SA.useSelfAudio().deafened.value).toBe(true)

    await vi.waitFor(() => expect(V.voice.connected).toBe(true), { timeout: 4000 })
    const second = h.rooms.at(-1)!
    expect(V.voice.localDeafened).toBe(true)
    expect(second.localParticipant.micOn).toBe(false)
  })
})

describe("LiveKit's startAudio cannot undo who you silenced", () => {
  it('deafened: no voice, stream or music comes back on', async () => {
    const m1 = mic(), v1 = screen(), a1 = screenAudio(), m2 = mic()
    const song = pubOf(Track.Source.Microphone, 'audio')
    song.trackName = 'chanA'
    h.seed = () => ({ u1: [m1, v1, a1], u2: [m2], [MUSIC_IDENTITY]: [song] })
    const room = await join()
    V.joinStream('u1')
    music.listeningTo = 'chanA'
    await nextTick()
    const els = [room.subscribe('u1', m1), room.subscribe('u1', a1), room.subscribe('u2', m2), room.subscribe(MUSIC_IDENTITY, song)]

    V.useVoice().toggleDeafen()
    // Music follows Deafen through a watcher; a capture is never synchronous
    // with the press, so it has run by the time startAudio can.
    await nextTick()
    // Sharing a screen with sound, or a fresh microphone, runs it.
    room.startAudio()

    expect(els.map(audible)).toEqual([false, false, false, false])
  })

  it('a person you muted stays muted when your microphone first opens', async () => {
    const m1 = mic(), m2 = mic()
    h.seed = () => ({ u1: [m1], u2: [m2] })
    V.setUserPref('u2', { muted: true })
    // Voices arrive while the microphone is still being asked for.
    let release!: () => void
    h.micGate = new Promise<void>(r => { release = r })
    h.getVoiceToken.mockResolvedValue(token())
    await V.useVoice().connect('c1', 'channel', 'Lounge')
    await vi.waitFor(() => expect(h.rooms[0]?.remoteParticipants.has('u2')).toBe(true))
    const room = h.rooms[0]
    const el1 = room.subscribe('u1', m1), el2 = room.subscribe('u2', m2)

    release()
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))

    expect(audible(el1)).toBe(true)
    expect(audible(el2)).toBe(false)
  })

  describe('with Web Audio', () => {
    class FakeAudioContext {
      state: AudioContextState = 'running'
      currentTime = 0
      destination = {}
      onstatechange: (() => void) | null = null
      resume = vi.fn(async () => {})
      suspend = vi.fn(async () => {})
      private node<T extends object>(extra: T) {
        return { connect: vi.fn((x: unknown) => x), disconnect: vi.fn(), ...extra }
      }
      createMediaStreamSource = vi.fn(() => this.node({}))
      createGain = vi.fn(() => {
        const g = this.node({ gain: { value: 1, setTargetAtTime: (v: number) => { g.gain.value = v } } })
        return g
      })
    }
    beforeEach(() => { vi.stubGlobal('AudioContext', FakeAudioContext) })

    it('a voice turned past 100 % is still heard once, through the stage', async () => {
      const m1 = mic()
      h.seed = () => ({ u1: [m1] })
      const room = await join()
      V.setUserPref('u1', { volume: 150 })
      const el = room.subscribe('u1', m1)
      expect(stageOf(el)).toBe(1.5)
      expect(audible(el)).toBe(false)

      room.startAudio()

      // The stage plays it; the element under it must not play it again.
      expect(stageOf(el)).toBe(1.5)
      expect(audible(el)).toBe(false)
    })
  })
})

// ── 1. Settings that stick ────────────────────────────────────────────────

describe('what you set for each person survives a reload', () => {
  it('User Volume, Stream Volume and their Mute come back; Disable Video does not', async () => {
    V.setUserPref('u1', { volume: 150, muted: true, videoOff: true })
    V.setStreamVolume('u1', 30)
    V.setUserPref('u2', { volume: 40 })

    await reload()

    expect(V.userPref('u1')).toEqual({ volume: 150, muted: true, videoOff: false, streamVolume: 30 })
    expect(V.userPref('u2')).toEqual({ volume: 40, muted: false, videoOff: false, streamVolume: 100 })
    expect(V.userPref('u3')).toEqual({ volume: 100, muted: false, videoOff: false, streamVolume: 100 })
  })

  it('are applied to the person when they are heard again', async () => {
    const m1 = mic(), v1 = screen(), a1 = screenAudio()
    V.setUserPref('u1', { volume: 50 })
    V.setStreamVolume('u1', 20)
    await reload()

    h.seed = () => ({ u1: [m1, v1, a1] })
    const room = await join()
    V.joinStream('u1')
    await nextTick()
    const voiceEl = room.subscribe('u1', m1), streamEl = room.subscribe('u1', a1)

    expect(voiceEl.volume).toBeCloseTo(0.5)
    expect(streamEl.volume).toBeCloseTo(0.2)
  })

  it('Stream Volume belongs to the person, so it outlives the share it was set on', async () => {
    h.seed = () => ({ u1: [mic(), screen('S1'), screenAudio('A1')] })
    let room = await join()
    V.joinStream('u1')
    V.setStreamVolume('u1', 25)

    // They stop sharing and share again: a new publication, a new sid.
    const a2 = screenAudio('A2')
    h.seed = () => ({ u1: [mic(), screen('S2'), a2] })
    room = await dropAndRejoin(room)
    V.joinStream('u1')
    await nextTick()

    expect(room.subscribe('u1', a2).volume).toBeCloseTo(0.25)
  })

  it('a stored entry that makes no sense is ignored rather than applied', async () => {
    store.set('sykord_user_audio', JSON.stringify({
      u1: { volume: 'loud', muted: 'yes', streamVolume: 900 },
      u2: 7,
    }))
    await reload()
    expect(V.userPref('u1')).toEqual({ volume: 100, muted: false, videoOff: false, streamVolume: 100 })
    expect(V.userPref('u2')).toEqual({ volume: 100, muted: false, videoOff: false, streamVolume: 100 })

    store.set('sykord_user_audio', '{not json')
    await reload()
    expect(V.userPref('u1').volume).toBe(100)
  })
})

describe('your Mute and Deafen are yours, not the call\'s', () => {
  it('carry over leaving the call and joining it again', async () => {
    await join()
    V.useVoice().toggleMute()
    V.useVoice().toggleDeafen()
    await V.useVoice().leave()

    // Out of the call, the user panel still shows them.
    expect(SA.useSelfAudio().muted.value).toBe(true)
    expect(SA.useSelfAudio().deafened.value).toBe(true)

    const room = await join()
    expect(V.voice.localDeafened).toBe(true)
    expect(V.voice.localMuted).toBe(true)
    expect(room.localParticipant.micOn).toBe(false)
  })

  it('survive a reload, and the next call starts with them', async () => {
    await join()
    V.useVoice().toggleDeafen()
    await reload()

    expect(SA.useSelfAudio().deafened.value).toBe(true)
    expect(SA.useSelfAudio().muted.value).toBe(true)

    const m1 = mic()
    h.seed = () => ({ u1: [m1] })
    const room = await join()
    expect(V.voice.localDeafened).toBe(true)
    expect(room.localParticipant.micOn).toBe(false)
    expect(audible(room.subscribe('u1', m1))).toBe(false)
  })

  it('what you choose outside a call is what the next call starts with', async () => {
    SA.useSelfAudio().toggleMute()
    let room = await join()
    expect(V.voice.localMuted).toBe(true)
    expect(room.localParticipant.micOn).toBe(false)
    await V.useVoice().leave()

    SA.useSelfAudio().toggleMute()
    room = await join()
    expect(V.voice.localMuted).toBe(false)
    expect(room.localParticipant.micOn).toBe(true)
  })

  it('unmuting after joining muted publishes within the channel ceiling', async () => {
    SA.useSelfAudio().toggleMute()
    const room = await join({ bitrate: 24 })
    expect(room.localParticipant.micOn).toBe(false)

    V.useVoice().toggleMute()
    await vi.waitFor(() => expect(room.localParticipant.micOn).toBe(true))
    const [on, , publish] = room.localParticipant.setMicrophoneEnabled.mock.calls.at(-1)!
    expect(on).toBe(true)
    expect(publish).toEqual({ audioPreset: { maxBitrate: 24_000 } })
    // Unmuting in the call is a choice too.
    await V.useVoice().leave()
    expect(SA.useSelfAudio().muted.value).toBe(false)
  })

  describe('muted without choosing it is not remembered as a choice', () => {
    it('a microphone that would not open', async () => {
      h.micError = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
      await join()
      expect(V.voice.localMuted).toBe(true)
      await V.useVoice().leave()
      expect(SA.useSelfAudio().muted.value).toBe(false)
    })

    it('push to talk, between presses', async () => {
      setVoiceSettings({ inputMode: 'ptt' })
      await join()
      expect(V.voice.localMuted).toBe(true)
      await V.useVoice().leave()
      setVoiceSettings({ inputMode: 'voice' })
      expect(SA.useSelfAudio().muted.value).toBe(false)
    })

    it('a channel that does not let you speak', async () => {
      await join({ mayPublishAudio: false })
      expect(V.voice.localMuted).toBe(true)
      await V.useVoice().leave()
      expect(SA.useSelfAudio().muted.value).toBe(false)
    })
  })
})

// ── Voices that arrive after you deafened (reported 2026-12-13) ───────────

describe('a deafened person stays deaf to voices that arrive later', () => {
  /** Someone new comes into the room, the way LiveKit announces them. */
  const arrive = (room: FakeRoomShape, identity: string, pubs: FakePub[]) => {
    const p = h.person(identity, pubs)
    room.remoteParticipants.set(identity, p)
    room.emit(RoomEvent.ParticipantConnected, p)
    return p
  }

  it('someone who joins, and anything that runs startAudio after, stays silent', async () => {
    h.seed = () => ({ u1: [mic()] })
    const room = await join()
    V.useVoice().toggleDeafen()
    await nextTick()

    const m3 = mic(), a3 = screenAudio(), v3 = screen()
    arrive(room, 'u3', [m3, v3, a3])
    V.joinStream('u3')
    await nextTick()
    const voiceEl = room.subscribe('u3', m3)
    const streamEl = room.subscribe('u3', a3)
    expect([audible(voiceEl), audible(streamEl)]).toEqual([false, false])

    // A capture, a share with sound, or iOS showing the page again.
    room.startAudio()
    expect([audible(voiceEl), audible(streamEl)]).toEqual([false, false])

    // The same ear hears them once undeafened, so the checks above could fail.
    V.useVoice().toggleDeafen()
    await nextTick()
    expect(audible(voiceEl)).toBe(true)
  })
})

// ── Who is talking, while deafened (reported 2026-12-13) ──────────────────

describe('a deafened person is not shown who is talking', () => {
  const shown = (id: string) => V.voice.participants.find(p => p.id === id)?.speaking
  /** LiveKit's speaker list: who it says is talking now. */
  const talking = (room: FakeRoomShape, ids: string[]) => {
    room.remoteParticipants.forEach(p => { p.isSpeaking = ids.includes(p.identity) })
    room.emit(RoomEvent.ActiveSpeakersChanged, ids.map(id => room.remoteParticipants.get(id)!))
  }
  const inCallWithU1 = async () => {
    h.seed = () => ({ u1: [mic('M1')] })
    const room = await join()
    room.subscribe('u1', [...room.remoteParticipants.get('u1')!.trackPublications.values()][0])
    return room
  }

  it('someone who starts talking while you are deafened', async () => {
    const room = await inCallWithU1()
    V.useVoice().toggleDeafen()
    talking(room, ['u1'])
    expect(shown('u1')).toBe(false)
  })

  it('someone talking when you deafen stops showing at once', async () => {
    const room = await inCallWithU1()
    talking(room, ['u1'])
    expect(shown('u1')).toBe(true)
    V.useVoice().toggleDeafen()
    expect(shown('u1')).toBe(false)
  })

  it('someone who joins already talking', async () => {
    const room = await inCallWithU1()
    V.useVoice().toggleDeafen()
    const p = h.person('u2', [mic()])
    p.isSpeaking = true
    room.remoteParticipants.set('u2', p)
    room.emit(RoomEvent.ParticipantConnected, p)
    expect(shown('u2')).toBe(false)
  })

  it('undeafening while they still talk shows them again', async () => {
    const room = await inCallWithU1()
    talking(room, ['u1'])
    V.useVoice().toggleDeafen()
    V.useVoice().toggleDeafen()
    expect(shown('u1')).toBe(true)
  })

  it('unmuting, which lifts the deafen, shows them again', async () => {
    const room = await inCallWithU1()
    talking(room, ['u1'])
    V.useVoice().toggleDeafen()
    V.useVoice().toggleMute()
    expect(V.voice.localDeafened).toBe(false)
    expect(shown('u1')).toBe(true)
  })
})

// ── The join and leave chimes, while deafened (reported 2026-12-13) ───────

describe('a deafened person hears no chime when someone joins or leaves', () => {
  const inCallWithU1 = async () => {
    h.seed = () => ({ u1: [mic('M1')] })
    const room = await join()
    chimes.userJoin.mockClear()
    chimes.userLeave.mockClear()
    return room
  }
  const comes = (room: FakeRoomShape, identity: string) => {
    const p = h.person(identity, [mic()])
    room.remoteParticipants.set(identity, p)
    room.emit(RoomEvent.ParticipantConnected, p)
    return p
  }
  const goes = (room: FakeRoomShape, identity: string) => {
    const p = room.remoteParticipants.get(identity)!
    room.remoteParticipants.delete(identity)
    room.emit(RoomEvent.ParticipantDisconnected, p)
  }

  it('someone joining or leaving while you are deafened', async () => {
    const room = await inCallWithU1()
    V.useVoice().toggleDeafen()
    comes(room, 'u2')
    goes(room, 'u1')
    expect([chimes.userJoin.mock.calls.length, chimes.userLeave.mock.calls.length]).toEqual([0, 0])
  })

  it('chimes as before when you are not deafened', async () => {
    const room = await inCallWithU1()
    comes(room, 'u2')
    goes(room, 'u1')
    expect([chimes.userJoin.mock.calls.length, chimes.userLeave.mock.calls.length]).toEqual([1, 1])
  })

  it('chimes again once you undeafen, and when unmuting lifts the deafen', async () => {
    const room = await inCallWithU1()
    V.useVoice().toggleDeafen()
    V.useVoice().toggleDeafen()
    comes(room, 'u2')
    V.useVoice().toggleDeafen()
    V.useVoice().toggleMute()
    expect(V.voice.localDeafened).toBe(false)
    goes(room, 'u1')
    expect([chimes.userJoin.mock.calls.length, chimes.userLeave.mock.calls.length]).toEqual([1, 1])
  })
})

// ── A moderator's deafen, landing mid-call or already there at the join ───

describe("a moderator's server deafen goes quiet the same way", () => {
  const inCall = async (extra: Record<string, unknown> = {}) => {
    h.seed = () => ({ u1: [mic('M1')] })
    const room = await join(extra)
    chimes.userJoin.mockClear()
    chimes.userLeave.mockClear()
    return room
  }
  /** What the media server does with a live member: a new grant, and the event for it. */
  const grant = (room: FakeRoomShape, canPublish: boolean, canSubscribe: boolean) => {
    const me = room.localParticipant as unknown as { permissions: unknown }
    me.permissions = { canPublish, canSubscribe, canPublishSources: [] }
    room.emit(RoomEvent.ParticipantPermissionsChanged, undefined, room.localParticipant)
  }
  const serverDeafen = (room: FakeRoomShape) => grant(room, false, false)
  const lift = (room: FakeRoomShape) => grant(room, true, true)
  /** u2 arrives and u1 leaves; how many of each chime that made. */
  const comeAndGo = (room: FakeRoomShape) => {
    const p = h.person('u2', [mic()])
    room.remoteParticipants.set('u2', p)
    room.emit(RoomEvent.ParticipantConnected, p)
    const gone = room.remoteParticipants.get('u1')!
    room.remoteParticipants.delete('u1')
    room.emit(RoomEvent.ParticipantDisconnected, gone)
    return [chimes.userJoin.mock.calls.length, chimes.userLeave.mock.calls.length]
  }

  it('no chime once it lands mid-call', async () => {
    const room = await inCall()
    serverDeafen(room)
    expect(V.voice.serverDeafened).toBe(true)
    expect(comeAndGo(room)).toEqual([0, 0])
  })

  it('no chime when you join already deafened by the server', async () => {
    const room = await inCall({ serverDeafen: true, mayPublishAudio: false })
    expect(comeAndGo(room)).toEqual([0, 0])
  })

  it('stops saying the server muted you once the grant gives the microphone back', async () => {
    const room = await inCall({ serverMute: true, mayPublishAudio: false })
    expect(V.voice.serverMuted).toBe(true)
    lift(room)
    // What the call's screen and bar say comes from this and the permits.
    expect(V.voice.serverMuted).toBe(false)
  })

  it('chimes again once it is lifted, whether it landed mid-call or at the join', async () => {
    const room = await inCall({ serverDeafen: true, mayPublishAudio: false })
    lift(room)
    expect(V.voice.serverDeafened).toBe(false)
    expect(comeAndGo(room)).toEqual([1, 1])
  })

  it('lifting theirs leaves your own deafen in place', async () => {
    const room = await inCall()
    V.useVoice().toggleDeafen()
    serverDeafen(room)
    lift(room)
    expect(V.voice.localDeafened).toBe(true)
    expect(comeAndGo(room)).toEqual([0, 0])
  })

  it('a server mute alone is not a deafen', async () => {
    const room = await inCall()
    grant(room, false, true)
    expect(V.voice.serverDeafened).toBe(false)
    expect(comeAndGo(room)).toEqual([1, 1])
  })
})

// ── Joining without permission to speak ───────────────────────────────────
describe('a microphone that was never opened', () => {
  /** What the media server does with a live member: a new grant, and the event for it. */
  const allowSpeaking = (room: FakeRoomShape) => {
    const me = room.localParticipant as unknown as { permissions: unknown }
    me.permissions = { canPublish: true, canSubscribe: true, canPublishSources: [] }
    room.emit(RoomEvent.ParticipantPermissionsChanged, undefined, room.localParticipant)
  }
  const opened = (room: FakeRoomShape) =>
    room.localParticipant.setMicrophoneEnabled.mock.calls.some(([on]) => on === true)

  it('stays shut when the channel starts letting you speak', async () => {
    const room = await join({ mayPublishAudio: false })
    allowSpeaking(room)
    await new Promise(r => setTimeout(r, 20))
    expect(opened(room)).toBe(false)
    expect(V.voice.localMuted).toBe(true)
    expect(V.voice.mic).toBe('muted')
  })

  it('opens when the server mute you joined under is lifted', async () => {
    const room = await join({ mayPublishAudio: false, serverMute: true })
    allowSpeaking(room)
    await vi.waitFor(() => expect(V.voice.mic).toBe('live'))
    expect(opened(room)).toBe(true)
  })
})

// ── Being moved to another channel ────────────────────────────────────────
describe('a switch of channels, as a moderator move makes it', () => {
  it('keeps you deafened: nothing is heard and nothing is sent in the new room', async () => {
    h.seed = () => ({ u1: [mic()] })
    await join()
    V.useVoice().toggleDeafen()
    const before = h.rooms.length
    await V.useVoice().connect('c2', 'channel', 'Games')
    await vi.waitFor(() => expect(h.rooms.length).toBe(before + 1))
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))
    const room = h.rooms.at(-1)!
    expect(room.remoteParticipants.size).toBe(1)
    expect(V.voice.activeConvId).toBe('c2')
    expect(V.voice.localDeafened).toBe(true)
    expect(V.voice.localMuted).toBe(true)
    expect(room.localParticipant.setMicrophoneEnabled.mock.calls.some(([on]) => on === true)).toBe(false)
    const heard = [...room.remoteParticipants.values()]
      .flatMap(p => [...(p as any).trackPublications.values()])
      .filter((pub: any) => pub.desired && !pub.track?.el?.muted)
    expect(heard).toEqual([])
  })
})
