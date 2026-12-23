/// <reference types="node" />
/**
 * When Autoplay asks for a song and what it does with the answer, against the
 * real channel state and a chooser that answers when the test says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Autoplay, LATE_MS, AGAIN_MS, AGAIN_SILENT_MS } from '../sockets/autoplay'
import { MusicRooms, type AutoplayContext, type Source } from '../sockets/musicState'
import { DEFAULT_CAPS } from '../utils/musicLimits'
import { DEFAULT_MUSIC_SETTINGS } from '../sockets/musicRules'

const ROOM = 'voice:abc'
const song = (id: string, artist = `Singer ${id}`): Source => ({
  kind: 'catalog', id, title: `Song ${id}`, artist, durationSec: 200, hasCover: false, data: null, artistId: null, latinArtist: null,
})

interface Question { room: string; ctx: AutoplayContext; signal: AbortSignal; answer: (s: Source | null | 'no-answer') => Promise<void>; fail: () => Promise<void> }
let asked: Question[]
let ready: boolean
let changed: ReturnType<typeof vi.fn>
let start: ReturnType<typeof vi.fn>
let rooms: MusicRooms
let auto: Autoplay

/** Let what was just answered run its course. */
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  asked = []; ready = true
  rooms = new MusicRooms({ ...DEFAULT_CAPS, queuePerChannel: 20 }, (r, id) => auto.stop(r, id), Date.now, () => true, {
    settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false }), canAutoplay: () => true,
  })
  // As the socket layer does it: every broadcast ends with a look at what is wanted.
  changed = vi.fn((r: string) => auto.check(r))
  start = vi.fn()
  auto = new Autoplay({
    rooms, ready: () => ready, changed, start,
    pick: (room, ctx, signal) => new Promise((res, rej) => {
      asked.push({
        room, ctx, signal,
        answer: async s => { res(s); await settle() },
        fail: async () => { rej(new Error('secret detail')); await settle() },
      })
    }),
  })
})
afterEach(() => { auto.clear(); vi.useRealTimers(); vi.restoreAllMocks() })

/** A channel playing ana's song, with ana listening, and looked at once. */
const playing = (first: Source = song('a')): string => {
  const { id } = rooms.create(ROOM, 'Chill', first, 'ana') as { id: string }
  rooms.listen(ROOM, 'ana', id)
  auto.check(ROOM)
  return id
}
const end = (id: string) => { rooms.ended(ROOM, id); auto.check(ROOM) }
const now = (id: string) => (rooms.get(ROOM, id)!.now as { id: string } | null)?.id ?? null
const note = () => rooms.view(ROOM).channels[0].autoplayNote

describe('asking', () => {
  it('asks while the last song plays, once, however often the room is broadcast', () => {
    playing()
    for (let i = 0; i < 5; i++) auto.check(ROOM)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ room: ROOM, ctx: { remainingMs: 200_000, playedIds: ['a'] } })
  })

  it('does not ask with a queue, with nobody listening, or while the source cannot be asked', () => {
    const { id } = rooms.create(ROOM, 'Chill', song('a'), 'ana') as { id: string }
    auto.check(ROOM)
    rooms.listen(ROOM, 'ana', id)
    rooms.queue(ROOM, id, song('q'), 'ana')
    auto.check(ROOM)
    ready = false
    rooms.clear(ROOM, id)
    auto.check(ROOM)
    expect(asked).toHaveLength(0)
    ready = true
    auto.check(ROOM)
    expect(asked).toHaveLength(1)
  })

  it('asks for each channel of a room', () => {
    playing()
    const { id } = rooms.create(ROOM, 'Metal', song('b'), 'ben') as { id: string }
    rooms.listen(ROOM, 'ben', id)
    auto.check(ROOM)
    expect(asked.map(q => q.ctx.seeds[0].artist)).toEqual(['Singer a', 'Singer b'])
  })

  it('a queued song, the last listener leaving, the source going away or the channel closing aborts the question', async () => {
    const ways: ((id: string) => void)[] = [
      id => { rooms.queue(ROOM, id, song('q'), 'ana') },
      () => { rooms.listen(ROOM, 'ana', null) },
      () => { ready = false },
      id => { rooms.close(ROOM, id) },
    ]
    for (const way of ways) {
      asked = []; ready = true; rooms.clearAll(); auto.clear()
      const id = playing()
      way(id)
      auto.check(ROOM)
      expect(asked[0].signal.aborted).toBe(true)
      await asked[0].answer(song('p'))
      expect(start).not.toHaveBeenCalled()
      expect(changed).not.toHaveBeenCalled()
    }
  })

  it('a song that changes starts the question again, with what is true now', () => {
    const id = playing()
    end(id)
    expect(asked).toHaveLength(2)
    expect(asked[0].signal.aborted).toBe(true)
    expect(asked[1].ctx.remainingMs).toBe(0)
    rooms.queue(ROOM, id, song('b'), 'ana'); rooms.skip(ROOM, id); auto.check(ROOM)
    expect(asked[1].signal.aborted).toBe(true)
    expect(asked[2].ctx).toMatchObject({ remainingMs: 200_000, playedIds: ['a', 'b'] })
  })
})

