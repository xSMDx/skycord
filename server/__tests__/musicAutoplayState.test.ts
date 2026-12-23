/// <reference types="node" />
/**
 * What a music channel knows about Autoplay. The state machine alone: nobody
 * is asked for a song here, one is given to it. Its other rules are in
 * musicState.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTOPLAY_IDLE_MS, MusicRooms, RESTART_AFTER_MS, type Source, type Track } from '../sockets/musicState'
import { DEFAULT_CAPS } from '../utils/musicLimits'
import { DEFAULT_MUSIC_SETTINGS, type MusicSettings } from '../sockets/musicRules'
import { songKey } from '../utils/songNames'

const ROOM = 'voice:abc'
const song = (id: string, artist = `Singer ${id}`, over: Partial<Extract<Source, { kind: 'catalog' }>> = {}): Source => ({
  kind: 'catalog', id, title: `Song ${id}`, artist, durationSec: 200, hasCover: false,
  data: `DATA-${id}`, artistId: `ARTIST-ID-${id}`, latinArtist: `LATIN-${id}`, ...over,
})
const link = (n: number): Source => ({ kind: 'link', url: `https://example.test/${n}.mp3` })
const upload = (id: string, artist: string): Source => ({ kind: 'library', trackId: id, title: `Upload ${id}`, artist, durationSec: 100, cover: null })

let can = true
let started: Track[] = []
const make = (settings: Partial<MusicSettings> = {}) => {
  started = []
  return new MusicRooms({ ...DEFAULT_CAPS, queuePerChannel: 20 }, () => {}, Date.now, () => true, {
    settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false, ...settings }),
    canAutoplay: () => can,
    onStarted: (_r, _c, t) => started.push(t),
  })
}

/** A channel playing one of ana's songs, with ana listening. */
const playing = (m: MusicRooms, first: Source = song('a')): string => {
  const { id } = m.create(ROOM, 'Chill', first, 'ana') as { id: string }
  m.listen(ROOM, 'ana', id)
  return id
}
/** The same, one step on: an Autoplay song is playing. */
const autoplaying = (m: MusicRooms, pick: Source = song('p1')): string => {
  const id = playing(m)
  expect(m.givePick(ROOM, id, pick).ok).toBe(true)
  m.ended(ROOM, id)
  expect(m.get(ROOM, id)!.now!.addedBy).toBeNull()
  return id
}
const view = (m: MusicRooms) => m.view(ROOM).channels[0]

beforeEach(() => { vi.useFakeTimers(); can = true })
afterEach(() => { vi.useRealTimers() })

describe('the switch', () => {
  it('starts from the server setting', () => {
    for (const autoplay of [true, false]) {
      const m = make({ autoplay })
      playing(m)
      expect(view(m).autoplay).toBe(autoplay)
      expect(view(m).autoplayable).toBe(true)
    }
  })

  it('is only offered where there is a source to play from', () => {
    can = false
    const m = make()
    const id = playing(m)
    expect('autoplayable' in view(m)).toBe(false)
    expect(m.wantsPick(ROOM, id)).toBe(false)
    expect(m.setAutoplay(ROOM, id, true).ok).toBe(false)
  })

  it('takes true and false and nothing else', () => {
    const m = make()
    const id = playing(m)
    for (const odd of ['on', 1, null, undefined, {}]) expect(m.setAutoplay(ROOM, id, odd).ok).toBe(false)
    expect(m.setAutoplay(ROOM, id, false).ok).toBe(true)
    expect(view(m).autoplay).toBe(false)
    expect(m.setAutoplay(ROOM, 'gone', true).ok).toBe(false)
  })
})

