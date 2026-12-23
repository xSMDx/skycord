import { describe, it, expect } from 'vitest'
import {
  DEFAULT_MUSIC_SETTINGS,
  votesNeeded,
  orderUpNext,
  canControl,
  decideSkip,
  nextLoop,
  type LoopMode,
} from '../sockets/musicRules'

const e = (id: string, by: string, at: number, pinned = false) => ({
  entryId: id,
  addedBy: by,
  addedAt: at,
  pinned,
})

describe('musicRules', () => {
  it('has the agreed default settings', () => {
    expect(DEFAULT_MUSIC_SETTINGS).toEqual({
      autoplay: true,
      takeTurns: true,
      perPerson: 10,
      control: 'listeners',
      voteSkip: true,
    })
  })
  it('needs no vote below three listeners, then half rounded up', () => {
    expect([1, 2, 3, 4, 5, 6].map(votesNeeded)).toEqual([0, 0, 2, 2, 3, 3])
  })
  it('takes turns: whoever played longest ago first, newcomers before anyone who played', () => {
    const q = [e('a1', 'sam', 1), e('a2', 'sam', 2), e('b1', 'nima', 3), e('c1', 'bea', 4)]
    expect(orderUpNext(q, new Map([['sam', 100]])).map((x) => x.entryId)).toEqual(['b1', 'c1', 'a1', 'a2'])
  })
  it('keeps pinned entries in their slots', () => {
    const q = [e('p', 'sam', 9, true), e('a1', 'sam', 1), e('b1', 'nima', 2)]
    expect(orderUpNext(q, new Map()).map((x) => x.entryId)).toEqual(['p', 'a1', 'b1'])
  })
  it('breaks ties between people who never played by who added first', () => {
    const q = [e('b1', 'nima', 5), e('a1', 'sam', 1), e('b2', 'nima', 6)]
    expect(orderUpNext(q, new Map()).map((x) => x.entryId)).toEqual(['a1', 'b1', 'b2'])
  })
  it('does not mutate its input', () => {
    const q = [e('b1', 'nima', 5), e('a1', 'sam', 1)]
    const copy = [...q]
    const out = orderUpNext(q, new Map())
    expect(q).toEqual(copy)
    expect(out).not.toBe(q)
  })
  it('control: listeners mode needs listening, call mode does not, Manage music always', () => {
    expect(canControl({ control: 'listeners', listening: false, manageMusic: false })).toBe(false)
    expect(canControl({ control: 'listeners', listening: true, manageMusic: false })).toBe(true)
    expect(canControl({ control: 'call', listening: false, manageMusic: false })).toBe(true)
    expect(canControl({ control: 'listeners', listening: false, manageMusic: true })).toBe(true)
  })
  it('skip: instant with bypass, with vote-skip off, or under three listeners', () => {
    expect(decideSkip({ listeners: 4, voteSkip: true, bypass: false })).toBe('vote')
    expect(decideSkip({ listeners: 4, voteSkip: true, bypass: true })).toBe('now')
    expect(decideSkip({ listeners: 4, voteSkip: false, bypass: false })).toBe('now')
    expect(decideSkip({ listeners: 2, voteSkip: true, bypass: false })).toBe('now')
  })
  it('cycles loop modes', () => {
    expect(['off', 'song', 'queue'].map((m) => nextLoop(m as LoopMode))).toEqual(['song', 'queue', 'off'])
  })
})
