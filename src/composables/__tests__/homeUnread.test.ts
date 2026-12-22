import { describe, it, expect } from 'vitest'
import { homeUnread, countLabel, BADGE_CAP, RAIL_UNREAD_MAX } from '../homeUnread'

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
