import { describe, it, expect } from 'vitest'
import {
  canControlMusic, voteText, turnsText, nextLoop, playNextIndex,
  canSkipMusic, canCloseMusic, showVoteBanner, skipCount, skipPassNote, whenText, historyRow, autoplayText, type HistoryEntry,
} from '../musicControl'
import type { MusicChannelView, MusicEntryView } from '../useMusic'

const entry = (id: string, addedBy: string | null): MusicEntryView => ({
  id, kind: 'library', title: id, artist: null, durationSec: 100, addedBy, pinned: false,
})

const chan = (over: Partial<MusicChannelView> = {}): MusicChannelView => ({
  id: 'c1', name: 'Chill', createdBy: 'u1', now: null, queue: [], queued: 0,
  listeners: [], previous: false, shuffle: false, loop: 'off', fairOrder: true,
  control: 'listeners', vote: null, lastChange: null, ...over,
})

const people = [
  { id: 'n', name: 'Nima' }, { id: 's', name: 'Sam' }, { id: 'b', name: 'Bea' },
]

describe('canControlMusic', () => {
  it('lets a listener control', () => {
    expect(canControlMusic(chan({ listeners: ['n'] }), 'n', false)).toBe(true)
  })
  it('refuses someone who is not listening', () => {
    expect(canControlMusic(chan({ listeners: ['s'] }), 'n', false)).toBe(false)
  })
  it('lets anyone control when the channel is open to the call', () => {
    expect(canControlMusic(chan({ control: 'call' }), 'n', false)).toBe(true)
  })
  it('lets Manage music control without listening', () => {
    expect(canControlMusic(chan(), 'n', true)).toBe(true)
  })
})

describe('voteText', () => {
  it('is null with no vote', () => {
    expect(voteText(chan(), people)).toBeNull()
  })
  it('names one voter', () => {
    expect(voteText(chan({ vote: { voters: ['n'], needed: 2 } }), people))
      .toBe('Nima wants to skip · 1 more vote')
  })
  it('names two voters', () => {
    expect(voteText(chan({ vote: { voters: ['n', 's'], needed: 3 } }), people))
      .toBe('Nima and Sam want to skip · 1 more vote')
  })
  it('names three voters and counts several more', () => {
    expect(voteText(chan({ vote: { voters: ['n', 's', 'b'], needed: 6 } }), people))
      .toBe('Nima, Sam and Bea want to skip · 3 more votes')
  })
  it('calls an unknown voter Someone', () => {
    expect(voteText(chan({ vote: { voters: ['zz'], needed: 2 } }), people))
      .toBe('Someone wants to skip · 1 more vote')
  })
})

describe('turnsText', () => {
  const q = [entry('a', 'n'), entry('b', 's'), entry('c', 'n'), entry('d', 'b')]
  it('lists each adder once, in Up next order', () => {
    expect(turnsText(chan({ queue: q }), people)).toBe('Taking turns: Nima, Sam, Bea')
  })
  it('is null with fewer than two adders', () => {
    expect(turnsText(chan({ queue: [entry('a', 'n'), entry('b', 'n')] }), people)).toBeNull()
  })
  it('is null with fair order off', () => {
    expect(turnsText(chan({ queue: q, fairOrder: false }), people)).toBeNull()
  })
  it('is null while shuffle is on', () => {
    expect(turnsText(chan({ queue: q, shuffle: true }), people)).toBeNull()
  })
})

describe('nextLoop', () => {
  it('cycles off, song, queue, off', () => {
    expect(nextLoop('off')).toBe('song')
    expect(nextLoop('song')).toBe('queue')
    expect(nextLoop('queue')).toBe('off')
  })
})

