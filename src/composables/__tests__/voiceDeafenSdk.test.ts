/**
 * Deafened means nothing from the room is heard, however the SDK got there.
 *
 * Report from 2026-12-22: deafened, on the Windows app, some people were still
 * heard. Deafen walks the app's own list of audio elements, so an element that
 * plays a voice and is not on that list is never silenced.
 *
 * These run the real useVoice on the real livekit-client Room, participants and
 * tracks, its element pool and its startAudio included. Only the network is
 * faked: connecting, and the two calls a leave waits on. So the events arrive
 * in the order the SDK really sends them.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { ParticipantInfo, ParticipantInfo_State, TrackInfo, TrackSource, TrackType } from '@livekit/protocol'

vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

vi.mock('../useAuth', async () => {
  const { ref } = await import('vue')
  const user = ref({ id: 'me' }), accessToken = ref('tok')
  return { useAuth: () => ({ user, accessToken }), silentRefresh: async () => {} }
})

vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return {
    connected: ref(false),
    getSocket: () => ({ emit: () => {} }),
    emitCallJoin: () => {}, emitCallLeave: () => {}, emitCallRejoin: () => {},
    callServerMoved: ref(null),
    soundCallJoin: () => {}, soundCallLeave: () => {},
    soundUserJoin: () => {}, soundUserLeave: () => {},
    soundMute: () => {}, soundUnmute: () => {},
    soundDeafen: () => {}, soundUndeafen: () => {},
  }
})

const h = vi.hoisted(() => ({
  rooms: [] as any[],
  /** Who is already in the room a connect reaches: identity -> microphone track sid. */
  seed: {} as Record<string, string>,
  /** Set, the media server answers subscription requests (see serve). */
  serve: null as null | ((room: any, update: any) => void),
  getVoiceToken: vi.fn(),
}))

vi.mock('../useApi', () => ({
  useApi: () => ({ getVoiceToken: h.getVoiceToken, moveVoiceCall: vi.fn(async () => {}) }),
}))

vi.mock('livekit-client', async (importOriginal) => {
  const real = await importOriginal<typeof import('livekit-client')>()
  class NetlessRoom extends real.Room {
    constructor(opts?: any) {
      super(opts)
      h.rooms.push(this)
      const lp = this.localParticipant as any
      let captured = false
      // As the SDK: a first microphone capture is answered with startAudio.
      lp.setMicrophoneEnabled = async (on: boolean) => {
        if (on && !captured) { captured = true; await this.startAudio() }
      }
    }
    override connect = async () => {
      const r = this as any
      r.engine = {
        pendingReconnect: false,
        client: {
          isDisconnected: false,
          // As the app connects: nothing arrives that it did not ask for.
          connectOptions: { autoSubscribe: false },
          sendLeave: async () => {},
          sendUpdateSubscription: (update: unknown) => { h.serve?.(this, update) },
          sendUpdateTrackSettings: () => {},
        },
        close: async () => {},
      }
      r.state = real.ConnectionState.Connected
      for (const [identity, sid] of Object.entries(h.seed)) r.getOrCreateParticipant(identity, infoOf(identity, sid))
      this.emit(real.RoomEvent.Connected)
    }
  }
  return { ...real, Room: NetlessRoom }
})

const SONG = 'chan-song'

/** Someone starts sharing their screen, with sound, beside their microphone. */
const publishShare = (room: any, identity: string, micSid: string, soundSid: string) => {
  room.handleParticipantUpdates([new ParticipantInfo({
    sid: `PA_${identity}`, identity, name: identity, state: ParticipantInfo_State.ACTIVE,
    tracks: [
      new TrackInfo({ sid: micSid, type: TrackType.AUDIO, source: TrackSource.MICROPHONE }),
      new TrackInfo({ sid: 'TR_screen', type: TrackType.VIDEO, source: TrackSource.SCREEN_SHARE }),
      new TrackInfo({ sid: soundSid, type: TrackType.AUDIO, source: TrackSource.SCREEN_SHARE_AUDIO }),
    ],
  })])
}

