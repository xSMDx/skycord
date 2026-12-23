/**
 * Messages a server sends you itself: you were kicked, you were banned, your
 * ban was lifted. They show as one read-only conversation per server in the
 * Direct Messages list.
 *
 * They are not Messages. Every Message has a User as its author, and a server
 * is not one, so these come from their own endpoint and live in their own list
 * (docs/superpowers/specs/2026-11-22-kick-and-ban-design.md, the amendment).
 *
 * The words and the grouping are pure, so they are tested without a socket.
 */
import { computed, ref } from 'vue'
import { formatTimeToken } from '@/utils/richText'

export type ServerNoticeKind = 'kick' | 'ban' | 'unban'

export interface ServerNotice {
  id:             string
  serverId:       string
  /** The server's name when it happened. */
  serverName:     string
  /** Its icon now, or null when it has none or no longer exists. */
  serverIcon:     string | null
  serverIconCrop: { zoom: number; x: number; y: number } | null
  kind:           ServerNoticeKind
  /** The admin's display name when they did it. */
  byName:         string
  reason:         string | null
  createdAt:      string
  read:           boolean
}

export interface NoticeThread {
  serverId: string
  name:     string
  icon:     string | null
  crop:     ServerNotice['serverIconCrop']
  /** Oldest first, as a conversation reads. Never empty. */
  notices:  ServerNotice[]
  unread:   number
  /** When the newest one arrived, for the list's order. */
  ts:       number
  preview:  string
}

/** The id a server's conversation goes by where DMs and groups use theirs (closing, muting). */
export const noticeConvId = (serverId: string): string => `server:${serverId}`
export const serverOfConv = (convId: string): string => convId.replace(/^server:/, '')

const at = (iso: string): string => formatTimeToken(Math.floor(new Date(iso).getTime() / 1000), 'F')

/** What the message says, in the reader's own time zone, and what it means for them. */
export const noticeText = (n: ServerNotice): { said: string; next: string } => {
  const by = n.byName.trim() || 'an admin'
  const when = at(n.createdAt)
  switch (n.kind) {
    case 'kick':
      return {
        said: `We have to inform you that you were kicked from ${n.serverName} by ${by} on ${when}.`,
        next: 'You can come back with a new invite.',
      }
    case 'ban':
      return {
        said: `We have to inform you that you were banned from ${n.serverName} by ${by} on ${when}.`,
        next: "You can't rejoin unless the ban is lifted.",
      }
    case 'unban':
      return {
        said: `Your ban from ${n.serverName} was lifted by ${by} on ${when}.`,
        next: 'You can join again with an invite.',
      }
  }
}

/** The one-line form: the list's second line and a notification's body. */
export const noticePreview = (n: Pick<ServerNotice, 'kind'>): string =>
  n.kind === 'kick' ? 'You were kicked' : n.kind === 'ban' ? 'You were banned' : 'Your ban was lifted'

const time = (n: ServerNotice): number => new Date(n.createdAt).getTime() || 0

/** One conversation per server, the one with the newest message first. */
export const threadsOf = (list: readonly ServerNotice[]): NoticeThread[] => {
  const by = new Map<string, ServerNotice[]>()
  for (const n of list) by.set(n.serverId, [...(by.get(n.serverId) ?? []), n])
  return [...by.values()].map(group => {
    const notices = [...group].sort((a, b) => time(a) - time(b))
    const last = notices[notices.length - 1]
    return {
      serverId: last.serverId,
      name:     last.serverName,
      icon:     last.serverIcon,
      crop:     last.serverIconCrop,
      notices,
      unread:   notices.filter(n => !n.read).length,
      ts:       time(last),
      preview:  noticePreview(last),
    }
  }).sort((a, b) => b.ts - a.ts)
}

/**
 * A fetched list laid over the one held: a message that arrived while the
 * request was in flight is kept, and one already read here is not made unread
 * again by an answer that was written before the read was.
 */
export const mergeNotices = (held: readonly ServerNotice[], fetched: readonly ServerNotice[]): ServerNotice[] => {
  const readHere = new Set(held.filter(n => n.read).map(n => n.id))
  const got = new Set(fetched.map(n => n.id))
  return [
    ...fetched.map(n => (readHere.has(n.id) ? { ...n, read: true } : n)),
    ...held.filter(n => !got.has(n.id)),
  ]
}

// ── The list this session holds ─────────────────────────────────────────────
const notices = ref<ServerNotice[]>([])

export const noticeThreads = computed(() => threadsOf(notices.value))

/**
 * Whose list this is, as a number that changes on sign-out. Taken before asking
 * the server and handed back with the answer: one that comes in after somebody
 * else signed in on this device is not theirs to see, and is dropped.
 */
let account = 0
export const noticeAccount = (): number => account

/** False when the answer was for an account that has signed out since. */
export const applyFetchedNotices = (fetched: ServerNotice[], askedFor: number): boolean => {
  if (askedFor !== account) return false
  notices.value = mergeNotices(notices.value, fetched)
  return true
}

/** One arrived. False when it was already here (a replay), so it is not announced twice. */
export const receiveNotice = (n: ServerNotice): boolean => {
  if (notices.value.some(x => x.id === n.id)) return false
  notices.value = [...notices.value, n]
  return true
}

/** Marks a server's messages read here; true when any was unread, so the caller tells the server. */
export const markNoticesRead = (serverId: string): boolean => {
  if (!notices.value.some(n => n.serverId === serverId && !n.read)) return false
  notices.value = notices.value.map(n => (n.serverId === serverId && !n.read ? { ...n, read: true } : n))
  return true
}

/** Signing out: the next account on this device starts with none of these. */
export const resetNotices = (): void => { notices.value = []; account++ }