describe('where it starts from', () => {
  it('remembers the last five songs people played, newest first, and passes over links and nameless uploads', () => {
    const m = make()
    const id = playing(m, song('1'))
    for (const s of [link(1), song('2'), upload('u', ''), upload('v', '🎵'), upload('w', 'Up Loader'), song('3'), song('4'), song('5')]) {
      m.queue(ROOM, id, s, 'ana'); m.ended(ROOM, id)
    }
    const seeds = m.autoplayContext(ROOM, id)!.seeds
    expect(seeds.map(s => s.artist)).toEqual(['Singer 5', 'Singer 4', 'Singer 3', 'Up Loader', 'Singer 2'])
    expect(seeds[0]).toEqual({ artist: 'Singer 5', latinArtist: 'LATIN-5', artistId: 'ARTIST-ID-5' })
    expect(seeds[3]).toEqual({ artist: 'Up Loader', latinArtist: null, artistId: null })
    expect(view(m).autoplaySeed).toBe('Singer 5')
  })

  it('a song played again from the start is one starting song', () => {
    const m = make()
    const id = playing(m, song('1'))
    m.setLoop(ROOM, id, 'song'); m.ended(ROOM, id); m.ended(ROOM, id)
    expect(m.autoplayContext(ROOM, id)!.seeds).toHaveLength(1)
  })

  it('only links: there is nobody to start from, so nothing is wanted', () => {
    const m = make()
    const id = playing(m, link(1))
    expect(m.wantsPick(ROOM, id)).toBe(false)
    expect(view(m).autoplaySeed).toBeNull()
  })

  it('says who was just heard, what was played, and how long is left', () => {
    const m = make()
    const id = playing(m, song('1'))
    m.queue(ROOM, id, song('2'), 'ana'); m.ended(ROOM, id)
    m.queue(ROOM, id, song('3'), 'ana'); m.ended(ROOM, id)
    vi.advanceTimersByTime(50_000)
    const c = m.autoplayContext(ROOM, id)!
    expect(c.recentArtists).toEqual(['Singer 2', 'LATIN-2', 'Singer 3', 'LATIN-3'])
    expect(c.playedIds).toEqual(['1', '2', '3'])
    expect(c.remainingMs).toBe(150_000)
    m.ended(ROOM, id)
    expect(m.autoplayContext(ROOM, id)).toMatchObject({ remainingMs: 0, recentArtists: ['Singer 2', 'LATIN-2', 'Singer 3', 'LATIN-3'] })
    m.queue(ROOM, id, song('4', 'X', { durationSec: null }), 'ana'); m.skip(ROOM, id)
    expect(m.autoplayContext(ROOM, id)!.remainingMs).toBeNull()
    expect(m.autoplayContext(ROOM, 'gone')).toBeNull()
  })

  it('knows a played song by its title and singer too, an upload as well as one from the source', () => {
    const m = make()
    const id = playing(m, song('1'))
    m.queue(ROOM, id, upload('u1', 'Dara'), 'ana'); m.ended(ROOM, id)
    m.queue(ROOM, id, link(1), 'ana'); m.ended(ROOM, id)
    const c = m.autoplayContext(ROOM, id)!
    expect(c.playedIds).toEqual(['1'])
    expect(c.playedSongs).toEqual([songKey('Song 1', 'Singer 1'), songKey('Upload u1', 'Dara')])
  })

  it('remembers fifty played songs', () => {
    const m = make()
    const id = playing(m, song('0'))
    for (let i = 1; i <= 60; i++) { m.queue(ROOM, id, song(String(i)), 'ana'); m.ended(ROOM, id) }
    const { playedIds, playedSongs } = m.autoplayContext(ROOM, id)!
    expect(playedSongs).toHaveLength(50)
    expect(playedIds).toHaveLength(50)
    expect(playedIds[49]).toBe('60')
  })
})