const infoOf = (identity: string, sid: string) => new ParticipantInfo({
  sid: `PA_${identity}`, identity, name: identity, state: ParticipantInfo_State.ACTIVE,
  // A song is a microphone named after its channel.
  tracks: [new TrackInfo({ sid, type: TrackType.AUDIO, source: TrackSource.MICROPHONE, name: identity === MUSIC_IDENTITY ? SONG : '' })],
})

// ── A browser, as far as playing a remote voice goes ────────────────────────

class FakeStream {
  private tracks: any[]
  constructor(tracks: any[] = []) { this.tracks = [...tracks] }
  getTracks() { return [...this.tracks] }
  getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio') }
  getVideoTracks() { return this.tracks.filter(t => t.kind === 'video') }
  addTrack(t: any) { this.tracks.push(t) }
  removeTrack(t: any) { this.tracks = this.tracks.filter(x => x !== t) }
  private gone: Array<(e: { track: unknown }) => void> = []
  addEventListener(type: string, fn: (e: { track: unknown }) => void) { if (type === 'removetrack') this.gone.push(fn) }
  removeEventListener(_type: string, fn: (e: { track: unknown }) => void) { this.gone = this.gone.filter(f => f !== fn) }
  /** As the browser, when the server takes a track out of the session. */
  serverRemoves(t: any) { this.removeTrack(t); [...this.gone].forEach(fn => fn({ track: t })) }
}

const elements: FakeElement[] = []
class FakeElement {
  autoplay = false
  muted = false
  paused = true
  srcObject: FakeStream | null = null
  parentElement: unknown = null
  style: Record<string, string> = {}
  private level = 1
  get volume() { return this.level }
  set volume(v: number) {
    if (!(v >= 0 && v <= 1)) throw new RangeError(`volume ${v} is outside [0, 1]`)
    this.level = v
  }
  play() { this.paused = false; return Promise.resolve() }
  pause() { this.paused = true }
  // Taking a media element out of the page pauses it. play() starts it again.
  remove() { if (this.parentElement) { this.parentElement = null; this.paused = true } }
}
class FakeAudio extends FakeElement {}
class FakeVideo extends FakeElement {}

/** Every element putting a voice out of the speakers right now. */
const audible = () => elements.filter(el =>
  !el.paused && !el.muted && el.volume > 0 && (el.srcObject?.getAudioTracks().length ?? 0) > 0)

/** The voices heard, as the ids of the media tracks playing. */
const heard = () => audible().flatMap(el => el.srcObject!.getAudioTracks().map((t: any) => t.id)).sort()

const mediaTrack = (id: string) => ({
  id, kind: 'audio', readyState: 'live', enabled: true,
  addEventListener() {}, removeEventListener() {}, stop() {},
})

/** The media for one subscribed voice arrives, as onTrackAdded hands it on. */
const arrives = (room: any, identity: string, sid: string, media = mediaTrack(sid)) => {
  room.remoteParticipants.get(identity).addSubscribedMediaTrack(
    media, sid, new FakeStream([media]), { getStats: async () => new Map(), track: media })
  return media
}

/** The gain stage a voice turned past 100 % is heard through, its element muted. */
const gains: Array<{ connected: boolean; fed: boolean; gain: { value: number } }> = []
class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  onstatechange: (() => void) | null = null
  resume = async () => {}
  suspend = async () => {}
  createMediaStreamSource = () => ({ connect: (node: { fed: boolean }) => { node.fed = true }, disconnect: () => {} })
  createGain = () => {
    const node = {
      connected: true,
      /** Fed by someone's voice, and not one of the app's own sound effects. */
      fed: false,
      connect: () => {},
      disconnect: () => { node.connected = false },
      gain: { value: 1, setTargetAtTime: (v: number) => { node.gain.value = v } },
    }
    gains.push(node)
    return node
  }
}
/** The level of every stage still wired up and letting sound through. */
const onStage = () => gains.filter(g => g.fed && g.connected && g.gain.value > 0).map(g => g.gain.value)

