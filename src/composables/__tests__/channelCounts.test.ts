import { describe, it, expect } from 'vitest'
import { mergeCounts, type ChannelRow } from '../channelCounts'

const row = (id: string, over: Partial<ChannelRow> = {}): ChannelRow => ({
  id, serverId: 's', category: null, lastMessageAt: null, lastMessage: '',
  lastAttachments: null, lastAuthorId: null, lastAuthorName: null, ...over,
})
const counts = (unread: Record<string, number> = {}, mentions: Record<string, number> = {}) => ({ unread, mentions })
const NONE: ReadonlySet<string> = new Set()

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
    const touched = new Set(['a'])
    expect(mergeCounts(counts({ a: 1 }), [row('a', { unread: 0 })], touched).unread).toEqual({ a: 1 })
    expect(mergeCounts(counts(), [row('a', { unread: 4 })], touched).unread).not.toHaveProperty('a')
  })

  it('mentions follow the same rules', () => {
    const now = counts({}, { a: 9, gone: 1, mine: 2 })
    const got = mergeCounts(now, [
      row('a', { mentions: 2 }), row('b', { mentions: 1 }), row('mine'), row('read', { mentions: 5 }),
    ], new Set(['mine', 'read']))
    expect(got.mentions).toEqual({ a: 2, b: 1, mine: 2 })
    // What it was given is left alone.
    expect(now.mentions).toEqual({ a: 9, gone: 1, mine: 2 })
  })
})
