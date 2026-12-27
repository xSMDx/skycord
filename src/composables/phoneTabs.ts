/**
 * What the phone's tab bar counts and how its tabs are named (PhoneTabBar),
 * and what the screens behind the tabs list and say.
 */
import { roomsByPerson } from './phoneRows'
import type { MobileTab } from './useMobileNav'
import type { AvatarCrop } from '@/types'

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

export interface VoiceRoomPerson { id: string; name: string; avatar: string; crop?: AvatarCrop | null }
export interface VoiceRoomRow {
  id: string; name: string; serverId: string; serverName: string
  people: VoiceRoomPerson[]
  /** You may not join it. It then shows nobody. */
  locked: boolean
}

/**
 * The rooms of the Voice tab: those with people first, most people first, then
 * the empty ones. Ties and the empty ones keep the order of `servers` and of
 * each server's channels. A server that is not loaded is left out.
 */
export const voiceRooms = <C extends { id: string; name: string; type: string }>(s: {
  servers: readonly { id: string; name: string }[]
  channelsByServer: Record<string, readonly C[]>
  peopleIn: (channelId: string) => VoiceRoomPerson[]
  locked: (channel: C) => boolean
}): VoiceRoomRow[] => {
  const rows = s.servers.flatMap(server => (s.channelsByServer[server.id] ?? [])
    .filter(c => c.type === 'voice')
    .map((c): VoiceRoomRow => {
      const locked = s.locked(c)
      return { id: c.id, name: c.name, serverId: server.id, serverName: server.name, people: locked ? [] : s.peopleIn(c.id), locked }
    }))
  // A stable sort: equal counts, and all the empty ones, stay as they were.
  return rows.sort((a, b) => b.people.length - a.people.length)
}

/**
 * So that rooms do not move under a finger: a room that was busy keeps its
 * place among the busy ones, one that filled up goes to the end of them, and
 * the rest stay as `rooms` has them. `before` is the busy rooms as last drawn.
 */
export const keepPlaces = (before: readonly string[], rooms: VoiceRoomRow[]): VoiceRoomRow[] => {
  const place = (r: VoiceRoomRow) => { const at = before.indexOf(r.id); return at < 0 ? before.length : at }
  const busy = rooms.filter(r => r.people.length).sort((a, b) => place(a) - place(b))
  return [...busy, ...rooms.filter(r => !r.people.length)]
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

export const friendsName = (requests: number): string =>
  requests ? `Friends, ${requests} ${requests === 1 ? 'request' : 'requests'}` : 'Friends'

export const roomSub = (serverName: string, count: number): string => `${serverName}, ${people(count)}`

/** The faces on a room's card: all of up to eight, else seven and how many more. */
export const roomFaces = <T>(all: readonly T[]): { shown: T[]; more: number } => {
  const shown = all.slice(0, all.length > 8 ? 7 : 8)
  return { shown, more: all.length - shown.length }
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0]
