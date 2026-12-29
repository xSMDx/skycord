import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  roomsByPerson, phoneRow, nextOpen, tapWhileOpen, rowStand, movedOn, minuteClock,
  type RowContext, type PhoneChat,
} from '../phoneRows'
import { rowTime } from '../chatLine'
import type { DM, Group } from '@/types'

// The lines go through richText, which draws emoji as the chosen pack and reads the browser's storage.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))

const NOW = new Date(2026, 4, 20, 15, 0).getTime()
const ctx = (over: Partial<RowContext> = {}): RowContext => ({
  me: 'me', now: NOW, activeId: null,
  muted: () => false, pinned: () => false, inCall: () => false,
  typing: {}, roomOf: () => null,
  groupName: g => g.name ?? 'the members',
  presence: (_id, fallback) => fallback ?? 'offline',
  serverIcon: (name, icon) => icon ?? `initials:${name}`,
  ...over,
})
const dm = (over: Partial<DM> = {}): PhoneChat => ({
  kind: 'dm', id: 'ana',
  dm: { id: 'ana', name: 'Ana', avatar: '', status: 'online', lastMsg: 'see you', lastAuthorId: 'ana', lastActiveAt: NOW - 60_000, ...over },
})
const group = (over: Partial<Group> = {}): PhoneChat => ({
  kind: 'group', id: 'g',
  group: {
    id: 'g', name: 'Lake', avatar: null, owner: 'me', memberCount: 3, members: [],
    lastMessageAt: new Date(NOW - 120_000).toISOString(), lastMsg: 'bring the map', lastAuthorId: 'sam', lastAuthorName: 'Sam Reed', ...over,
  },
})
const server: PhoneChat = {
  kind: 'server', id: 'notice:s1',
  thread: { serverId: 's1', name: 'Hills', icon: null, crop: null, notices: [], unread: 2, ts: NOW - 180_000, preview: 'You were removed' },
}

