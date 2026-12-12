import { describe, it, expect } from 'vitest'
import { canControlMusic, voteText, turnsText, nextLoop, playNextIndex } from '../musicControl'
import type { MusicChannelView, MusicEntryView } from '../useMusic'

const entry = (id: string, addedBy: string): MusicEntryView => ({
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
  it('does nothing for the loose entry already right after the run', () => {
    expect(playNextIndex(q('p', '-', '-'), 'e1')).toBeNull()
    expect(playNextIndex(q('-', '-'), 'e0')).toBeNull()
  })
  it('counts only the leading run, not pins further down', () => {
    expect(playNextIndex(q('p', '-', 'p', '-'), 'e3')).toBe(1)
  })
  it('is null for an entry that is not queued', () => {
    expect(playNextIndex(q('-'), 'zz')).toBeNull()
  })
})
