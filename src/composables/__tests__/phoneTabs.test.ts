import { describe, it, expect, vi } from 'vitest'
import { tabBadges, tabName, voiceRooms, keepPlaces, friendsName, roomSub, roomFaces, firstName, type VoiceRoomRow } from '../phoneTabs'

// phoneTabs → phoneRows → richText → useAppearance, which needs a browser.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))

type In = Parameters<typeof tabBadges>[0]
const state = (over: Partial<In> = {}): In => ({
  chats: [], isMuted: () => false, servers: [], serverUnread: () => 0, voice: {}, ...over,
})
const room = (userIds: string[], channelName: string | null = 'Lounge') => ({ channelName, userIds })

describe('the badges on the tabs', () => {
  it('nothing anywhere is zeros', () => {
    expect(tabBadges(state())).toEqual({ chats: 0, servers: 0, voice: 0 })
  })

  it('counts chats with something unread, not messages', () => {
    const chats = [{ id: 'a', unread: 5 }, { id: 'b', unread: 1 }, { id: 'c', unread: 0 }, { id: 'd' }]
    expect(tabBadges(state({ chats })).chats).toBe(2)
  })

  it('leaves a muted chat out', () => {
    const chats = [{ id: 'a', unread: 5 }, { id: 'b', unread: 1 }]
    expect(tabBadges(state({ chats, isMuted: id => id === 'a' })).chats).toBe(1)
  })

  it('counts servers with something unread, as the count it is given says', () => {
    // The count is the rail's, with muted channels and servers already left out:
    // a server whose only unread channel is muted comes through as 0.
    const rail: Record<string, number> = { s1: 7, s2: 0 }
    const servers = [{ id: 's1' }, { id: 's2' }, { id: 's3' }]
    expect(tabBadges(state({ servers, serverUnread: id => rail[id] ?? 0 })).servers).toBe(1)
  })

  it('counts a person in two of your rooms once', () => {
    const voice = { s1: [room(['ann', 'bo'])], s2: [room(['ann', 'cy'], 'Games')] }
    expect(tabBadges(state({ voice })).voice).toBe(3)
  })

  it('leaves out rooms that are not yours to see (no name)', () => {
    const voice = { s1: [room(['ann']), room(['bo', 'cy'], null)] }
    expect(tabBadges(state({ voice })).voice).toBe(1)
  })
})

describe('the name a tab is read by', () => {
  it('is the plain word when there is nothing', () => {
    expect(tabName('chats', 0)).toBe('Chats')
    expect(tabName('servers', 0)).toBe('Servers')
    expect(tabName('voice', 0)).toBe('Voice')
    expect(tabName('you', 0)).toBe('You')
  })

  it('says the count in words', () => {
    expect(tabName('chats', 2)).toBe('Chats, 2 unread')
    expect(tabName('servers', 1)).toBe('Servers, 1 unread')
    expect(tabName('voice', 6)).toBe('Voice, 6 people')
    expect(tabName('voice', 1)).toBe('Voice, 1 person')
  })

  it('says the whole number, past what the badge shows', () => {
    expect(tabName('chats', 120)).toBe('Chats, 120 unread')
  })
})

const person = (id: string) => ({ id, name: id, avatar: `${id}.png` })
type Ch = { id: string; name: string; type: string; locked?: boolean }
const voice = (id: string, over: Partial<Ch> = {}): Ch => ({ id, name: `room ${id}`, type: 'voice', ...over })
const rooms = (channels: Record<string, Ch[]>, who: Record<string, string[]>, order = Object.keys(channels)) => voiceRooms({
  servers: order.map(id => ({ id, name: `server ${id}` })),
  channelsByServer: channels,
  peopleIn: id => (who[id] ?? []).map(person),
  locked: c => !!c.locked,
})
const ids = (list: VoiceRoomRow[]) => list.map(r => r.id)

