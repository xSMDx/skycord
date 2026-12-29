/**
 * The last call somebody picks is the one they end up in.
 *
 * Some joins have to load something first: a room picked in the music library
 * may be in a server that is not open yet, and an invite into a voice room
 * opens its server on the way. While that loaded, another call could be picked
 * and joined; then the first one came back, joined too, and took over, with
 * the microphone on in a room its owner had moved on from.
 *
 * So such a join takes a claim when it is asked for, and looks at it again
 * before it joins. Choosing any call ends the claims before it, and so does
 * hanging up. What happens to a call by itself (coming back after a drop, a
 * failed join leaving the screen, a kick) is nobody's choice and ends none.
 *
 * The real connect and leave run here, against a fake LiveKit room, as in
 * voiceRefusal.test.ts. The last part reads ChatApp.vue, which is too large to
 * mount.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'

// Same three stubs, for the same reasons, as voicePtt.test.ts: useVoice.ts
// reaches the mic chain (RNNoise wasm/AudioWorklet), usePresence (localStorage
// at module load) and, through usePerformance, the Material You colour utilities.
vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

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
  rooms: [] as Array<{ emit: (event: string, ...args: unknown[]) => void }>,
}))

// The real enums and `Track`, a fake `Room` that accepts every connection and
// can be told it dropped.
vi.mock('livekit-client', async (importOriginal) => {
  const real = await importOriginal<typeof import('livekit-client')>()
  class FakeRoom {
    private handlers = new Map<string, Array<(...args: unknown[]) => void>>()
    localParticipant = {
      identity: 'me', name: 'Me', isSpeaking: false, isMicrophoneEnabled: false,
      setMicrophoneEnabled: vi.fn(async () => undefined),
      getTrackPublication: () => undefined,
    }
    remoteParticipants = new Map()
    constructor() { h.rooms.push(this) }
    on(event: string, fn: (...args: unknown[]) => void) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn])
      return this
    }
    emit(event: string, ...args: unknown[]) { this.handlers.get(event)?.forEach(fn => fn(...args)) }
    connect = vi.fn(async () => {})
    disconnect = vi.fn(async () => {})
  }
  return { ...real, Room: FakeRoom }
})

let voice: typeof import('../useVoice').voice
let useVoice: typeof import('../useVoice').useVoice
let useAuth: typeof import('../useAuth').useAuth

beforeAll(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} } as unknown as Storage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: inertEl,
    querySelector: () => null,
    head: inertEl(),
    addEventListener() {}, removeEventListener() {},
  } as unknown as Document
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia

  ;({ voice, useVoice } = await import('../useVoice'))
  ;({ useAuth } = await import('../useAuth'))
})

/** How the server answers POST /voice/token. */
let granted = true
const fetchMock = vi.fn(async (path: string) => {
  const ok = path === '/voice/token' && granted
  return {
    ok, status: ok ? 200 : 403, headers: { get: () => null },
    json: async () => ok ? { token: 't', url: 'wss://sfu.test', room: 'voice:c1', voiceServer: null } : { message: 'No' },
  }
})
const settle = () => vi.advanceTimersByTimeAsync(0)
const joined = async (id: string) => {
  await useVoice().connect(id, 'channel', id)
  await settle()
  expect(voice.connected).toBe(true)
  expect(voice.activeConvId).toBe(id)
}

beforeEach(() => {
  vi.useFakeTimers()
  h.rooms.length = 0
  granted = true
  useAuth().accessToken.value = 'fresh'
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await useVoice().leave()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a join that is still loading', () => {
  it('goes ahead when nothing else was chosen', () => {
    const stillWanted = useVoice().claimCall()
    expect(stillWanted()).toBe(true)
  })

  it('gives way to another call, from the moment it is picked', async () => {
    const stillWanted = useVoice().claimCall()
    const joining = useVoice().connect('other', 'channel', 'Other')
    expect(stillWanted()).toBe(false)
    await joining
    await settle()
    expect(stillWanted()).toBe(false)
  })

  it('gives way to the call you are already in, picked again', async () => {
    await joined('here')
    const stillWanted = useVoice().claimCall()
    await useVoice().connect('here', 'channel', 'here')   // changes nothing in the call itself
    expect(voice.activeConvId).toBe('here')
    expect(stillWanted()).toBe(false)
  })

  it('gives way to hanging up', async () => {
    await joined('here')
    const stillWanted = useVoice().claimCall()
    await useVoice().leave()
    expect(stillWanted()).toBe(false)
  })

  it('is not ended by a kick from the server of the call it replaces', async () => {
    await joined('here')
    const stillWanted = useVoice().claimCall()
    await useVoice().leaveQuietly()
    expect(voice.connected).toBe(false)
    expect(stillWanted()).toBe(true)
  })

  it('gives way to another join that has to load first', () => {
    const first = useVoice().claimCall()
    const second = useVoice().claimCall()
    expect(first()).toBe(false)
    expect(second()).toBe(true)
  })

  it('is not ended by the call it replaces dropping and coming back by itself', async () => {
    await joined('here')
    const stillWanted = useVoice().claimCall()
    h.rooms[0].emit('disconnected')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.rooms.length).toBeGreaterThan(1)   // it did come back
    expect(stillWanted()).toBe(true)
  })

  it('is not ended by a refused call leaving the screen by itself', async () => {
    granted = false
    await useVoice().connect('refused', 'channel', 'Refused')
    await settle()
    expect(voice.connectStage).toBe('failed')
    const stillWanted = useVoice().claimCall()
    await vi.advanceTimersByTimeAsync(11_000)
    expect(voice.connectStage).toBeNull()   // the hold is over
    expect(stillWanted()).toBe(true)
  })
})

describe('ChatApp asks before a join that had to load', () => {
  const chatApp = readFileSync('src/views/ChatApp.vue', 'utf8').replace(/\r\n/g, '\n')
  const body = (from: string) => {
    const at = chatApp.indexOf(from)
    expect(at).toBeGreaterThan(-1)
    return chatApp.slice(at, chatApp.indexOf('\n}\n', at))
  }
  /** The question follows every wait after the claim, before anything else is done. */
  const asksAfterEveryWait = (fn: string) => {
    const claimed = fn.indexOf('const stillWanted = claimCall()')
    expect(claimed).toBeGreaterThan(-1)
    // whileStageComes only holds the screen: the waits that count are inside it.
    const waits = fn.slice(claimed).split('await ').slice(1).filter(w => !w.startsWith('whileStageComes('))
    expect(waits.length).toBeGreaterThan(0)
    for (const after of waits) expect(after.split('\n').slice(1, 2).join('')).toContain('!stillWanted()) return')
  }

  it('for a room picked in the music library', () => {
    expect(body('const joinFromMusic = async')).toContain('await joinRoom(serverId, channelId)')
    const fn = body('const joinRoom = async')
    // Claimed before the first wait: what is chosen during it has to count.
    expect(fn.slice(0, fn.indexOf('claimCall()'))).not.toContain('await ')
    asksAfterEveryWait(fn)
  })

  it('for an invite into a voice room', () => {
    const fn = body('const handleServerJoined = async')
    // An invite to the server alone chooses no call, so it ends no claim.
    expect(fn).toContain('if (!channel) { await onServerCreated(server.id); return }\n  const stillWanted = claimCall()')
    asksAfterEveryWait(fn)
  })
})
