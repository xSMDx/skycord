/**
 * A call that keeps dropping says so.
 *
 * On a network that lets a call start and then cuts it, the app rejoined each
 * time and told nobody why: the person saw a call leaving and coming back,
 * for as long as they let it. Rejoining is unchanged; after the third drop in
 * three minutes the call is marked unstable, which the call panel and the
 * phone call screen put into words.
 *
 * A drop reaches the app two ways: LiveKit gives up on the room
 * (Disconnected) and the app joins again, or LiveKit rebuilds the connection
 * itself (Reconnecting, then Reconnected). A resume that keeps the room
 * (SignalReconnecting) is neither.
 *
 * The real attemptConnect runs against a fake LiveKit room and a fake fetch,
 * as in voiceTakenOver.test.ts.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { DisconnectReason, RoomEvent } from 'livekit-client'

vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return {
    connected: ref(true),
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
    connect = vi.fn(() => Promise.resolve())
    disconnect = vi.fn(async () => {})
  }
  return { ...real, Room: FakeRoom }
})

let voice: typeof import('../useVoice').voice
let useVoice: typeof import('../useVoice').useVoice
let moved: { value: unknown }
let user: { value: unknown }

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
  moved = (await import('../useSocket')).callServerMoved as unknown as { value: unknown }
  user = (await import('../useAuth')).useAuth().user as unknown as { value: unknown }
})

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: () => null },
})
const fetchMock = vi.fn((path: string) => Promise.resolve(path === '/voice/token'
  ? reply(200, { token: 't', url: 'wss://sfu.test', room: 'voice:c1', voiceServer: null })
  : reply(404, {})))

const settle = () => vi.advanceTimersByTimeAsync(0)
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const joined = async () => {
  await useVoice().connect('c1', 'channel', 'Lounge')
  await settle()
  expect(voice.connected).toBe(true)
}

/** The room in use: a drop told to an older one is ignored. */
const room = () => h.rooms[h.rooms.length - 1]
/** LiveKit gives the room up; the app joins again. */
const drop = async () => {
  room().emit(RoomEvent.Disconnected, DisconnectReason.UNKNOWN_REASON)
  await settle()
}
/** LiveKit rebuilds the connection itself and gets it back. */
const restart = async () => {
  room().emit(RoomEvent.Reconnecting)
  room().emit(RoomEvent.Reconnected)
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  h.rooms.length = 0
  moved.value = null
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await useVoice().leave()
  user.value = null
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a call that keeps dropping', () => {
  it('says nothing for a drop or two', async () => {
    await joined()
    await drop()
    await later(20_000)
    await drop()
    expect(voice.unstable).toBe(false)
  })

  it('says so from the third drop, through the rejoin and after it', async () => {
    await joined()
    await drop()
    await later(20_000)
    await drop()
    await later(20_000)

    room().emit(RoomEvent.Disconnected, DisconnectReason.UNKNOWN_REASON)
    // Mid-rejoin: the warning must not blink off with the connection.
    expect(voice.connected).toBe(false)
    expect(voice.unstable).toBe(true)

    await settle()
    expect(voice.connected).toBe(true)
    expect(voice.unstable).toBe(true)
  })

  it('counts the reconnects LiveKit does by itself', async () => {
    await joined()
    for (let i = 0; i < 3; i++) { await restart(); await later(20_000) }
    expect(voice.unstable).toBe(true)
  })

  it('counts a reconnect that ends in a disconnect once', async () => {
    await joined()
    room().emit(RoomEvent.Reconnecting)
    await drop()
    await drop()
    expect(voice.unstable).toBe(false)
  })

  it('does not count a resume that keeps the call up', async () => {
    await joined()
    for (let i = 0; i < 5; i++) {
      room().emit(RoomEvent.SignalReconnecting)
      room().emit(RoomEvent.Reconnected)
    }
    expect(voice.unstable).toBe(false)
  })

  it('stops saying so once the call has held', async () => {
    await joined()
    for (let i = 0; i < 3; i++) await drop()
    await later(3 * 60_000)
    expect(voice.unstable).toBe(false)
  })

  it('is forgotten on leaving', async () => {
    await joined()
    for (let i = 0; i < 3; i++) await drop()
    await useVoice().leave()
    expect(voice.unstable).toBe(false)

    await joined()
    await drop()
    expect(voice.unstable).toBe(false)
  })

  it('is not carried into a call started over a failed one', async () => {
    await joined()
    await drop()
    await drop()
    // The third rejoin is refused: the failure is held on screen, not left.
    fetchMock.mockImplementationOnce(() => Promise.resolve(reply(403, { error: 'Channel not found' })))
    await drop()
    expect(voice.connectStage).toBe('failed')

    await useVoice().connect('c2', 'channel', 'Kitchen')
    await settle()
    expect(voice.unstable).toBe(false)
  })

  it('starts over when the call moves to another voice server', async () => {
    user.value = { id: 'me' }
    await joined()
    for (let i = 0; i < 3; i++) await drop()
    const rooms = h.rooms.length
    moved.value = { room: 'voice:c1' }
    await settle()
    // The move did happen: the call rejoined, on a new room.
    expect(h.rooms).toHaveLength(rooms + 1)
    expect(voice.connected).toBe(true)
    expect(voice.unstable).toBe(false)
  })
})