describe('the rooms of the Voice tab', () => {
  it('carries the room, its server and who is in it', () => {
    expect(rooms({ s1: [voice('a')] }, { a: ['ann'] })).toEqual([
      { id: 'a', name: 'room a', serverId: 's1', serverName: 'server s1', people: [person('ann')], locked: false },
    ])
  })

  it('leaves text channels out', () => {
    expect(ids(rooms({ s1: [{ id: 't', name: 'general', type: 'text' }, voice('a')] }, {}))).toEqual(['a'])
  })

  it('puts rooms with people first, most people first', () => {
    const got = rooms({ s1: [voice('a'), voice('b')], s2: [voice('c'), voice('d')] }, { b: ['1'], d: ['2', '3'] })
    expect(ids(got)).toEqual(['d', 'b', 'a', 'c'])
  })

  it('keeps equal ones in server order, then channel order, and the empty ones the same way', () => {
    const channels = { s1: [voice('a'), voice('b')], s2: [voice('c'), voice('d')] }
    expect(ids(rooms(channels, { a: ['1'], c: ['2'] }, ['s2', 's1']))).toEqual(['c', 'a', 'd', 'b'])
    expect(ids(rooms(channels, {}, ['s2', 's1']))).toEqual(['c', 'd', 'a', 'b'])
  })

  it('leaves out a server that is not loaded', () => {
    expect(ids(rooms({ s1: [voice('a')] }, {}, ['s0', 's1']))).toEqual(['a'])
  })

  it('shows nobody in a locked room, and puts it with the empty ones', () => {
    const got = rooms({ s1: [voice('a', { locked: true }), voice('b')] }, { a: ['1', '2'], b: ['3'] })
    expect(ids(got)).toEqual(['b', 'a'])
    expect(got[1]).toMatchObject({ locked: true, people: [] })
  })
})

describe('rooms hold their place under a finger', () => {
  const row = (id: string, n: number): VoiceRoomRow => ({
    id, name: id, serverId: 's', serverName: 'S', locked: false, people: Array.from({ length: n }, (_, i) => person(id + i)),
  })

  it('is the order given when nothing was drawn before', () => {
    expect(ids(keepPlaces([], [row('a', 2), row('b', 1), row('c', 0)]))).toEqual(['a', 'b', 'c'])
  })

  it('keeps a room in its place when the numbers change', () => {
    expect(ids(keepPlaces(['a', 'b'], [row('b', 5), row('a', 1)]))).toEqual(['a', 'b'])
  })

  it('puts a room that filled up at the end of the busy ones', () => {
    expect(ids(keepPlaces(['a', 'b'], [row('n', 9), row('a', 1), row('b', 1), row('q', 0)]))).toEqual(['a', 'b', 'n', 'q'])
  })

  it('sends a room that emptied to the quiet ones, in their own order', () => {
    expect(ids(keepPlaces(['a', 'b'], [row('b', 1), row('p', 0), row('a', 0), row('q', 0)]))).toEqual(['b', 'p', 'a', 'q'])
  })

  it('forgets a room that is gone', () => {
    expect(ids(keepPlaces(['gone', 'a'], [row('a', 1)]))).toEqual(['a'])
  })
})

describe('the words on the new screens', () => {
  it('names the Friends button with the requests waiting', () => {
    expect(friendsName(0)).toBe('Friends')
    expect(friendsName(1)).toBe('Friends, 1 request')
    expect(friendsName(2)).toBe('Friends, 2 requests')
    expect(friendsName(120)).toBe('Friends, 120 requests')
  })

  it('says whose room it is and how many are in it', () => {
    expect(roomSub('Owls', 1)).toBe('Owls, 1 person')
    expect(roomSub('Owls', 3)).toBe('Owls, 3 people')
  })

  it('shows eight faces, and past that seven and the rest as a number', () => {
    const many = (n: number) => roomFaces(Array.from({ length: n }, (_, i) => person(String(i))))
    expect([many(8).shown.length, many(8).more]).toEqual([8, 0])
    expect([many(9).shown.length, many(9).more]).toEqual([7, 2])
    expect([many(12).shown.length, many(12).more]).toEqual([7, 5])
  })

  it('puts the first name under a face', () => {
    expect(firstName('Robin Vale')).toBe('Robin')
    expect(firstName('  Mika  ')).toBe('Mika')
    expect(firstName('otto')).toBe('otto')
  })
})
