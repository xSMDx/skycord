import { describe, it, expect, vi } from 'vitest'
import { tabBadges, tabName, voiceRooms, friendsName, peopleCount, roomFaces, firstName, listShown, viewFollows, tabForView, joinLabel, serverBlocks, holdsCall, afterFailedOpen, serverToFollow, type VoiceRoomRow } from '../phoneTabs'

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

describe('the words on the new screens', () => {
  it('names the Friends button with the requests waiting', () => {
    expect(friendsName(0)).toBe('Friends')
    expect(friendsName(1)).toBe('Friends, 1 request')
    expect(friendsName(2)).toBe('Friends, 2 requests')
    expect(friendsName(120)).toBe('Friends, 120 requests')
  })

  it('says how many are in a room', () => {
    expect(peopleCount(1)).toBe('1 person')
    expect(peopleCount(3)).toBe('3 people')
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

describe('which list is drawn', () => {
  const views = ['friends', 'dm', 'server', 'group', 'discover', 'notices'] as const

  it('goes by the view on a computer, whatever the tab', () => {
    expect(views.map(v => listShown(false, 'voice', v))).toEqual(['home', 'home', 'server', 'home', 'none', 'home'])
  })

  it('goes by the tab alone on a phone', () => {
    for (const v of views) {
      expect([listShown(true, 'chats', v), listShown(true, 'servers', v), listShown(true, 'voice', v), listShown(true, 'you', v)])
        .toEqual(['home', 'server', 'none', 'none'])
    }
  })
})

describe('what the view becomes once a list is up', () => {
  it('leaves a server or Explore for Friends on Chats, and nothing else', () => {
    expect(viewFollows('chats', 'server', true)).toBe('friends')
    expect(viewFollows('chats', 'discover', true)).toBe('friends')
    for (const v of ['friends', 'dm', 'group', 'notices'] as const) expect(viewFollows('chats', v, true)).toBeNull()
  })

  it('goes to a server on Servers, unless one is already up', () => {
    for (const v of ['friends', 'dm', 'group', 'notices', 'discover'] as const) expect(viewFollows('servers', v, true)).toBe('server')
    expect(viewFollows('servers', 'server', true)).toBeNull()
  })

  it('goes to another server when the one that was up has gone', () => {
    expect(viewFollows('servers', 'server', false)).toBe('server')
  })

  it('is left alone under Voice and You', () => {
    for (const t of ['voice', 'you'] as const) expect(viewFollows(t, 'server', false)).toBeNull()
  })

  it('names the tab a view belongs under, for a window made narrow', () => {
    expect([tabForView('server'), tabForView('discover')]).toEqual(['servers', 'servers'])
    expect((['friends', 'dm', 'group', 'notices'] as const).map(tabForView)).toEqual(['chats', 'chats', 'chats', 'chats'])
  })
})

describe('what a Join or Return button is called', () => {
  it('says the verb, the room and the server', () => {
    expect(joinLabel({ live: false, joining: false }, 'General', 'Alpha')).toBe('Join General, Alpha')
    expect(joinLabel({ live: false, joining: true }, 'General', 'Alpha')).toBe('Joining General, Alpha')
    expect(joinLabel({ live: true, joining: false }, 'General', 'Alpha')).toBe('Return to General, Alpha')
  })

  it('says Return for the room you are in, whatever is waiting', () => {
    expect(joinLabel({ live: true, joining: true }, 'General', 'Alpha')).toBe('Return to General, Alpha')
  })
})

describe('what a server holds off in your call', () => {
  const none = { mute: false, deafen: false }
  it('is the microphone when muted, and both when deafened', () => {
    expect(serverBlocks(true, none)).toEqual({ mic: false, sound: false })
    expect(serverBlocks(true, { mute: true, deafen: false })).toEqual({ mic: true, sound: false })
    expect(serverBlocks(true, { mute: false, deafen: true })).toEqual({ mic: true, sound: true })
  })

  it('is nothing outside a call, where the switches hold what you chose', () => {
    expect(serverBlocks(false, { mute: true, deafen: true })).toEqual({ mic: false, sound: false })
  })
})

describe('what a phone does about a server that did not open', () => {
  it('empties it and pops what shows it while it is still on screen', () => {
    expect(afterFailedOpen({ failed: 'a', selected: 'a', view: 'server' })).toEqual({ clear: true, pop: true })
  })

  it('leaves a chat opened since where it is', () => {
    for (const view of ['dm', 'group', 'friends', 'notices', 'discover'] as const) {
      expect(afterFailedOpen({ failed: 'a', selected: 'a', view })).toEqual({ clear: true, pop: false })
    }
  })

  it('leaves another server opened since alone, its channel too', () => {
    expect(afterFailedOpen({ failed: 'a', selected: 'b', view: 'server' })).toEqual({ clear: false, pop: false })
  })
})

describe('which server a phone’s Servers tab goes to', () => {
  const a = { id: 'a' }, b = { id: 'b' }
  const none = () => false

  it('stays with the one selected, and tries it unless it failed or is on its way', () => {
    expect(serverToFollow([a, b], b, null, none)).toEqual({ server: b, open: true })
    expect(serverToFollow([a, b], b, 'b', none)).toEqual({ server: b, open: false })
    expect(serverToFollow([a, b], b, null, id => id === 'b')).toEqual({ server: b, open: false })
  })

  it('with none selected, takes the first that has not failed', () => {
    expect(serverToFollow([a, b], null, null, none)).toEqual({ server: a, open: true })
    expect(serverToFollow([a, b], null, 'a', none)).toEqual({ server: b, open: true })
  })

  it('takes the failed one when there is no other, and may try it', () => {
    expect(serverToFollow([a], null, 'a', none)).toEqual({ server: a, open: true })
    expect(serverToFollow([], null, 'a', none)).toBeNull()
  })
})

describe('whether there is a call for a server to hold', () => {
  it('is there while connected and through a rejoin', () => {
    expect(holdsCall({ activeConvId: 'c', connectStage: 'connected' })).toBe(true)
    expect(holdsCall({ activeConvId: 'c', connectStage: 'rtc-connecting' })).toBe(true)
  })

  it('is not there with no call, or one that has given up', () => {
    expect(holdsCall({ activeConvId: null, connectStage: null })).toBe(false)
    expect(holdsCall({ activeConvId: 'c', connectStage: 'failed' })).toBe(false)
  })
})
