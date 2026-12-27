import { describe, it, expect } from 'vitest'
import { homeUnread, countLabel, settleCount, createChatReads, BADGE_CAP, RAIL_UNREAD_MAX } from '../homeUnread'

const row = (id: string, unread: number | undefined, ts = 0, kind: 'dm' | 'group' = 'dm') => ({ kind, id, ts, unread })
const nobody = () => false

describe('homeUnread: which conversations sit under the logo on the rail', () => {
  it('lists the DMs and group chats that have something unread, and nothing else', () => {
    const { shown, more, total } = homeUnread(
      [row('a', 2, 5), row('b', undefined, 9), row('c', 0, 8), row('g', 1, 7, 'group')],
      nobody,
    )
    expect(shown.map(r => r.id)).toEqual(['g', 'a'])
    expect(more).toBe(0)
    expect(total).toBe(2)
  })

  it('puts the most recently active first, whatever order the list came in', () => {
    const { shown } = homeUnread([row('old', 1, 1), row('new', 1, 30), row('mid', 1, 10)], nobody)
    expect(shown.map(r => r.id)).toEqual(['new', 'mid', 'old'])
  })

  it('leaves out a muted conversation, as the tray count does', () => {
    const { shown, total } = homeUnread([row('quiet', 4, 9), row('loud', 1, 1)], id => id === 'quiet')
    expect(shown.map(r => r.id)).toEqual(['loud'])
    expect(total).toBe(1)
  })

  it('is empty when nothing is unread, so the rail draws nothing under the logo', () => {
    expect(homeUnread([], nobody)).toEqual({ shown: [], more: 0, total: 0 })
    expect(homeUnread([row('a', 0), row('b', undefined)], nobody)).toEqual({ shown: [], more: 0, total: 0 })
  })

  it('shows at most RAIL_UNREAD_MAX and counts the rest, so a flood cannot push the servers off the rail', () => {
    const many = Array.from({ length: RAIL_UNREAD_MAX + 3 }, (_, i) => row(`c${i}`, 1, 100 - i))
    const { shown, more, total } = homeUnread(many, nobody)
    expect(shown).toHaveLength(RAIL_UNREAD_MAX)
    expect(shown[0].id).toBe('c0')
    expect(more).toBe(3)
    expect(total).toBe(RAIL_UNREAD_MAX + 3)
  })

  it('counts a conversation once however high its own count is', () => {
    expect(homeUnread([row('a', 500)], nobody).total).toBe(1)
  })
})

describe('countLabel: what a rail badge says', () => {
  it('is the number up to the cap', () => {
    expect(countLabel(1)).toBe('1')
    expect(countLabel(BADGE_CAP)).toBe(String(BADGE_CAP))
  })
  it('is "99+" past it', () => {
    expect(BADGE_CAP).toBe(99)
    expect(countLabel(100)).toBe('99+')
    expect(countLabel(4000)).toBe('99+')
  })
})

describe('settleCount: a list’s count against what happened here while it was on its way', () => {
  it('takes the server’s, higher or lower, when nothing happened here', () => {
    expect(settleCount(0, 0, 4)).toBe(4)
    expect(settleCount(3, 3, 5)).toBe(5)
    expect(settleCount(3, 3, 0)).toBe(0)
  })

  it('takes the higher when messages came in: the answer may or may not hold them', () => {
    expect(settleCount(0, 1, 6)).toBe(6)
    expect(settleCount(2, 4, 3)).toBe(4)
  })

  it('keeps what is here after a reading the server may not have heard of', () => {
    expect(settleCount(3, 0, 3)).toBe(0)
    expect(settleCount(3, 1, 5)).toBe(1)
  })
})

describe('createChatReads: the answer for a list, weighed per chat', () => {
  it('weighs against the count the row had when the list was asked for', () => {
    const rows = [{ id: 'a', unread: 2 }, { id: 'b' }]
    const answer = createChatReads().asked(rows)
    // The row changes afterwards; what was noted does not.
    rows[0]!.unread = 3
    expect(answer('a', 3, 1)).toBe(3)
    expect(answer('a', 2, 1)).toBe(1)
    expect(answer('b', 0, 4)).toBe(4)
    expect(answer('new', 1, 4)).toBe(4)
  })

  it('keeps what is here for a chat read since, even one that showed no count', () => {
    // After an outage the row says 0 while the server counts what was missed.
    const reads = createChatReads()
    const answer = reads.asked([{ id: 'a' }])
    reads.read('a')
    expect(answer('a', 0, 5)).toBe(0)
    expect(answer('a', 1, 5)).toBe(1)
    expect(answer('other', 0, 5)).toBe(5)
  })

  it('a reading from before the asking says nothing', () => {
    const reads = createChatReads()
    reads.read('a')
    expect(reads.asked([{ id: 'a' }])('a', 0, 5)).toBe(5)
  })

  it('says which chats have been read since the asking', () => {
    const reads = createChatReads()
    reads.read('before')
    const answer = reads.asked([])
    reads.read('a')
    expect([answer.readSince('a'), answer.readSince('before'), answer.readSince('other')]).toEqual([true, false, false])
  })
})
