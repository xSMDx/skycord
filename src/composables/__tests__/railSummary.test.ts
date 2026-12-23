import { describe, it, expect } from 'vitest'
import { railSummary } from '../railSummary'

describe('railSummary: the line under a server\'s name on the rail card', () => {
  it('says how many are in voice and how many of them are streaming', () => {
    expect(railSummary([{ userIds: ['a', 'b', 'c'], sharing: ['a'] }, { userIds: ['d'], sharing: [] }])).toBe('4 in voice · 1 streaming')
  })

  it('leaves the streaming part out when nobody is', () => {
    expect(railSummary([{ userIds: ['a'], sharing: [] }])).toBe('1 in voice')
  })

  it('counts everyone in the call when everyone is streaming', () => {
    expect(railSummary([{ userIds: ['a', 'b'], sharing: ['a', 'b'] }])).toBe('2 in voice · 2 streaming')
  })

  it('adds up across channels', () => {
    expect(railSummary([
      { userIds: ['a', 'b'], sharing: ['a'] },
      { userIds: ['c'], sharing: ['c'] },
      { userIds: ['d', 'e', 'f'], sharing: [] },
    ])).toBe('6 in voice · 2 streaming')
  })

  it('is empty when nobody is in voice, so there is no line to draw', () => {
    expect(railSummary([])).toBe('')
    expect(railSummary([{ userIds: [], sharing: [] }])).toBe('')
  })

  it('never counts a sharer who is not in the channel (a stale voice state)', () => {
    expect(railSummary([{ userIds: ['a'], sharing: ['a', 'ghost'] }])).toBe('1 in voice · 1 streaming')
    expect(railSummary([{ userIds: ['a'], sharing: ['ghost'] }])).toBe('1 in voice')
  })

  it('counts a person once if a payload lists them twice', () => {
    expect(railSummary([{ userIds: ['a', 'a', 'b'], sharing: ['a', 'a'] }])).toBe('2 in voice · 1 streaming')
  })
})