describe('phoneRow: a chat as the phone’s row wants it', () => {
  it('a person: what was said, without their name, and when', () => {
    expect(phoneRow(dm({ unread: 4 }), ctx())).toEqual({
      id: 'ana', name: 'Ana', time: rowTime(NOW - 60_000, NOW), who: '', line: 'see you', unread: 4, mentions: 0,
      muted: false, pinned: false, typing: false, room: null, inCall: false, active: false, server: false,
      shape: 'person', src: '', crop: null, status: 'online',
    })
  })

  it('draws a person’s face, with the presence the app knows over the one the list came with', () => {
    const crop = { x: 1, y: 2, width: 3, height: 4 } as any
    const presence = vi.fn(() => 'idle')
    const row = phoneRow(dm({ avatar: '/a.png', avatarCrop: crop }), ctx({ presence }))
    expect([row.shape, row.src, row.status]).toEqual(['person', '/a.png', 'idle'])
    expect(presence).toHaveBeenCalledWith('ana', 'online')
    expect(row.crop).toBe(crop)
  })

  it('a group and a server have no presence dot', () => {
    expect([phoneRow(group({ avatar: '/g.png' }), ctx()).shape, phoneRow(group({ avatar: '/g.png' }), ctx()).src]).toEqual(['group', '/g.png'])
    expect(phoneRow(group(), ctx()).src).toBeNull()
    expect(phoneRow(group(), ctx()).status).toBeNull()
    expect(phoneRow(server, ctx()).status).toBeNull()
  })

  // Vue compares each prop by identity: a fresh object would redraw every row.
  it('gives the same values for the same chat', () => {
    const crop = { x: 1, y: 2, width: 3, height: 4 } as any
    for (const c of [dm({ avatarCrop: crop }), group(), server]) {
      const [one, two] = [phoneRow(c, ctx()), phoneRow(c, ctx())]
      for (const key of Object.keys(one) as (keyof typeof one)[]) expect(two[key]).toBe(one[key])
    }
  })

  it('says You for what you wrote', () => {
    expect(phoneRow(dm({ lastAuthorId: 'me' }), ctx()).who).toBe('You: ')
    expect(phoneRow(group({ lastAuthorId: 'me' }), ctx()).who).toBe('You: ')
  })

  it('a friend you never wrote with has no time and no line', () => {
    const row = phoneRow(dm({ lastMsg: '', lastAuthorId: null, lastActiveAt: undefined }), ctx())
    expect([row.time, row.who, row.line, row.unread]).toEqual(['', '', '', 0])
  })

  it('a group: who by first name, its name from the list’s rule, its mentions', () => {
    const row = phoneRow(group({ unread: 5, mentions: 2 }), ctx())
    expect([row.name, row.who, row.line, row.unread, row.mentions, row.time, row.server])
      .toEqual(['Lake', 'Sam: ', 'bring the map', 5, 2, rowTime(NOW - 120_000, NOW), false])
    expect(phoneRow(group({ name: null }), ctx()).name).toBe('the members')
  })

  it('a group’s system line was said by nobody', () => {
    const row = phoneRow(group({ lastMsg: 'Call ended', lastSystem: 'call' }), ctx())
    expect([row.who, row.line]).toEqual(['', 'Call ended'])
  })

  it('a group with nothing said says how many are in it', () => {
    const row = phoneRow(group({ lastMsg: '' }), ctx())
    expect([row.who, row.line]).toEqual(['', '3 Members'])
  })

  it('a server’s own message: its preview, nobody in front, and marked as a server', () => {
    expect(phoneRow(server, ctx({ muted: () => true, pinned: () => true, inCall: () => true }))).toEqual({
      id: 'notice:s1', name: 'Hills', time: rowTime(NOW - 180_000, NOW), who: '', line: 'You were removed', unread: 2,
      mentions: 0, muted: false, pinned: false, typing: false, room: null, inCall: false, active: false, server: true,
      shape: 'server', src: 'initials:Hills', crop: null, status: null,
    })
  })

  it('takes muted, pinned and the call from the chat’s own id and kind', () => {
    const inCall = vi.fn(() => true)
    for (const c of [dm(), group()]) {
      const row = phoneRow(c, ctx({ muted: id => id === c.id, pinned: id => id === c.id, inCall }))
      expect([row.muted, row.pinned, row.inCall]).toEqual([true, true, true])
      expect(inCall).toHaveBeenLastCalledWith(c.kind, c.id)
    }
  })

  it('marks the chat that is open', () => {
    for (const c of [dm(), group(), server]) {
      expect(phoneRow(c, ctx({ activeId: c.id })).active).toBe(true)
      expect(phoneRow(c, ctx({ activeId: 'else' })).active).toBe(false)
    }
  })

  it('shows typing and a voice room for a person only', () => {
    const busy = ctx({ typing: { ana: { username: 'ana' }, g: { username: 'x' } }, roomOf: () => 'Lounge' })
    expect([phoneRow(dm(), busy).typing, phoneRow(dm(), busy).room]).toEqual([true, 'Lounge'])
    expect([phoneRow(group(), busy).typing, phoneRow(group(), busy).room]).toEqual([false, null])
    expect(phoneRow(dm(), ctx({ typing: { bo: { username: 'bo' } } })).typing).toBe(false)
  })
})

describe('roomsByPerson: which voice room each person is in', () => {
  it('names the room for everyone in it, across servers', () => {
    const rooms = roomsByPerson({
      s1: [{ channelName: 'General', userIds: ['a', 'b'] }],
      s2: [{ channelName: 'Lounge', userIds: ['c'] }],
    })
    expect([...rooms]).toEqual([['a', 'General'], ['b', 'General'], ['c', 'Lounge']])
  })

  it('leaves out a room with no name: you cannot see it, or its server is not loaded', () => {
    expect([...roomsByPerson({ s1: [{ channelName: null, userIds: ['a'] }] })]).toEqual([])
  })
})

