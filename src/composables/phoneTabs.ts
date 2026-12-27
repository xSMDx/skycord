/**
 * What the phone's tab bar counts and how its tabs are named (PhoneTabBar).
 */
import { roomsByPerson } from './phoneRows'
import type { MobileTab } from './useMobileNav'

export interface TabBadges { chats: number; servers: number; voice: number }

/**
 * chats: chats with something unread that are not muted or closed. The closed
 * ones are left out of the list by whoever passes it in.
 * servers: servers with something unread. `serverUnread` is the count on the
 * rail's icon, which leaves muted channels and muted servers out; useServers'
 * own `serverUnread` does not.
 * voice: people in voice rooms that have a name here, each once.
 */
export const tabBadges = (s: {
  chats: readonly { id: string; unread?: number }[]
  isMuted: (id: string) => boolean
  servers: readonly { id: string }[]
  serverUnread: (id: string) => number
  voice: Record<string, readonly { channelName: string | null; userIds: readonly string[] }[]>
}): TabBadges => ({
  chats: s.chats.filter(c => (c.unread ?? 0) > 0 && !s.isMuted(c.id)).length,
  servers: s.servers.filter(v => s.serverUnread(v.id) > 0).length,
  // Rooms without a name are left out there: not yours to see, or of a server
  // whose channels have not been loaded yet.
  voice: roomsByPerson(s.voice).size,
})

const NAMES: Record<MobileTab, string> = { chats: 'Chats', servers: 'Servers', voice: 'Voice', you: 'You' }

/** "Chats, 2 unread", "Voice, 1 person"; the plain word when there is nothing. */
export const tabName = (tab: MobileTab, count: number): string => {
  if (!count) return NAMES[tab]
  const what = tab !== 'voice' ? 'unread' : count === 1 ? 'person' : 'people'
  return `${NAMES[tab]}, ${count} ${what}`
}