describe('when a song is wanted', () => {
  it('only with Autoplay on, a listener, an empty queue, no loop, somebody to start from and none waiting', () => {
    const cases: [string, (m: MusicRooms, id: string) => void, (m: MusicRooms, id: string) => void][] = [
      ['the switch', (m, id) => m.setAutoplay(ROOM, id, false), (m, id) => m.setAutoplay(ROOM, id, true)],
      ['a listener', (m) => m.listen(ROOM, 'ana', null), (m, id) => m.listen(ROOM, 'ana', id)],
      ['the queue', (m, id) => m.queue(ROOM, id, song('q'), 'ana'), (m, id) => m.clear(ROOM, id)],
      ['loop song', (m, id) => m.setLoop(ROOM, id, 'song'), (m, id) => m.setLoop(ROOM, id, 'off')],
      ['loop queue', (m, id) => m.setLoop(ROOM, id, 'queue'), (m, id) => m.setLoop(ROOM, id, 'off')],
      ['the source', () => { can = false }, () => { can = true }],
      ['one waiting', (m, id) => m.givePick(ROOM, id, song('p')), (m, id) => { m.queue(ROOM, id, song('q'), 'ana'); m.clear(ROOM, id) }],
    ]
    for (const [name, off, on] of cases) {
      const m = make()
      const id = playing(m)
      expect(m.wantsPick(ROOM, id), name).toBe(true)
      off(m, id)
      expect(m.wantsPick(ROOM, id), name).toBe(false)
      on(m, id)
      expect(m.wantsPick(ROOM, id), name).toBe(true)
    }
    expect(make().wantsPick(ROOM, 'gone')).toBe(false)
  })

  it('a song nobody wants any more is refused', () => {
    const m = make()
    const id = playing(m)
    m.queue(ROOM, id, song('q'), 'ana')
    expect(m.givePick(ROOM, id, song('p')).ok).toBe(false)
    expect(m.givePick(ROOM, 'gone', song('p')).ok).toBe(false)
    m.ended(ROOM, id)
    expect(m.get(ROOM, id)!.now).toMatchObject({ id: 'q' })
  })
})

describe('the waiting song', () => {
  it('starts when the last one ends, and when it is skipped, added by nobody', () => {
    for (const how of ['end', 'skip'] as const) {
      const m = make()
      const id = playing(m)
      expect(m.givePick(ROOM, id, song('p'))).toEqual({ ok: true })
      const r = how === 'end' ? m.ended(ROOM, id) : m.skip(ROOM, id)
      expect(r.now).toMatchObject({ id: 'p', data: 'DATA-p', addedBy: null, pinned: false })
      expect(view(m).now).toMatchObject({ ref: 'p', addedBy: null })
      expect(view(m).lastChange?.why).toBe(how)
      expect(m.get(ROOM, id)!.startedAt).toBe(Date.now())
      expect(started.map(t => t.addedBy)).toEqual(['ana', null])
      // And the next one is wanted already.
      expect(m.wantsPick(ROOM, id)).toBe(true)
    }
  })

  it('people\'s songs go first', () => {
    const m = make()
    const id = playing(m)
    m.givePick(ROOM, id, song('p'))
    m.queue(ROOM, id, song('q'), 'ben')
    m.ended(ROOM, id)
    expect(m.get(ROOM, id)!.now).toMatchObject({ id: 'q', addedBy: 'ben' })
  })

  it('is dropped by a queued song, loop, the switch and the last listener leaving', () => {
    const drops: [string, (m: MusicRooms, id: string) => void][] = [
      ['queue', (m, id) => { m.queue(ROOM, id, song('q'), 'ana'); m.clear(ROOM, id) }],
      ['loop', (m, id) => { m.setLoop(ROOM, id, 'queue'); m.setLoop(ROOM, id, 'off') }],
      ['switch', (m, id) => { m.setAutoplay(ROOM, id, false); m.setAutoplay(ROOM, id, true) }],
      ['tuning out', (m) => m.listen(ROOM, 'ana', null)],
      ['leaving', (m) => { m.forget('ana') }],
    ]
    for (const [name, drop] of drops) {
      const m = make()
      const id = playing(m)
      m.givePick(ROOM, id, song('p'))
      drop(m, id)
      expect(m.ended(ROOM, id).now, name).toBeNull()
    }
  })

  it('given to a silent channel, starts at once', () => {
    const m = make()
    const id = playing(m)
    m.ended(ROOM, id)
    expect(m.get(ROOM, id)!.now).toBeNull()
    const r = m.givePick(ROOM, id, song('p'))
    expect(r.now).toMatchObject({ id: 'p', addedBy: null })
    expect(view(m).lastChange?.why).toBe('end')
  })
})

