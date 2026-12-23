import { describe, it, expect, beforeEach, vi } from 'vitest'
// The same stub richText's own test uses: its colour library does not load here.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))
import {
  noticeText, noticePreview, threadsOf, mergeNotices, noticeThreads, receiveNotice, markNoticesRead,
  applyFetchedNotices, noticeAccount, resetNotices, noticeConvId, serverOfConv, type ServerNotice,
} from '../serverNotices'
import { formatTimeToken } from '@/utils/richText'

const n = (over: Partial<ServerNotice> = {}): ServerNotice => ({
  id: 'n1', serverId: 's1', serverName: 'Night Shift', serverIcon: null, serverIconCrop: null,
  kind: 'kick', byName: 'Ana', reason: null, createdAt: '2026-12-23T18:14:00.000Z', read: false, ...over,
})
const localTime = formatTimeToken(Date.parse('2026-12-23T18:14:00.000Z') / 1000, 'F')

beforeEach(resetNotices)

describe('what a server says', () => {
  it('kick: who, where, when in your own time, and that you can come back', () => {
    expect(noticeText(n())).toEqual({
      said: `We have to inform you that you were kicked from Night Shift by Ana on ${localTime}.`,
      next: 'You can come back with a new invite.',
    })
  })
  it('ban: that you cannot rejoin until it is lifted', () => {
    expect(noticeText(n({ kind: 'ban' }))).toEqual({
      said: `We have to inform you that you were banned from Night Shift by Ana on ${localTime}.`,
      next: "You can't rejoin unless the ban is lifted.",
    })
  })
  it('unban: that you can join again', () => {
    expect(noticeText(n({ kind: 'unban' }))).toEqual({
      said: `Your ban from Night Shift was lifted by Ana on ${localTime}.`,
      next: 'You can join again with an invite.',
    })
  })
  it('says "an admin" when no name came with it', () => {
    expect(noticeText(n({ byName: ' ' })).said).toContain('by an admin on')
  })
  it('has a one-line form for the list and the notification', () => {
    expect((['kick', 'ban', 'unban'] as const).map(kind => noticePreview({ kind })))
      .toEqual(['You were kicked', 'You were banned', 'Your ban was lifted'])
  })
})

describe('one conversation per server', () => {
  const list = [
    n({ id: 'c', kind: 'unban', createdAt: '2026-12-25T10:00:00Z', serverName: 'Night Shift 2' }),
    n({ id: 'a', kind: 'ban', createdAt: '2026-12-23T10:00:00Z', read: true }),
    n({ id: 'b', serverId: 's2', serverName: 'Other', createdAt: '2026-12-24T10:00:00Z' }),
  ]
  it('groups by server, newest conversation first, oldest message first inside', () => {
    const t = threadsOf(list)
    expect(t.map(x => x.serverId)).toEqual(['s1', 's2'])
    expect(t[0].notices.map(x => x.id)).toEqual(['a', 'c'])
  })
  it('takes its name, line and time from the newest message, and counts only unread', () => {
    expect(threadsOf(list)[0]).toMatchObject({
      name: 'Night Shift 2', preview: 'Your ban was lifted', unread: 1, ts: Date.parse('2026-12-25T10:00:00Z'),
    })
  })
  it('names the conversation apart from any DM or group id', () => {
    expect(noticeConvId('s1')).toBe('server:s1')
    expect(serverOfConv(noticeConvId('s1'))).toBe('s1')
  })
})

describe('the list held this session', () => {
  it('takes a message once, however often it is delivered', () => {
    expect(receiveNotice(n())).toBe(true)
    expect(receiveNotice(n())).toBe(false)
    expect(noticeThreads.value[0].unread).toBe(1)
  })
  it('keeps one that arrived while the fetch was in flight', () => {
    receiveNotice(n({ id: 'live' }))
    applyFetchedNotices([n({ id: 'old', read: true })], noticeAccount())
    expect(noticeThreads.value[0].notices.map(x => x.id).sort()).toEqual(['live', 'old'])
  })
  it('does not bring back as unread what was read here before the fetch answered', () => {
    expect(mergeNotices([n({ read: true })], [n({ read: false })])[0].read).toBe(true)
  })
  it('marks one server read, and says whether there was anything to mark', () => {
    receiveNotice(n()); receiveNotice(n({ id: 'n2', serverId: 's2' }))
    expect(markNoticesRead('s1')).toBe(true)
    expect(markNoticesRead('s1')).toBe(false)
    expect(noticeThreads.value.find(t => t.serverId === 's2')!.unread).toBe(1)
  })
  it('is empty for the next account on the device', () => {
    receiveNotice(n()); resetNotices()
    expect(noticeThreads.value).toEqual([])
  })
  it('drops an answer that comes in after its account signed out', () => {
    const asked = noticeAccount()
    resetNotices()
    expect(applyFetchedNotices([n()], asked)).toBe(false)
    expect(noticeThreads.value).toEqual([])
    expect(applyFetchedNotices([n()], noticeAccount())).toBe(true)
  })
})
