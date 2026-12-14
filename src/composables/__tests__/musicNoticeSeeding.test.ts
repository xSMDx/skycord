import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  music, setMusicTarget, listenToMusic, onMusicState,
  type MusicChannelView, type MusicEntryView,
} from '../useMusic'
import { pushToast } from '../useToasts'

/**
 * Which music state changes reach the toast stack, through onMusicState.
 *
 * What a given before-and-after says is musicNotices.test.ts. This file is the
 * wiring around it: the first state of a target is not news (`seeded`), a
 * state for another room is filed and not shown, and the list musicNotices
 * returns is pushed as it comes, so its last entry is the one in front.
 */
const emit = vi.fn()
vi.mock('../useSocket', () => ({ getSocket: () => ({ emit }) }))
vi.mock('../useToasts', async importOriginal => ({ ...(await importOriginal<typeof import('../useToasts')>()), pushToast: vi.fn() }))

const toast = vi.mocked(pushToast)
/** What was pushed, in order. */
const texts = (): string[] => toast.mock.calls.map(c => c[0])

const song = (id: string, over: Partial<MusicEntryView & { cover: string | null }> = {}) => ({
  id, kind: 'library' as const, title: `Song ${id}`, artist: null as string | null,
  durationSec: 200, addedBy: 'b', pinned: false, url: null as string | null, cover: null as string | null,
  elapsedMs: 0 as number | null, ...over,
})

const chan = (over: Partial<MusicChannelView> = {}): MusicChannelView => ({
  id: 'c1', name: 'Chill', createdBy: 'u1', now: null, queue: [], queued: 0,
  listeners: ['me'], previous: false, shuffle: false, loop: 'off', fairOrder: true,
  control: 'listeners', vote: null, lastChange: null, ...over,
})

/**
 * Room names are never reused: useMusic files every room's last state for the
 * life of the module, and a name filed by one test would be found by the next
 * and count as its first state.
 */
let rooms = 0
const room = (): string => `room-${++rooms}`

const CALL_A = { conversationId: 'a', kind: 'channel' as const }
const CALL_B = { conversationId: 'b', kind: 'channel' as const }

/** A call with `c1` already in its list and tuned in, so the next state can be news. */
const inCall = (target: typeof CALL_A, room: string | null, first: MusicChannelView[]): void => {
  setMusicTarget(target, room)
  onMusicState({ ...(room ? { room } : {}), channels: first })
  listenToMusic('c1')
  toast.mockClear()
}

beforeEach(() => {
  emit.mockClear(); toast.mockClear()
  music.channels = []; music.listeningTo = null; music.error = ''
  // Leaving first drops everything still held from the last test.
  setMusicTarget(null)
})

