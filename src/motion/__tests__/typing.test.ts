import { describe, it, expect } from 'vitest'
import { typeSchedule, shouldType, graphemes, revealSteps, TYPE_MAX_MS } from '../typing'

// M-01 (owner-approved): messages from others type themselves out at 100ms a
// character behind a thin cursor.
describe('typeSchedule', () => {
  it('gives one character every 100ms, cumulatively', () => {
    expect(typeSchedule('abc')).toEqual([100, 200, 300])
  })
  it('counts an emoji sequence as one character', () => {
    expect(typeSchedule('hi 👨‍👩‍👧')).toHaveLength(4)
  })
  it('finishes a long message within the cap (my pick), so it never holds the conversation back', () => {
    const s = typeSchedule('x'.repeat(300))
    expect(s.at(-1)).toBe(TYPE_MAX_MS)
    expect(TYPE_MAX_MS).toBe(6000)
    expect(typeSchedule('x'.repeat(60)).at(-1)).toBe(6000)
  })
})

describe('graphemes', () => {
  it('splits on user-perceived characters', () => {
    expect(graphemes('a👍🏽b')).toEqual(['a', '👍🏽', 'b'])
  })
})

describe('shouldType', () => {
  const now = 1_000_000
  const full = { timeScale: 1, snap: false }
  const base = { settledIds: new Set<number>([1]), myId: 'me', channelVisible: true, now, mode: full }
  const msg = (o: Partial<{ id: number; authorId: string; timestamp: number; kind: 'system' | 'channel' }> = {}) =>
    ({ id: 2, authorId: 'them', timestamp: now - 500, kind: 'channel' as const, ...o })

  it('types only arrivals from others', () => {
    expect(shouldType(msg(), base)).toBe(true)
    expect(shouldType(msg({ authorId: 'me' }), base)).toBe(false)
    expect(shouldType(msg({ id: 1 }), base)).toBe(false)
    expect(shouldType(msg(), { ...base, channelVisible: false })).toBe(false)
    expect(shouldType(msg({ kind: 'system' }), base)).toBe(false)
  })
  it('does not type history that only now reached the list (an older or newer page)', () => {
    expect(shouldType(msg({ timestamp: now - 60_000 }), base)).toBe(false)
  })
  it('does not type under Reduced or Off motion', () => {
    expect(shouldType(msg(), { ...base, mode: { timeScale: 0.5, snap: false } })).toBe(false)
    expect(shouldType(msg(), { ...base, mode: { timeScale: 1, snap: true } })).toBe(false)
  })
})

describe('revealSteps', () => {
  // The rendered message keeps its formatting while it types: its text nodes
  // fill in order, one character at a time.
  it('fills each text node in order, a character at a time', () => {
    expect(revealSteps(['ab', '', 'c'])).toEqual([[0, 'a'], [0, 'ab'], [2, 'c']])
  })
})