describe('playNextIndex', () => {
  const q = (...flags: string[]): MusicEntryView[] =>
    flags.map((f, i) => ({ ...entry(`e${i}`, 'n'), pinned: f === 'p' }))

  it('puts a loose entry just after the leading pinned run', () => {
    expect(playNextIndex(q('p', 'p', '-', '-', '-'), 'e4')).toBe(2)
  })
  it('puts it first when nothing is pinned', () => {
    expect(playNextIndex(q('-', '-', '-'), 'e2')).toBe(0)
  })
  it('does nothing for an entry already inside the run', () => {
    expect(playNextIndex(q('p', 'p', '-'), 'e0')).toBeNull()
    expect(playNextIndex(q('p', 'p', '-'), 'e1')).toBeNull()
  })
  it('pins the first loose entry where it is, so it stays next', () => {
    expect(playNextIndex(q('p', '-', '-'), 'e1')).toBe(1)
    expect(playNextIndex(q('-', '-'), 'e0')).toBe(0)
  })
  it('counts only the leading run, not pins further down', () => {
    expect(playNextIndex(q('p', '-', 'p', '-'), 'e3')).toBe(1)
  })
  it('is null for an entry that is not queued', () => {
    expect(playNextIndex(q('-'), 'zz')).toBeNull()
  })
})

describe('showVoteBanner', () => {
  const open = chan({ vote: { voters: ['n'], needed: 2 }, listeners: ['n', 's'] })
  it('shows to someone who can control and has not voted', () => {
    expect(showVoteBanner(open, 's', true)).toBe(true)
  })
  it('hides once I have voted', () => {
    expect(showVoteBanner(open, 'n', true)).toBe(false)
  })
  it('hides from someone who cannot control', () => {
    expect(showVoteBanner(open, 'x', false)).toBe(false)
  })
  it('hides with no vote open', () => {
    expect(showVoteBanner(chan(), 's', true)).toBe(false)
  })
})

describe('skipCount', () => {
  it('is null with no vote', () => {
    expect(skipCount(chan())).toBeNull()
  })
  it('reads voters over needed', () => {
    expect(skipCount(chan({ vote: { voters: ['n'], needed: 3 } }))).toEqual({ votes: 1, needed: 3, text: '1/3' })
  })
})

describe('skipPassNote', () => {
  const pinned = { ...entry('e1', 'n'), pinned: true }
  const vote = { voters: ['n', 's'], needed: 3 }
  it('notes a pinned first song added by a voter', () => {
    expect(skipPassNote(chan({ vote, queue: [pinned] }))).toBe('Plays when the skip passes')
  })
  it('is null with no vote', () => {
    expect(skipPassNote(chan({ queue: [pinned] }))).toBeNull()
  })
  it('is null when the first song is not pinned', () => {
    expect(skipPassNote(chan({ vote, queue: [entry('e1', 'n')] }))).toBeNull()
  })
  it('is null when its adder did not vote', () => {
    expect(skipPassNote(chan({ vote, queue: [{ ...pinned, addedBy: 'b' }] }))).toBeNull()
  })
  it('is null for an empty queue', () => {
    expect(skipPassNote(chan({ vote }))).toBeNull()
  })
})

describe('whenText', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()
  it('says just now under a minute', () => { expect(whenText(ago(20_000), now)).toBe('Just now') })
  it('counts minutes', () => { expect(whenText(ago(4 * 60_000), now)).toBe('4 min ago') })
  it('counts hours', () => { expect(whenText(ago(3 * 3_600_000), now)).toBe('3 h ago') })
  it('says Yesterday for the day before', () => { expect(whenText(ago(30 * 3_600_000), now)).toBe('Yesterday') })
  it('counts days after that', () => { expect(whenText(ago(5 * 86_400_000), now)).toBe('5 days ago') })
  it('is empty for a bad date', () => { expect(whenText('nope', now)).toBe('') })
})

describe('historyRow', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const at = new Date(now - 9 * 60_000).toISOString()
  const lib: HistoryEntry = { kind: 'library', ref: 'r', title: 'Nights', artist: 'Frank Ocean', durationSec: 300, addedBy: 'n', playedAt: at }
  it('shows title, artist, adder and when', () => {
    expect(historyRow(lib, people, now)).toEqual({ title: 'Nights', artist: 'Frank Ocean', by: 'Nima', autoplay: false, when: '9 min ago' })
  })
  it('calls a link "a link" and leaves the artist out', () => {
    const link: HistoryEntry = { kind: 'link', ref: null, title: null, artist: null, durationSec: null, addedBy: 's', playedAt: at }
    expect(historyRow(link, people, now)).toEqual({ title: 'a link', artist: null, by: 'Sam', autoplay: false, when: '9 min ago' })
  })
  it('omits an adder who is not in the call', () => {
    expect(historyRow({ ...lib, addedBy: 'gone' }, people, now).by).toBeNull()
  })
})