describe('the first state of a target is not news', () => {
  it('pushes nothing for the first snapshot, even over a list the last target left behind', () => {
    const [ra, rb] = [room(), room()]
    // Joining another call without a filed state for it keeps the old list on
    // screen until its first snapshot arrives. A channel id that is in both
    // would read as a song change if that snapshot were compared with it.
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    setMusicTarget(CALL_B, rb)
    onMusicState({ room: rb, channels: [chan({ now: song('e2') })] })
    expect(toast).not.toHaveBeenCalled()
    expect(music.channels[0].now?.id).toBe('e2')
  })

  it('speaks from the second snapshot on', () => {
    const [ra, rb] = [room(), room()]
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    setMusicTarget(CALL_B, rb)
    onMusicState({ room: rb, channels: [chan({ now: song('e2') })] })
    onMusicState({ room: rb, channels: [chan({ now: song('e3') })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e3'])
  })

  it('starts over when the target moves to another room', () => {
    const [ra, rb] = [room(), room()]
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    onMusicState({ room: ra, channels: [chan({ now: song('e2') })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e2'])   // seeded: it speaks
    toast.mockClear()
    setMusicTarget(CALL_B, rb)
    onMusicState({ room: rb, channels: [chan({ now: song('e3') })] })
    expect(toast).not.toHaveBeenCalled()
  })

  it('starts over when you leave the call', () => {
    inCall(CALL_A, null, [chan({ now: song('e1') })])
    onMusicState({ channels: [chan({ now: song('e2') })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e2'])
    toast.mockClear()
    setMusicTarget(null)
    // Whatever is on screen when the next state lands, that state is the first.
    music.channels = [chan({ now: song('e2') })]
    music.listeningTo = 'c1'
    onMusicState({ channels: [chan({ now: song('e5') })] })
    expect(toast).not.toHaveBeenCalled()
    onMusicState({ channels: [chan({ now: song('e6') })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e6'])
  })

  it('counts a state filed for the room as the first, so the next one speaks at once', () => {
    const [ra, rb] = [room(), room()]
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    onMusicState({ room: rb, channels: [chan({ now: song('x1') })] })
    expect(toast).not.toHaveBeenCalled()
    setMusicTarget(CALL_B, rb)
    expect(toast).not.toHaveBeenCalled()
    expect(music.channels[0].now?.id).toBe('x1')
    onMusicState({ room: rb, channels: [chan({ now: song('x2') })] })
    expect(texts()).toEqual(['Now playing in Chill · Song x2'])
  })
})

describe('what a later snapshot says', () => {
  it('announces a changed song in the channel you listen to, and nothing for one you do not', () => {
    const [ra] = [room()]
    inCall(CALL_A, ra, [
      chan({ now: song('e1') }),
      chan({ id: 'c2', name: 'Metal', now: song('m1') }),
    ])
    onMusicState({ room: ra, channels: [
      chan({ now: song('e2', { cover: '/c.jpg' }) }),
      chan({ id: 'c2', name: 'Metal', now: song('m2') }),
    ] })
    expect(texts()).toEqual(['Now playing in Chill · Song e2'])
    expect(toast).toHaveBeenCalledWith('Now playing in Chill · Song e2', { image: '/c.jpg' })
  })

  it('says nothing when you listen to no channel', () => {
    const [ra] = [room()]
    setMusicTarget(CALL_A, ra)
    onMusicState({ room: ra, channels: [chan({ now: song('e1') })] })
    onMusicState({ room: ra, channels: [chan({ now: song('e2') })] })
    expect(toast).not.toHaveBeenCalled()
  })

  it('files a snapshot for another room than the target, and shows nothing', () => {
    const [ra, elsewhere] = [room(), room()]
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    onMusicState({ room: elsewhere, channels: [chan({ now: song('z1') })] })
    onMusicState({ room: elsewhere, channels: [chan({ now: song('z2') })] })
    expect(toast).not.toHaveBeenCalled()
    expect(music.channels[0].now?.id).toBe('e1')
  })

  it('pushes the vote notice LAST, so it is the toast in front', () => {
    const [ra] = [room()]
    inCall(CALL_A, ra, [chan({ now: song('e1'), vote: { voters: ['me'], needed: 2 } })])
    onMusicState({ room: ra, channels: [chan({
      now: song('e2'),
      lastChange: { why: 'vote', votes: 2, listeners: 4, failed: null },
    })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e2', 'Skipped by vote · 2 of 4'])
    expect(toast.mock.calls.at(-1)?.[0]).toBe('Skipped by vote · 2 of 4')
  })

  it('pushes the failure notice LAST too', () => {
    const [ra] = [room()]
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    onMusicState({ room: ra, channels: [chan({
      now: song('e2'),
      lastChange: { why: 'failed', votes: 0, listeners: 1, failed: 'Could not play Song e1.' },
    })] })
    expect(texts()).toEqual(['Now playing in Chill · Song e2', 'Could not play Song e1.'])
  })

  it('does not toast the same change twice when the state repeats it', () => {
    const [ra] = [room()]
    const lastChange = { why: 'vote' as const, votes: 2, listeners: 4, failed: null }
    inCall(CALL_A, ra, [chan({ now: song('e1') })])
    onMusicState({ room: ra, channels: [chan({ now: song('e2'), lastChange })] })
    expect(texts()).toHaveLength(2)
    // Someone queued a song: a new state, the same last change.
    onMusicState({ room: ra, channels: [chan({ now: song('e2'), lastChange: { ...lastChange }, queued: 1 })] })
    expect(texts()).toHaveLength(2)
  })
})