describe('the one open row', () => {
  it('opens one at a time, and only the open one can close itself', () => {
    expect(nextOpen(null, 'a', true)).toBe('a')
    expect(nextOpen('a', 'b', true)).toBe('b')
    expect(nextOpen('a', 'a', false)).toBeNull()
    expect(nextOpen('a', 'b', false)).toBe('a')
  })

  it('a tap on it is its own; elsewhere in the list only closes it; outside closes it too', () => {
    expect(tapWhileOpen('row')).toEqual({ close: false, swallow: false })
    expect(tapWhileOpen('list')).toEqual({ close: true, swallow: true })
    expect(tapWhileOpen('outside')).toEqual({ close: true, swallow: false })
  })

  /** A chat as the list holds it beside its row. */
  const chat = (id: string, over: { muted?: boolean; unread?: number; at?: number } = {}) => ({
    c: { kind: 'dm', id, dm: { lastActiveAt: over.at ?? 100 } } as PhoneChat,
    row: { muted: over.muted ?? false, unread: over.unread ?? 2 },
  })
  const chats = [chat('a', { unread: 0 }), chat('b')]
  const stand = (openId: string | null, list: typeof chats) => rowStand(openId, () => list)
  const after = (openId: string | null, next: typeof chats) => movedOn(stand('b', chats), stand(openId, next))

  it('stays while nothing happens to its chat', () => {
    expect(after('b', [chat('a', { unread: 0 }), chat('b')])).toBe(false)
    expect(after('b', [chat('a', { unread: 7, muted: true, at: 900 }), chat('b')])).toBe(false)
  })

  it('stays when another chat moves above it, or goes', () => {
    expect(after('b', [chat('b'), chat('a', { unread: 0 })])).toBe(false)
    expect(after('b', [chat('new'), ...chats])).toBe(false)
    expect(after('b', [chat('b')])).toBe(false)
  })

  it('closes when its chat is muted, read or written to, or is gone', () => {
    expect(after('b', [chats[0], chat('b', { muted: true })])).toBe(true)
    expect(after('b', [chats[0], chat('b', { unread: 0 })])).toBe(true)
    // Written to with the count unchanged: your own message from another device.
    expect(after('b', [chats[0], chat('b', { at: 101 })])).toBe(true)
    expect(after('b', [chats[0]])).toBe(true)
  })

  it('knows when each kind of chat was written to', () => {
    const of = (c: PhoneChat) => rowStand(c.id, () => [{ c, row: { muted: false, unread: 0 } }]).stand
    expect(of(dm({ lastActiveAt: 1 }))).not.toBe(of(dm({ lastActiveAt: 2 })))
    expect(of(group({ lastMessageAt: '2026-01-01' }))).not.toBe(of(group({ lastMessageAt: '2026-01-02' })))
    expect(of(server)).not.toBe(of({ ...server, thread: { ...(server as any).thread, ts: 5 } } as PhoneChat))
  })

  it('reads nothing of the list while no row is open', () => {
    const list = vi.fn(() => chats)
    expect(rowStand(null, list)).toEqual({ id: null, stand: null })
    expect(list).not.toHaveBeenCalled()
  })

  it('a row that asks to open for a chat already gone does not', () => {
    expect(movedOn(stand(null, chats), stand('gone', chats))).toBe(true)
  })

  it('opening another row is not its chat changing', () => {
    expect(movedOn(stand(null, chats), stand('b', chats))).toBe(false)
    expect(movedOn(stand('b', chats), stand('a', chats))).toBe(false)
    expect(movedOn(stand('b', chats), stand(null, chats))).toBe(false)
  })
})

describe('minuteClock: the time the rows are written against', () => {
  afterEach(() => vi.useRealTimers())

  it('ticks at once, then once a minute, and stops', () => {
    vi.useFakeTimers()
    const tick = vi.fn()
    const run = minuteClock(tick)
    expect(tick).not.toHaveBeenCalled()
    run(true)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(59_999)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_001)
    expect(tick).toHaveBeenCalledTimes(3)
    run(false)
    vi.advanceTimersByTime(300_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('started again, it ticks at once and keeps one timer', () => {
    vi.useFakeTimers()
    const tick = vi.fn()
    const run = minuteClock(tick)
    run(true)
    run(true)
    expect(tick).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(1)
  })
})
