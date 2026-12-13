/**
 * Voice presence survives a socket blip.
 *
 * The media and the presence are two connections to two services, and only
 * one of them notices when the network hiccups. A dropped socket makes the
 * server drop the person from every call it had them in, so every sidebar in
 * the instance loses them — while LiveKit carries on, leaving them audible
 * and still a tile on everyone's call stage. Nothing used to tell the server
 * they were still there when the socket came back, so the two views
 * disagreed until they left for real. One API restart did it to everybody in
 * a call at the same time.
 *
 * These pin the client half: the re-announce fires on the way back up, and
 * only when there is a live call to re-announce.
 */
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'

// Same stubs, for the same reasons, as isConnectedVoiceRoom.test.ts:
// useVoice.ts reaches the mic chain (RNNoise wasm/AudioWorklet), usePresence
// (localStorage at module load) and, through usePerformance, the Material You
// colour utilities. None of the three is involved in anything here.
vi.mock('../micChain', () => ({ createMicChainProcessor: () => ({}) }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {}, holdPresence: () => {} }))
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

/** Everything this file asserts on: what the client said, and in what order. */
const emitted: { event: string; payload: unknown }[] = []
const fakeSocket = { emit: (event: string, payload: unknown) => { emitted.push({ event, payload }) } }

// The socket module is stubbed whole: a real one would open a connection, and
// the point here is only what useVoice asks it to send. `connected` stays a
// real ref so the watcher under test has something to watch.
vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return {
    connected: ref(false),
    getSocket: () => fakeSocket,
    emitCallJoin:   (conversationId: string, kind: string) => emitted.push({ event: 'call:join',   payload: { conversationId, kind } }),
    emitCallLeave:  (conversationId: string, kind: string) => emitted.push({ event: 'call:leave',  payload: { conversationId, kind } }),
    emitCallRejoin: (conversationId: string, kind: string) => emitted.push({ event: 'call:rejoin', payload: { conversationId, kind } }),
    callServerMoved: ref(null),
    soundCallJoin: () => {}, soundCallLeave: () => {},
    soundUserJoin: () => {}, soundUserLeave: () => {},
    soundMute: () => {}, soundUnmute: () => {},
    soundDeafen: () => {}, soundUndeafen: () => {},
  }
})

let voice: typeof import('../useVoice').voice
let reannounceCall: typeof import('../useVoice').reannounceCall
let joinStream: typeof import('../useVoice').joinStream
let leaveStream: typeof import('../useVoice').leaveStream
let joinedStreams: typeof import('../useVoice').joinedStreams
let currentCallRoom: typeof import('../useVoice').currentCallRoom
let resendStreamWatching: typeof import('../useVoice').resendStreamWatching
let connected: import('vue').Ref<boolean>
let nextTick: typeof import('vue').nextTick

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

  ;({ nextTick } = await import('vue'))
  ;({ connected } = await import('../useSocket') as unknown as { connected: import('vue').Ref<boolean> })
  ;({ voice, reannounceCall, joinStream, leaveStream, joinedStreams, currentCallRoom, resendStreamWatching } = await import('../useVoice'))
})

/** Module-level state, shared app-wide by design — reset, not reconstructed. */
const inCall = (on: boolean) => {
  voice.connected = on
  voice.activeConvId = on ? 'chan-1' : null
  voice.activeKind = on ? 'channel' : null
}

const blip = async () => {
  connected.value = false
  await nextTick()
  emitted.length = 0        // the drop itself is not what these assert on
  connected.value = true
  await nextTick()
}

beforeEach(async () => {
  joinedStreams.clear()
  inCall(false)
  voice.localMuted = false
  voice.localDeafened = false
  connected.value = false
  await nextTick()
  emitted.length = 0
})