/**
 * The media server's side of a subscription: the media arrives for what is
 * asked for, and stops for what is no longer wanted.
 */
const serve = () => {
  const sent = new Map<string, { media: any; stream: FakeStream }>()
  return (room: any, update: any) => {
    for (const sid of update.participantTracks.flatMap((p: any) => p.trackSids)) {
      queueMicrotask(() => {
        const person = [...room.remoteParticipants.values()].find((p: any) => p.trackPublications.has(sid)) as any
        // Pictures are left out: nothing here listens to one.
        if (!person || person.trackPublications.get(sid).kind !== 'audio') return
        if (update.subscribe) {
          const media = mediaTrack(sid), stream = new FakeStream([media])
          sent.set(sid, { media, stream })
          person.addSubscribedMediaTrack(media, sid, stream, { getStats: async () => new Map(), track: media })
        } else {
          const was = sent.get(sid)
          sent.delete(sid)
          was?.stream.serverRemoves(was.media)
        }
      })
    }
  }
}

/** Elements still holding a voice, heard or not. */
const holding = () => elements.filter(el => el.parentElement !== null && (el.srcObject?.getAudioTracks().length ?? 0) > 0)

const store = new Map<string, string>()
const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
let V: typeof import('../useVoice')
let MUSIC_IDENTITY: string
let moved: { value: unknown }
let music: typeof import('../useMusic').music
let listenToMusic: typeof import('../useMusic').listenToMusic

beforeAll(async () => {
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  } as unknown as Storage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  Object.assign(globalThis, {
    MediaStream: FakeStream,
    HTMLMediaElement: FakeElement,
    HTMLAudioElement: FakeAudio,
    HTMLVideoElement: FakeVideo,
    window: { addEventListener() {}, removeEventListener() {}, matchMedia },
    matchMedia,
    document: {
      documentElement: { dataset: {} },
      createElement: (tag: string) => {
        if (tag !== 'audio' && tag !== 'video') return inertEl()
        const el = tag === 'audio' ? new FakeAudio() : new FakeVideo()
        elements.push(el)
        return el
      },
      getElementById: () => null,
      querySelector: () => null,
      head: inertEl(),
      body: {
        appendChild: (el: FakeElement) => { el.parentElement = 'body'; return el },
        contains: (el: FakeElement) => el.parentElement !== null,
      },
      addEventListener() {}, removeEventListener() {},
    },
  })
  V = await import('../useVoice')
  moved = (await import('../useSocket') as any).callServerMoved
  ;({ MUSIC_IDENTITY, music, listenToMusic } = await import('../useMusic'))
})

beforeEach(() => {
  // What an earlier test left playing is not this one's. The elements stay:
  // LiveKit pools and reuses them.
  elements.forEach(el => { el.pause(); el.srcObject = null })
  gains.length = 0
  h.rooms.length = 0
  h.seed = {}
  h.serve = null
  store.clear()
  h.getVoiceToken.mockResolvedValue({ token: 't', url: 'wss://sfu.test', voiceServer: null, voiceActivity: true })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [] })) },
  })
})

afterEach(async () => {
  if (V.voice.localDeafened) V.useVoice().toggleDeafen()
  await V.useVoice().leave()
  music.listeningTo = null
  vi.unstubAllGlobals()
})

const join = async (seed: Record<string, string>) => {
  h.seed = seed
  await V.useVoice().connect('c1', 'dm', 'Friend')
  await vi.waitFor(() => expect(V.voice.connected).toBe(true))
  return h.rooms.at(-1)!
}

