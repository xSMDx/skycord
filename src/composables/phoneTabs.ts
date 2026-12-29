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
 * So that rooms do not move under a finger while the Voice tab is up: each
 * keeps its place, and one that is new, or goes from busy to quiet or back,
 * joins the end of its group. Feed it each change and draw what it returns.
 * While loading with nothing drawn it returns nothing and takes nothing in, so
 * the first draw is sorted whole however the servers arrived.
 */
export const roomHolder = () => {
  let drawn: { id: string; busy: boolean }[] = []
  return (rooms: VoiceRoomRow[], loading: boolean): VoiceRoomRow[] => {
    if (loading && !drawn.length) return []
    const held = (busy: boolean) => {
      const was = new Map(drawn.filter(d => d.busy === busy).map((d, at) => [d.id, at]))
      const place = (r: VoiceRoomRow) => was.get(r.id) ?? was.size
      return rooms.filter(r => !!r.people.length === busy).sort((a, b) => place(a) - place(b))
    }
    const rows = [...held(true), ...held(false)]
    drawn = rows.map(r => ({ id: r.id, busy: !!r.people.length }))
    return rows
  }
}

export const peopleCount = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`

export const friendsName = (requests: number): string =>
  requests ? `Friends, ${requests} ${requests === 1 ? 'request' : 'requests'}` : 'Friends'

/** The faces on a room's card: all of up to eight, else seven and how many more. */
export const roomFaces = <T>(all: readonly T[]): { shown: T[]; more: number } => {
  const shown = all.slice(0, all.length > 8 ? 7 : 8)
  return { shown, more: all.length - shown.length }
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0]

/** What ChatApp's main column can be showing. */
export type ViewName = 'friends' | 'dm' | 'server' | 'group' | 'discover' | 'notices'
/** The list beside the main column, or under it on a phone: chats and Friends, a server's channels, or neither. */
export type ListShown = 'home' | 'server' | 'none'

/**
 * A computer goes by the view. A phone goes by the tab alone, so that the list
 * is right from the first pixel of a swipe back, whatever is still on top.
 */
export const listShown = (phone: boolean, tab: MobileTab, view: ViewName): ListShown => {
  if (phone) return tab === 'chats' ? 'home' : tab === 'servers' ? 'server' : 'none'
  if (view === 'server') return 'server'
  return view === 'discover' ? 'none' : 'home'
}

/**
 * What the view has to become once the phone shows a tab's list, so that
 * whatever asks for it stays true; null when it can stay. `serverUp`: a server
 * is selected that still exists.
 */
export const viewFollows = (tab: MobileTab, view: ViewName, serverUp: boolean): 'friends' | 'server' | null => {
  if (tab === 'chats') return view === 'server' || view === 'discover' ? 'friends' : null
  if (tab === 'servers') return view !== 'server' || !serverUp ? 'server' : null
  return null
}

/** The tab a view belongs under. */
export const tabForView = (view: ViewName): MobileTab => (view === 'server' || view === 'discover' ? 'servers' : 'chats')

/** What a screen reader is told a room's button does: "Join General, Alpha". */
export const joinLabel = (state: { live: boolean; joining: boolean }, room: string, server: string): string =>
  `${state.live ? 'Return to' : state.joining ? 'Joining' : 'Join'} ${room}, ${server}`

/** A call that is up, or being rejoined after a drop: its server's hold is in force. */
export const holdsCall = (voice: { activeConvId: string | null; connectStage: string | null }): boolean =>
  !!voice.activeConvId && voice.connectStage !== 'failed'

/**
 * What the server you are in a call on holds off. A deafened person cannot talk
 * either. Outside a call the switches only hold what you chose.
 */
export const serverBlocks = (inCall: boolean, imposed: { mute: boolean; deafen: boolean }): { mic: boolean; sound: boolean } => ({
  mic: inCall && (imposed.mute || imposed.deafen),
  sound: inCall && imposed.deafen,
})

/**
 * A phone, after a server did not open. The open may be old news: `clear`, it
 * is still the server selected, so no channel is up; `pop`, it is also what is
 * on screen, and not a chat or anything else opened meanwhile.
 */
export const afterFailedOpen = (s: { failed: string; selected: string | null; view: ViewName }): { clear: boolean; pop: boolean } => {
  const clear = s.selected === s.failed
  return { clear, pop: clear && s.view === 'server' }
}

/**
 * The server a phone's Servers tab goes to, and whether to open it: the one
 * selected, unless it failed or is on its way; with none, the first that has not
 * failed, and the failed one only when there is no other.
 */
export const serverToFollow = <T extends { id: string }>(
  list: T[], selected: T | null, failed: string | null, onTheWay: (id: string) => boolean,
): { server: T; open: boolean } | null => {
  if (selected) return { server: selected, open: selected.id !== failed && !onTheWay(selected.id) }
  const server = list.find(s => s.id !== failed) ?? list[0]
  return server ? { server, open: !onTheWay(server.id) } : null
}
