import { describe, it, expect } from 'vitest'
import { mergeCounts, type ChannelRow, type Change } from '../channelCounts'

const row = (id: string, over: Partial<ChannelRow> = {}): ChannelRow => ({
  id, serverId: 's', category: null, lastMessageAt: null, lastMessage: '',
  lastAttachments: null, lastAuthorId: null, lastAuthorName: null, ...over,
})
const counts = (unread: Record<string, number> = {}, mentions: Record<string, number> = {}) => ({ unread, mentions })
const changed = (...entries: [string, Change][]): ReadonlyMap<string, Change> => new Map(entries)
const NONE = changed()

describe('mergeCounts', () => {
  it("takes the server's numbers", () => {
    const got = mergeCounts(counts({ a: 9 }), [row('a', { unread: 2 }), row('b', { unread: 1 })], NONE)
    expect(got.unread).toEqual({ a: 2, b: 1 })
  })

  it('a channel the server calls read loses its count', () => {
    expect(mergeCounts(counts({ a: 3 }), [row('a')], NONE).unread).not.toHaveProperty('a')
  })

  it('a channel that is not in the list any more loses its count', () => {
    expect(mergeCounts(counts({ a: 3 }, { a: 1 }), [], NONE)).toEqual(counts())
  })

  it('one that changed while the list was on its way keeps what is here', () => {
    const touched = changed(['a', 'cleared'])
    expect(mergeCounts(counts({ a: 1 }), [row('a', { unread: 0 })], touched).unread).toEqual({ a: 1 })
    expect(mergeCounts(counts(), [row('a', { unread: 4 })], touched).unread).not.toHaveProperty('a')
  })

  it.each([
    ['counted here takes the higher number, not the sum', 'counted', 1, 7, 7],
    ['counted here keeps its own number when that is higher', 'counted', 3, 1, 3],
    ['cleared here ignores what the server says', 'cleared', 0, 7, 0],
    ['cleared and then counted keeps what is here', 'cleared', 1, 7, 1],
    ['gone keeps nothing', 'gone', 3, 7, 0],
  ] as const)('%s', (_, what, here, server, expected) => {
    const now = here ? counts({ a: here }, { a: here }) : counts()
    const got = mergeCounts(now, [row('a', { unread: server, mentions: server })], changed(['a', what]))
    const want: Record<string, number> = expected ? { a: expected } : {}
    expect(got).toEqual(counts(want, want))
  })

  it('each count takes its own higher number', () => {
    const got = mergeCounts(counts({ a: 1 }), [row('a', { unread: 7, mentions: 2 })], changed(['a', 'counted']))
    expect(got).toEqual(counts({ a: 7 }, { a: 2 }))
  })

  it('a removed server keeps nothing, unless a channel of it was counted afterwards', () => {
    const rows = [row('before', { unread: 2 }), row('unseen', { unread: 2 }), row('after', { unread: 2 })]
    const got = mergeCounts(counts({ before: 1, after: 1 }), rows,
      changed(['before', 'counted'], ['s', 'gone'], ['after', 'counted']))
    expect(got.unread).toEqual({ after: 1 })
  })

  it('mentions follow the same rules', () => {
    const now = counts({}, { a: 9, gone: 1, mine: 2 })
    const got = mergeCounts(now, [
      row('a', { mentions: 2 }), row('b', { mentions: 1 }), row('mine'), row('read', { mentions: 5 }),
    ], changed(['mine', 'cleared'], ['read', 'cleared']))
    expect(got.mentions).toEqual({ a: 2, b: 1, mine: 2 })
    // What it was given is left alone.
    expect(now.mentions).toEqual({ a: 9, gone: 1, mine: 2 })
  })
})