describe('deafened, nothing from the room is heard', () => {
  it("asks for nobody's audio while deafened, and gets everyone back as they were set", async () => {
    h.serve = serve()
    V.setUserPref('u1', { volume: 40 })
    V.setUserPref('u2', { muted: true })
    try {
      await join({ u1: 'TR_1', u2: 'TR_2' })
      await vi.waitFor(() => expect(holding()).toHaveLength(2))
      expect(heard()).toEqual(['TR_1'])

      V.useVoice().toggleDeafen()
      await vi.waitFor(() => expect(holding()).toEqual([]))

      V.useVoice().toggleDeafen()
      await vi.waitFor(() => expect(holding()).toHaveLength(2))
      expect(heard()).toEqual(['TR_1'])
      expect(audible()[0]!.volume).toBeCloseTo(0.4)
    } finally {
      V.setUserPref('u1', { volume: 100 })
      V.setUserPref('u2', { muted: false })
    }
  })

  it('brings music, a joined stream and a turned-up voice back as they were', async () => {
    h.serve = serve()
    vi.stubGlobal('AudioContext', FakeAudioContext)
    V.setUserPref('u1', { volume: 150 })
    try {
      const room = await join({ u1: 'TR_1', [MUSIC_IDENTITY]: 'TR_song' })
      publishShare(room, 'u1', 'TR_1', 'TR_sound')
      listenToMusic(SONG)
      V.joinedStreams.add('u1')
      await vi.waitFor(() => expect(holding()).toHaveLength(3))
      // What each element itself plays. A turned-up voice's is nothing: it is
      // heard on the stage, whether its element reads muted or at zero.
      const levels = () => holding().map(el => [el.srcObject!.getAudioTracks()[0]!.id, el.muted ? 0 : el.volume]).sort()
      const before = levels()
      expect(onStage()).toEqual([1.5])

      V.useVoice().toggleDeafen()
      await vi.waitFor(() => expect(holding()).toEqual([]))
      // Only the downloads stopped: what you chose is still chosen.
      expect(music.listeningTo).toBe(SONG)
      expect([...V.joinedStreams]).toEqual(['u1'])
      expect(onStage()).toEqual([])

      V.useVoice().toggleDeafen()
      await vi.waitFor(() => expect(holding()).toHaveLength(3))
      expect(levels()).toEqual(before)
      expect(onStage()).toEqual([1.5])
    } finally {
      V.setUserPref('u1', { volume: 100 })
    }
  })

  it('asks for nothing on the server it is moved to while deafened', async () => {
    h.serve = serve()
    await join({ u1: 'TR_1' })
    V.useVoice().toggleDeafen()
    await vi.waitFor(() => expect(holding()).toEqual([]))

    moved.value = { room: V.voiceRoomName('dm', 'c1', 'me') }
    await vi.waitFor(() => expect(h.rooms).toHaveLength(2))
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))
    await new Promise(r => setTimeout(r, 20))
    expect(holding()).toEqual([])

    V.useVoice().toggleDeafen()
    await vi.waitFor(() => expect(holding()).toHaveLength(1))
    expect(heard()).toEqual(['TR_1'])
  })

  it('silences every voice there is, and startAudio does not bring one back', async () => {
    const room = await join({ u1: 'TR_1', u2: 'TR_2' })
    arrives(room, 'u1', 'TR_1')
    arrives(room, 'u2', 'TR_2')
    expect(heard()).toEqual(['TR_1', 'TR_2'])

    V.useVoice().toggleDeafen()
    expect(heard()).toEqual([])
    await room.startAudio()
    expect(heard()).toEqual([])
  })

  // TrackSubscribed waits for a resume to finish; TrackUnsubscribed does not.
  // So a voice set up twice during one resume is subscribed twice over, with
  // nothing taken down in between.
  it('a voice set up again while the connection resumes', async () => {
    const room = await join({ u1: 'TR_1', u2: 'TR_2' })
    arrives(room, 'u2', 'TR_2')
    ;(room as any).isResuming = true
    const media = arrives(room, 'u1', 'TR_1')
    arrives(room, 'u1', 'TR_1', media)
    ;(room as any).isResuming = false
    ;(room as any).emitBufferedEvents()

    V.useVoice().toggleDeafen()
    expect(heard()).toEqual([])
    await room.startAudio()
    expect(heard()).toEqual([])
  })

  it('a voice turned past 100 % and set up twice is silent on the stage too', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    V.setUserPref('u1', { volume: 150 })
    try {
      const room = await join({ u1: 'TR_1' })
      ;(room as any).isResuming = true
      const media = arrives(room, 'u1', 'TR_1')
      arrives(room, 'u1', 'TR_1', media)
      ;(room as any).isResuming = false
      ;(room as any).emitBufferedEvents()
      expect(onStage()).toEqual([1.5])

      V.useVoice().toggleDeafen()
      expect(onStage()).toEqual([])
      expect(heard()).toEqual([])
    } finally {
      V.setUserPref('u1', { volume: 100 })
    }
  })

  /**
   * The call is moved to another media server, and the old room's goodbye is
   * slow. The new room is already playing the same people, under the same track
   * sids, when the old one gets to taking its own down.
   */
  const moveWithSlowLeave = async () => {
    const first = await join({ u1: 'TR_1' })
    arrives(first, 'u1', 'TR_1')
    let finish!: () => void
    const goodbye = new Promise<void>(r => { finish = r })
    ;(first as any).engine.client.sendLeave = () => goodbye
    moved.value = { room: V.voiceRoomName('dm', 'c1', 'me') }
    await vi.waitFor(() => expect(h.rooms.length).toBe(2))
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))
    const second = h.rooms[1]!
    arrives(second, 'u1', 'TR_1')
    return { first, second, finishLeaving: async () => { finish(); await vi.waitFor(() => expect(first.state).toBe('disconnected')) } }
  }

  /** Deafen, then the thing that un-mutes every element: a new capture, as a screen share with sound makes. */
  const deafenThenCapture = async (room: any) => {
    V.useVoice().toggleDeafen()
    expect(heard()).toEqual([])
    await room.startAudio()
    expect(heard()).toEqual([])
  }

  it('an old room taking its tracks down leaves the new one alone', async () => {
    const { second, finishLeaving } = await moveWithSlowLeave()
    await finishLeaving()
    expect(heard()).toEqual(['TR_1'])
    await deafenThenCapture(second)
  })

  it('an old room saying someone left does not drop them from the new one', async () => {
    const { first, second, finishLeaving } = await moveWithSlowLeave()
    ;(first as any).handleParticipantUpdates([new ParticipantInfo({ sid: 'PA_u1', identity: 'u1', state: ParticipantInfo_State.DISCONNECTED })])
    expect(heard()).toEqual(['TR_1'])
    await finishLeaving()
    await deafenThenCapture(second)
  })

  it('media that reaches the old room late does not replace the new one', async () => {
    const { first, second, finishLeaving } = await moveWithSlowLeave()
    arrives(first, 'u1', 'TR_1', mediaTrack('late'))
    expect(heard()).toEqual(['TR_1'])
    await finishLeaving()
    await deafenThenCapture(second)
  })

  // A leave that fails part way never takes its tracks down, so LiveKit still
  // counts our old elements as theirs. On an iPhone that room goes on playing
  // all of them again each time the page comes back into view.
  it('a voice already let go of stays silent when its old room plays everything again', async () => {
    const first = await join({ u1: 'TR_1', [MUSIC_IDENTITY]: 'TR_song' })
    arrives(first, 'u1', 'TR_1')
    arrives(first, MUSIC_IDENTITY, 'TR_song')
    ;(first as any).engine.close = async () => { throw new Error('socket already gone') }
    h.seed = { u1: 'TR_1' }
    moved.value = { room: V.voiceRoomName('dm', 'c1', 'me') }
    await vi.waitFor(() => expect(h.rooms.length).toBe(2))
    await vi.waitFor(() => expect(V.voice.connected).toBe(true))
    // The old room's song is let go of with its voices.
    expect(heard()).toEqual([])

    V.useVoice().toggleDeafen()
    await first.startAudio()
    expect(heard()).toEqual([])
  })
})
