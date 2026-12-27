import { describe, it, expect, vi } from 'vitest'
import { tabBadges, tabName } from '../phoneTabs'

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