describe('canSkipMusic', () => {
  const now = { ...entry('e1', 'n'), url: null, cover: null, elapsedMs: 0 }
  it('lets someone with control skip', () => {
    expect(canSkipMusic(chan({ now }), 's', true)).toBe(true)
  })
  it('lets the adder skip without control', () => {
    expect(canSkipMusic(chan({ now }), 'n', false)).toBe(true)
  })
  it('refuses someone else without control', () => {
    expect(canSkipMusic(chan({ now }), 's', false)).toBe(false)
  })
  it('refuses when nothing is playing', () => {
    expect(canSkipMusic(chan(), 'n', true)).toBe(false)
  })
})

describe('canCloseMusic', () => {
  it('lets whoever opened the channel close it without control', () => {
    expect(canCloseMusic(chan({ createdBy: 'n' }), 'n', false)).toBe(true)
  })
  it('lets someone with control close it', () => {
    expect(canCloseMusic(chan({ createdBy: 'u1' }), 's', true)).toBe(true)
  })
  it('refuses someone who neither opened it nor controls it', () => {
    expect(canCloseMusic(chan({ createdBy: 'u1' }), 's', false)).toBe(false)
  })
})

describe('a song nobody added', () => {
  it('is in nobody\'s turn', () => {
    const queue = [entry('p', null), entry('a', 'n')]
    expect(turnsText(chan({ queue }), people)).toBeNull()
    expect(turnsText(chan({ queue: [...queue, entry('b', 's')] }), people)).toBe('Taking turns: Nima, Sam')
  })
  it('is not what a vote was about', () => {
    const queue = [{ ...entry('p', null), pinned: true }]
    expect(skipPassNote(chan({ queue, vote: { voters: ['n'], needed: 2 } }))).toBeNull()
  })
  it('is skipped by whoever has control, and by nobody else', () => {
    const now = { ...entry('p', null), url: null, cover: null, elapsedMs: 0 }
    expect(canSkipMusic(chan({ now }), 'n', false)).toBe(false)
    expect(canSkipMusic(chan({ now }), 'n', true)).toBe(true)
  })
  it('says so in History, where a person who left is only left out', () => {
    const e: HistoryEntry = { kind: 'catalog', ref: 'r', title: 'Nights', artist: 'X', durationSec: 1, addedBy: null, playedAt: new Date(0).toISOString() }
    expect(historyRow(e, people, 0)).toMatchObject({ by: null, autoplay: true })
    expect(historyRow({ ...e, addedBy: 'gone' }, people, 0)).toMatchObject({ by: null, autoplay: false })
  })
})

describe('autoplayText', () => {
  it('names who it goes on from', () => {
    expect(autoplayText(chan({ autoplay: true, autoplaySeed: 'Homayoun Shajarian' }))).toBe('After the queue: songs like Homayoun Shajarian')
  })
  it('says what it does when there is nobody yet, on an older server too', () => {
    expect(autoplayText(chan({ autoplay: true, autoplaySeed: null }))).toBe('Keeps the music going when the queue runs out')
    expect(autoplayText(chan())).toBe('Keeps the music going when the queue runs out')
  })
  it('promises nothing while it is off, whatever is looping', () => {
    for (const loop of ['off', 'song', 'queue'] as const) {
      expect(autoplayText(chan({ autoplay: false, autoplaySeed: 'Ebi', loop }))).toBe('Keeps the music going when the queue runs out')
    }
  })
  it('waits while a loop is on', () => {
    for (const loop of ['song', 'queue'] as const) {
      expect(autoplayText(chan({ autoplay: true, autoplaySeed: 'Ebi', loop }))).toBe('Waits while loop is on')
    }
  })
})