describe('a song nobody added', () => {
  it('is not a starting song, takes no turn and is not put back by loop queue', () => {
    const m = make({ takeTurns: true })
    const id = autoplaying(m)
    expect(m.autoplayContext(ROOM, id)!.seeds.map(s => s.artist)).toEqual(['Singer a'])
    expect([...m.get(ROOM, id)!.lastPlayed.keys()]).toEqual(['ana'])
    m.setLoop(ROOM, id, 'queue')
    expect(m.ended(ROOM, id).now).toBeNull()
    expect(m.get(ROOM, id)!.queue).toEqual([])
  })

  it('a queued song removes the ones waiting in Up next', () => {
    const m = make()
    const id = autoplaying(m)
    // Going back puts the playing one at the front of the queue.
    m.previous(ROOM, id)
    expect(m.get(ROOM, id)!.queue.map(t => t.addedBy)).toEqual([null])
    m.queue(ROOM, id, song('q'), 'ben')
    expect(m.get(ROOM, id)!.queue.map(t => t.addedBy)).toEqual(['ben'])
  })

  it('skipped, keeps its singer out and drops a waiting song by them', () => {
    const m = make()
    const id = autoplaying(m, song('p1', 'Dara'))
    m.givePick(ROOM, id, song('p2', 'Dara, Mina'))
    expect(m.skip(ROOM, id).now).toBeNull()
    expect(m.autoplayContext(ROOM, id)!.skippedArtists).toEqual(['Dara', 'LATIN-p1'])
    // One that was being looked for meanwhile is refused too; anybody else is fine.
    expect(m.givePick(ROOM, id, song('p3', 'dara')).ok).toBe(false)
    expect(m.givePick(ROOM, id, song('p4', 'Mina')).ok).toBe(true)
  })

  it('one that plays to its end, and a person\'s song that is skipped, keep nobody out', () => {
    const m = make()
    const id = autoplaying(m)
    m.ended(ROOM, id)
    m.queue(ROOM, id, song('q'), 'ana'); m.skip(ROOM, id); m.skip(ROOM, id)
    expect(m.autoplayContext(ROOM, id)!.skippedArtists).toEqual([])
  })
})

