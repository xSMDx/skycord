import { describe, it, expect } from 'vitest'
import { mergeGroups, type MergeRow } from '../groupMerge'

const row = (id: string, over: Partial<MergeRow> = {}): MergeRow => ({ id, lastMessageAt: 't0', ...over })
/** The count rule is settleCount's; here the server's number stands. */
const servers = (_id: string, _now: number, server: number) => server
const ids = (rows: MergeRow[]) => rows.map(r => r.id)

describe('mergeGroups: the group list loaded again over the rows that are there', () => {
  it('takes the answer’s rows, in the answer’s order', () => {
    const there = [row('a'), row('b')]
    expect(ids(mergeGroups(there, there, [row('b'), row('a'), row('c')], servers))).toEqual(['b', 'a', 'c'])
  })

  it('drops a group that is not in the answer: it was left', () => {
    const there = [row('a'), row('b')]
    expect(ids(mergeGroups(there, there, [row('a')], servers))).toEqual(['a'])
  })

  it('keeps a group made while the list was on its way, on top', () => {
    const made = row('new', { unread: 1, lastMsg: 'hi' })
    const next = mergeGroups([row('a')], [made, row('a')], [row('a')], servers)
    expect(ids(next)).toEqual(['new', 'a'])
    expect(next[0]).toBe(made)
  })

  it('does not double one made meanwhile that the answer already has', () => {
    expect(ids(mergeGroups([], [row('new')], [row('new')], servers))).toEqual(['new'])
  })

  it('does not bring back a group left while the list was on its way', () => {
    expect(ids(mergeGroups([row('a'), row('b')], [row('a')], [row('a'), row('b')], servers))).toEqual(['a'])
  })

  it('gives each row the count the rule makes of what it showed and what the server says', () => {
    const asked: [string, number, number][] = []
    const next = mergeGroups(
      [row('a'), row('b')], [row('a', { unread: 2 }), row('b', { unread: 1 })],
      [row('a', { unread: 5 }), row('b')],
      (id, now, server) => { asked.push([id, now, server]); return id === 'a' ? 7 : 0 })
    expect(asked).toEqual([['a', 2, 5], ['b', 1, 0]])
    expect(next[0]!.unread).toBe(7)
    expect(next[1]!.unread).toBeUndefined()
  })

  it('keeps a line that landed while the list was on its way', () => {
    const [a] = mergeGroups(
      [row('a')], [row('a', { lastMsg: 'live', lastMessageAt: 't2' })],
      [row('a', { lastMsg: 'older', lastMessageAt: 't1' })], servers)
    expect([a!.lastMsg, a!.lastMessageAt]).toEqual(['live', 't2'])
  })

  it('takes the answer’s line for a row nothing was said in since', () => {
    const there = [row('a', { lastMsg: 'before' })]
    const [a] = mergeGroups(there, there, [row('a', { lastMsg: 'missed', lastMessageAt: 't1' })], servers)
    expect([a!.lastMsg, a!.lastMessageAt]).toEqual(['missed', 't1'])
  })

  it('takes the answer’s line for a row made meanwhile that has none', () => {
    const [a] = mergeGroups([], [row('a')], [row('a', { lastMsg: 'first' })], servers)
    expect(a!.lastMsg).toBe('first')
  })
})