describe('the answer', () => {
  it('gives the song and does not start it while another plays', async () => {
    const id = playing()
    await asked[0].answer(song('p'))
    expect(start).not.toHaveBeenCalled()
    expect(now(id)).toBe('a')
    auto.check(ROOM)
    expect(asked).toHaveLength(1)
    end(id)
    expect(now(id)).toBe('p')
    // And the one after it is asked for at once.
    expect(asked).toHaveLength(2)
  })

  it('in silence it starts the song and tells the room', async () => {
    const id = playing()
    end(id)
    await asked[1].answer(song('p'))
    expect(now(id)).toBe('p')
    expect(changed).toHaveBeenCalledWith(ROOM)
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]).toMatchObject([ROOM, id, { id: 'p', addedBy: null }])
    // The clock of the silence is over with it.
    await vi.advanceTimersByTimeAsync(LATE_MS * 2)
    expect(note()).toBeNull()
  })

  it('nothing found is not asked again until the song changes', async () => {
    const id = playing()
    await asked[0].answer(null)
    auto.check(ROOM); auto.check(ROOM)
    expect(asked).toHaveLength(1)
    expect(note()).toBeNull()
    end(id)
    expect(asked).toHaveLength(2)
    await asked[1].answer(null)
    expect(note()).toBe('ran-out')
    expect(changed).toHaveBeenCalledTimes(1)
    auto.check(ROOM)
    expect(asked).toHaveLength(2)
  })

  it('a source that did not answer is asked again after a while, and the song it then finds waits', async () => {
    const id = playing()
    await asked[0].answer('no-answer')
    auto.check(ROOM)
    expect(asked).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(asked).toHaveLength(2)
    await asked[1].answer(song('p'))
    end(id)
    expect(now(id)).toBe('p')
    expect(note()).toBeNull()
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    expect(asked.filter(q => q.ctx.playedIds.length === 1)).toHaveLength(2)
  })

  it('waiting to ask again ends with the song, the channel or the switch', async () => {
    const id = playing()
    await asked[0].answer('no-answer')
    rooms.setAutoplay(ROOM, id, false); auto.check(ROOM)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    expect(asked).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a pick that throws is nothing found, and logs a fixed line', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const id = playing()
    end(id)
    await asked[1].fail()
    expect(note()).toBe('ran-out')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret detail')
  })
})

describe('silence', () => {
  it('for 15 seconds without an answer: says there was none, aborts, and a late answer starts nothing', async () => {
    const id = playing()
    end(id)
    await vi.advanceTimersByTimeAsync(LATE_MS - 1)
    expect(note()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(note()).toBe('no-answer')
    expect(asked[1].signal.aborted).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
    await asked[1].answer(song('p'))
    expect(now(id)).toBeNull()
    expect(start).not.toHaveBeenCalled()
  })

  it('looking at the room again does not start the 15 seconds again', async () => {
    const id = playing()
    end(id)
    for (let i = 0; i < 3; i++) { await vi.advanceTimersByTimeAsync(LATE_MS / 3); auto.check(ROOM) }
    expect(note()).toBe('no-answer')
  })

  it('a source that is away is waited for as long, and no longer', async () => {
    const id = playing()
    ready = false
    end(id)
    await vi.advanceTimersByTimeAsync(5_000)
    ready = true
    auto.check(ROOM)
    expect(asked).toHaveLength(2)
    ready = false
    auto.check(ROOM)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(note()).toBe('no-answer')
  })

  it('one failure does not end the music: it is asked again every few seconds while the 15 last', async () => {
    const id = playing()
    end(id)
    await asked[1].answer('no-answer')
    expect(note()).toBeNull()
    await vi.advanceTimersByTimeAsync(AGAIN_SILENT_MS)
    expect(asked).toHaveLength(3)
    await asked[2].answer(song('p'))
    expect(now(id)).toBe('p')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('never says ran-out when there was no starting song', async () => {
    const id = playing({ kind: 'link', url: 'https://example.test/a.mp3' })
    end(id)
    await vi.advanceTimersByTimeAsync(LATE_MS * 2)
    expect(asked).toHaveLength(0)
    expect(note()).toBeNull()
    expect(changed).not.toHaveBeenCalled()
  })

  it('turning the switch off and on asks again', async () => {
    const id = playing()
    end(id)
    await asked[1].answer(null)
    rooms.setAutoplay(ROOM, id, false); auto.check(ROOM)
    rooms.setAutoplay(ROOM, id, true); auto.check(ROOM)
    expect(asked).toHaveLength(3)
    await asked[2].answer(song('p'))
    expect(now(id)).toBe('p')
  })
})
