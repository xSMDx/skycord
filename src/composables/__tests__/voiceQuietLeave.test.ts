/**
 * Kicked or banned while in a call: the call ends like any other, but its own
 * "you left" sound stays quiet, because the server's message has a sound that
 * says why (serverNotices.ts). Leaving by yourself still plays it.
 *
 * The real useVoice runs against the fake LiveKit room of voiceSignOut.test.ts.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'

vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

const left = vi.hoisted(() => ({ sound: vi.fn(), told: vi.fn() }))
vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return {
    connected: ref(false),
    getSocket: () => ({ emit: () => {} }),
    emitCallJoin: () => {}, emitCallLeave: left.told, emitCallRejoin: () => {},
    callServerMoved: ref(null),
    soundCallJoin: () => {}, soundCallLeave: left.sound,
    soundUserJoin: () => {}, soundUserLeave: () => {},
    soundMute: () => {}, soundUnmute: () => {},
    soundDeafen: () => {}, soundUndeafen: () => {},
  }
})

const h = vi.hoisted(() => ({
  connectError: null as unknown,
  connectGate: null as Promise<void> | null,
  rooms: [] as Array<{ emit: (event: string, ...args: unknown[]) => void; disconnect: ReturnType<typeof vi.fn> }>,
}))

// The real enums and `Track`, a fake `Room`: the join only needs one that
// accepts, refuses or holds a connection, and records being disconnected.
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
    connect = vi.fn(() => {
      if (h.connectError !== null) return Promise.reject(h.connectError)
      return h.connectGate ?? Promise.resolve()
    })
    disconnect = vi.fn(async () => {})
  }
  return { ...real, Room: FakeRoom }
})

let voice: typeof import('../useVoice').voice
let useVoice: typeof import('../useVoice').useVoice

beforeAll(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} } as unknown as Storage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  globalThis.document = {
    documentElement: { dataset: {} }, createElement: inertEl, querySelector: () => null, head: inertEl(),
    addEventListener() {}, removeEventListener() {},
  } as unknown as Document
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
  vi.stubGlobal('requestAnimationFrame', () => 0); vi.stubGlobal('cancelAnimationFrame', () => {})
  globalThis.fetch = vi.fn(async () => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ token: 't', url: 'wss://sfu.test', room: 'voice:c1', voiceServer: null }),
  })) as unknown as typeof fetch
  ;({ voice, useVoice } = await import('../useVoice'))
})

beforeEach(async () => {
  h.rooms.length = 0
  await useVoice().connect('c1', 'channel', 'Lounge')
  await vi.waitFor(() => expect(voice.connected).toBe(true))
  left.sound.mockClear(); left.told.mockClear()
})

const expectEnded = () => {
  expect(voice.connected).toBe(false)
  expect(voice.activeConvId).toBeNull()
  expect(h.rooms[0].disconnect).toHaveBeenCalled()
  expect(left.told).toHaveBeenCalled()
}

describe('how a call you are taken out of ends', () => {
  it('leaving by yourself plays the leave sound', async () => {
    await useVoice().leave()
    expectEnded()
    expect(left.sound).toHaveBeenCalledTimes(1)
  })
  it('leaving quietly ends the same call the same way, without the sound', async () => {
    await useVoice().leaveQuietly()
    expectEnded()
    expect(left.sound).not.toHaveBeenCalled()
  })
})