describe('re-announcing a call after the socket comes back', () => {
  it('rejoins the call it was in', async () => {
    inCall(true)
    await blip()
    expect(emitted.filter(e => e.event === 'call:rejoin')).toEqual([
      { event: 'call:rejoin', payload: { conversationId: 'chan-1', kind: 'channel' } },
    ])
  })

  it('never sends call:join, which would announce the call a second time', async () => {
    inCall(true)
    await blip()
    expect(emitted.some(e => e.event === 'call:join')).toBe(false)
  })

  it('re-sends mute and deafen, which the dropped socket took with it', async () => {
    inCall(true)
    voice.localMuted = true
    voice.localDeafened = true
    await blip()
    expect(emitted.find(e => e.event === 'voice:state')?.payload)
      .toMatchObject({ muted: true, deafened: true })
  })

  it('says nothing when there was no call — most reconnects are not in one', async () => {
    inCall(false)
    await blip()
    expect(emitted.filter(e => e.event === 'call:rejoin')).toEqual([])
  })

  it('says nothing when the media connection is down too: that path reconnects on its own', async () => {
    voice.activeConvId = 'chan-1'
    voice.activeKind = 'channel'
    voice.connected = false
    await blip()
    expect(emitted.filter(e => e.event === 'call:rejoin')).toEqual([])
  })

  it('fires on the transition, so a redundant connect re-announces nothing', async () => {
    inCall(true)
    connected.value = true
    await nextTick()
    expect(emitted.filter(e => e.event === 'call:rejoin')).toHaveLength(1)
    emitted.length = 0
    // Still connected. Without the transition check this would re-announce on
    // every stray signal, and the server would fan occupancy out each time.
    connected.value = true
    await nextTick()
    expect(emitted.filter(e => e.event === 'call:rejoin')).toEqual([])
  })
})

/**
 * The same re-announce, on demand. voiceSeat.ts calls it when the server's
 * list for this call leaves this page out, so it must say exactly what a
 * reconnect says — the rejoin and the state together — and nothing at all
 * when there is no live call to speak for.
 */
describe('reannounceCall', () => {
  it('sends the rejoin, the state and the streams being watched, in that order', () => {
    inCall(true)
    voice.localMuted = true
    expect(reannounceCall()).toBe(true)
    expect(emitted.map(e => e.event)).toEqual(['call:rejoin', 'voice:state', 'stream:watching'])
    expect(emitted[0].payload).toEqual({ conversationId: 'chan-1', kind: 'channel' })
    expect(emitted[1].payload).toMatchObject({ muted: true })
  })

  it('re-sends the streams this page had joined, which the dropped socket took with it', () => {
    inCall(true)
    joinStream('sharer-1')
    emitted.length = 0
    reannounceCall()
    expect(emitted.find(e => e.event === 'stream:watching')?.payload).toEqual({ sharers: ['sharer-1'] })
  })

  it('says nothing outside a call', () => {
    inCall(false)
    expect(reannounceCall()).toBe(false)
    expect(emitted).toEqual([])
  })

  it('says nothing while the media connection is still rejoining', () => {
    voice.activeConvId = 'chan-1'
    voice.activeKind = 'channel'
    voice.connected = false
    expect(reannounceCall()).toBe(false)
    expect(emitted).toEqual([])
  })
})

/**
 * Who this page is watching, told to the call as it changes: the server shows
 * everyone in the call the faces of who is watching each stream.
 */
describe('reporting the streams this page watches', () => {
  it('sends the whole list when a stream is joined and when one is left', async () => {
    inCall(true)
    await nextTick()
    emitted.length = 0
    joinStream('s1')
    await nextTick()
    joinStream('s2')
    await nextTick()
    leaveStream('s1')
    await nextTick()
    expect(emitted.filter(e => e.event === 'stream:watching').map(e => e.payload)).toEqual([
      { sharers: ['s1'] }, { sharers: ['s1', 's2'] }, { sharers: ['s2'] },
    ])
  })

  it('names the call room this page is in, and none outside a call', () => {
    inCall(true)
    expect(currentCallRoom.value).toBe('voice:chan-1')
    inCall(false)
    expect(currentCallRoom.value).toBe(null)
  })

  it('says nothing outside a call', async () => {
    inCall(false)
    await nextTick()
    joinStream('s1')
    await nextTick()
    expect(emitted.filter(e => e.event === 'stream:watching')).toEqual([])
  })
})

/** voiceSeat.ts asks for this when the call's list changes (see voiceSeat.test.ts). */
describe('resendStreamWatching', () => {
  it('sends the list again while watching something', () => {
    inCall(true)
    joinStream('s1')
    emitted.length = 0
    resendStreamWatching()
    expect(emitted).toEqual([{ event: 'stream:watching', payload: { sharers: ['s1'] } }])
  })

  it('says nothing while watching nothing, or outside a call', () => {
    inCall(true)
    emitted.length = 0
    resendStreamWatching()
    expect(emitted).toEqual([])
    inCall(false)
    joinStream('s1')
    emitted.length = 0
    resendStreamWatching()
    expect(emitted).toEqual([])
  })
})