describe('when it stops', () => {
  it('after three that fail in a row; one that plays starts the count again', () => {
    const m = make()
    const id = autoplaying(m)
    const fail = (next: string) => { m.givePick(ROOM, id, song(next)); return m.ended(ROOM, id, { failed: true }) }
    expect(fail('2').now).toMatchObject({ id: '2' })
    expect(fail('3').now).toMatchObject({ id: '3' })
    m.givePick(ROOM, id, song('4')); m.ended(ROOM, id)          // 3 played
    expect(fail('5').now).toMatchObject({ id: '5' })
    expect(fail('6').now).toMatchObject({ id: '6' })
    expect(view(m).autoplayNote).toBeNull()
    expect(fail('7').now).toBeNull()
    expect(view(m).autoplayNote).toBe('ran-out')
    expect(view(m).lastChange).toMatchObject({ why: 'failed', failed: "Couldn't play Song 6." })
    expect(m.wantsPick(ROOM, id)).toBe(false)
  })

  it('a person\'s song that fails is not counted', () => {
    const m = make()
    const id = playing(m)
    for (let i = 0; i < 4; i++) { m.queue(ROOM, id, song(`q${i}`), 'ana'); m.ended(ROOM, id, { failed: true }) }
    m.givePick(ROOM, id, song('p'))
    expect(m.ended(ROOM, id, { failed: true }).now).toMatchObject({ id: 'p' })
  })

  it('when nobody touched anything for three hours of it, after the song', () => {
    const m = make()
    const id = autoplaying(m)
    vi.advanceTimersByTime(AUTOPLAY_IDLE_MS - 60_000)
    m.givePick(ROOM, id, song('p2'))
    expect(m.ended(ROOM, id).now).toMatchObject({ id: 'p2' })
    m.givePick(ROOM, id, song('p3'))
    vi.advanceTimersByTime(60_000)
    expect(m.get(ROOM, id)!.now).toMatchObject({ id: 'p2' })     // the song is not cut
    expect(m.ended(ROOM, id).now).toBeNull()
    expect(view(m).autoplayNote).toBe('idle')
    expect(m.wantsPick(ROOM, id)).toBe(false)
  })

  it('a long queue of people\'s own songs is not counted', () => {
    const m = make()
    const id = playing(m)
    vi.advanceTimersByTime(AUTOPLAY_IDLE_MS * 2)
    m.givePick(ROOM, id, song('p1'))
    expect(m.ended(ROOM, id).now).toMatchObject({ id: 'p1' })
    m.givePick(ROOM, id, song('p2'))
    expect(m.ended(ROOM, id).now).toMatchObject({ id: 'p2' })
  })

  it.each([
    ['shuffle', (m, id) => m.setShuffle(ROOM, id, true)],
    ['loop', (m, id) => { m.setLoop(ROOM, id, 'song'); m.setLoop(ROOM, id, 'off') }],
    ['seek', (m, id) => m.seek(ROOM, id, 3)],
    ['pause', (m, id) => { m.pause(ROOM, id); m.resume(ROOM, id) }],
    ['previous (a restart)', (m, id) => { vi.advanceTimersByTime(RESTART_AFTER_MS + 1); m.previous(ROOM, id) }],
    ['somebody tuning in', (m, id) => m.listen(ROOM, 'ben', id)],
    ['a vote', (m, id) => m.vote(ROOM, id, 'ana', 'an old song') ],
    ['the switch', (m, id) => { m.setAutoplay(ROOM, id, false); m.setAutoplay(ROOM, id, true) }],
    ['a queued song taken out again', (m, id) => m.remove(ROOM, id, (m.queue(ROOM, id, song('q'), 'ana') as { entryId: string }).entryId)],
    ['clear', (m, id) => m.clear(ROOM, id)],
  ] as [string, (m: MusicRooms, id: string) => void][])('%s starts the three hours again', (_n, press) => {
    const m = make()
    const id = autoplaying(m)
    vi.advanceTimersByTime(AUTOPLAY_IDLE_MS - 10_000)
    press(m, id)
    vi.advanceTimersByTime(60_000)
    expect(m.givePick(ROOM, id, song('p2')).ok).toBe(true)
    expect(m.ended(ROOM, id).now).toMatchObject({ id: 'p2' })
  })

  it('somebody dropping out does not', () => {
    const m = make()
    const id = autoplaying(m)
    m.listen(ROOM, 'ben', id)
    vi.advanceTimersByTime(AUTOPLAY_IDLE_MS - 10_000)
    m.forget('ben')
    vi.advanceTimersByTime(10_000)
    expect(m.wantsPick(ROOM, id)).toBe(false)
  })

  it('says why only in a silent channel, and the note goes when a song starts or the switch is turned on', () => {
    const m = make()
    const id = playing(m)
    m.endAutoplay(ROOM, id, 'ran-out')
    expect(view(m).autoplayNote).toBeNull()
    m.ended(ROOM, id)
    m.endAutoplay(ROOM, id, 'ran-out')
    expect(view(m).autoplayNote).toBe('ran-out')
    expect(m.wantsPick(ROOM, id)).toBe(false)
    m.listen(ROOM, 'ben', id)
    expect(m.wantsPick(ROOM, id)).toBe(false)

    m.setAutoplay(ROOM, id, true)
    expect(view(m).autoplayNote).toBeNull()
    expect(m.wantsPick(ROOM, id)).toBe(true)

    m.endAutoplay(ROOM, id, 'idle')
    m.queue(ROOM, id, song('q'), 'ana'); m.skip(ROOM, id)
    expect(view(m).autoplayNote).toBeNull()
  })
})

describe('what a client is told', () => {
  it('never the waiting song, nor what is only for the server', () => {
    const m = make()
    const id = autoplaying(m)
    m.givePick(ROOM, id, song('waiting'))
    m.queue(ROOM, id, song('z'), 'ana')
    const said = JSON.stringify(m.view(ROOM))
    for (const secret of ['DATA-', 'LATIN-', 'ARTIST-ID-', 'waiting', 'latinArtist', 'artistId', 'skippedArtists']) expect(said).not.toContain(secret)
  })

  it('and lists the rooms\' channels for whoever asks for songs', () => {
    const m = make()
    const id = playing(m)
    expect(m.channelIds(ROOM)).toEqual([id])
    expect(m.channelIds('voice:none')).toEqual([])
  })
})
