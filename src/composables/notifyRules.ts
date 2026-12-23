/**
 * Whether something that just happened becomes a notification or a sound, and
 * what it says. Pure: everything it needs comes in, so every rule is tested
 * without a socket, a window or a browser.
 *
 * The rules (spec: docs/superpowers/specs/2026-10-04-tray-and-notifications-design.md):
 * DMs, group messages, channel messages at the channel's level (by default
 * those that mention you), calls, friend requests — never your own, never a
 * muted conversation, and nothing while you are Do Not Disturb.
 *
 * classify() says whether an event is for you at all. Notices and sounds are
 * both built on it, so a conversation can never ding without being able to
 * notify, or the other way round. They differ only in when: a notice never
 * shows while the window is in front; a sound plays then too, except for the
 * conversation you are reading.
 */
import { stripMarkers } from '@/utils/richText'
import { placeLevel, placeMuted, type LevelChoice } from './notifyLevels'

export type ConvRef = { kind: 'dm' | 'group' | 'channel'; id: string; serverId?: string }

export interface Notice {
  /** Stable per message or call, so a repeat replaces rather than stacks. */
  id: string
  kind: 'message' | 'mention' | 'call' | 'friend'
  conversation: ConvRef | null
  title: string
  body: string
  /** A 64 px round PNG data URL, filled in by useNotifications. */
  icon: string | null
  /** One stack per conversation in Windows' notification centre. */
  group: { id: string; title: string } | null
  canReply: boolean
}

export interface Me { id: string; displayName: string; username: string }

export interface RuleState {
  me: Me
  status: 'online' | 'idle' | 'dnd' | 'invisible'
  /** The window is in front and visible. */
  focused: boolean
  /** Settings › Notifications › Show message text. */
  previews: boolean
  /**
   * The per-conversation mute, keyed as mutes are: a DM by partner id; a
   * group, server, category or channel by its own id.
   */
  isMuted: (key: string) => boolean
  /** A server's, category's or channel's notification level. */
  levelOf: (key: string) => LevelChoice
  /** The conversation whose text is on screen, if any. */
  open: ConvRef | null
  /** Settings › Notifications › Sounds. */
  sounds: { messages: boolean; reading: boolean }
  /**
   * The call you are in, as its chat chimes (callChats): which conversations
   * are its chat, whether you are deafened, and Settings › Notifications ›
   * Messages in your call's chat. Null or missing outside a call.
   */
  call?: { chats: ConvRef[]; deafened: boolean; sound: boolean } | null
}

export type Incoming =
  | { type: 'dm'; messageId: string; partnerId: string; authorId: string; authorName: string; content: string }
  | { type: 'group'; messageId: string; groupId: string; groupName: string; authorId: string; authorName: string; content: string }
  | {
      type: 'channel'; messageId: string; channelId: string; channelName: string
      categoryId: string | null; serverId: string; serverName: string
      authorId: string; authorName: string; content: string; mentionsEveryone: boolean
      /** Everyone this message pings, role holders included — the server's list. */
      mentionIds?: string[]
    }
  | { type: 'friend'; userId: string; name: string; accepted: boolean }
  /** A message from a server itself (serverNotices.ts). `good` is a ban lifted. */
  | { type: 'server'; noticeId: string; serverId: string; serverName: string; content: string; good: boolean }
  | { type: 'call'; room: string; kind: 'dm' | 'group'; convId: string; muteKey: string; name: string }

export const BODY_MAX = 200

/** The message as one line of plain text: markers turned into words, cut short. */
export const plainBody = (content: string, max = BODY_MAX): string => {
  const flat = stripMarkers(content ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether a message mentions you. Mentions are written by name today
 * (`<@Name>`), so two people sharing a display name are both matched — the
 * known limit, until mentions carry user ids.
 */
export const mentionsMe = (content: string, me: Me): boolean => {
  const names = [me.displayName, me.username].map(n => (n ?? '').trim()).filter(Boolean).map(literal)
  if (!names.length) return false
  // A role token, <@&Name>, is not a person even if someone is called "&Name".
  const text = (content ?? '').replace(/<@&[^>\n]+>/g, '')
  return new RegExp(`<@(?:${names.join('|')})>`, 'i').test(text)
}

/**
 * Whether an event is for you, and as what. Not your own messages, not a muted
 * conversation, not a channel message below its channel's level. Nothing here
 * looks at the window or your status — decide and chime do.
 */
export const classify = (e: Incoming, s: RuleState): Notice['kind'] | null => {
  switch (e.type) {
    case 'dm':    return e.authorId === s.me.id || s.isMuted(e.partnerId) ? null : 'message'
    case 'group': return e.authorId === s.me.id || s.isMuted(e.groupId) ? null : 'message'
    case 'channel': {
      if (e.authorId === s.me.id) return null
      const place = { channelId: e.channelId, categoryId: e.categoryId, serverId: e.serverId }
      if (placeMuted(place, s)) return null
      const level = placeLevel(place, s)
      const forMe = e.mentionsEveryone || mentionsMe(e.content, s.me) || !!e.mentionIds?.includes(s.me.id)
      if (level === 'nothing' || (level === 'mentions' && !forMe)) return null
      return forMe ? 'mention' : 'message'
    }
    case 'friend': return 'friend'
    // Not mutable: muting a server you were in is not a wish to miss being removed from it.
    case 'server': return 'message'
    case 'call':   return s.isMuted(e.muteKey) ? null : 'call'
  }
}

/** Whether the event happened in the conversation on screen. */
const inOpen = (e: Incoming, open: ConvRef | null): boolean => {
  if (!open) return false
  switch (e.type) {
    case 'dm':      return open.kind === 'dm' && open.id === e.partnerId
    case 'group':   return open.kind === 'group' && open.id === e.groupId
    case 'channel': return open.kind === 'channel' && open.id === e.channelId
    default:        return false
  }
}

/**
 * The call's chat (spec, "A message in the call's chat"): the conversations
 * whose messages chime while you are in the call, wherever you are looking.
 *
 * - A DM call: that DM, named by the partner as everything on screen is.
 * - A group call: that group.
 * - A voice channel: the voice channel itself (inert until voice channel chat
 *   ships), and the text channel open in that server while that server is on
 *   screen. The app keeps no per-server memory of the last channel, so while
 *   you browse another server only the voice channel's own chat counts.
 */
export const callChats = (a: {
  kind: 'dm' | 'group' | 'channel' | null
  convId: string | null
  viewServerId: string | null
  voiceServerId: string | null
  activeChannelId: string | null
  partnerFor?: (convId: string) => string
}): ConvRef[] => {
  if (!a.kind || !a.convId) return []
  if (a.kind === 'dm') return [{ kind: 'dm', id: a.partnerFor ? a.partnerFor(a.convId) : a.convId }]
  if (a.kind === 'group') return [{ kind: 'group', id: a.convId }]
  const chats: ConvRef[] = [{ kind: 'channel', id: a.convId }]
  if (a.activeChannelId && a.activeChannelId !== a.convId && a.viewServerId && a.viewServerId === a.voiceServerId) {
    chats.push({ kind: 'channel', id: a.activeChannelId })
  }
  return chats
}

/**
 * A gate that lets one through, then nothing for `ms`: the call's chat chimes
 * at most once a second (spec), so a burst of messages is one ding.
 */
export const createRateGate = (ms: number, now: () => number = Date.now): (() => boolean) => {
  let last = -Infinity
  return () => {
    const t = now()
    if (t - last < ms) return false
    last = t
    return true
  }
}

/** Where an event happened, as a conversation; null for what has no chat. */
const convOf = (e: Incoming): ConvRef | null => {
  switch (e.type) {
    case 'dm':      return { kind: 'dm', id: e.partnerId }
    case 'group':   return { kind: 'group', id: e.groupId }
    case 'channel': return { kind: 'channel', id: e.channelId }
    default:        return null
  }
}

/** Whether the event is a message in one of the call's chats (callChats). */
export const inCallChat = (e: Incoming, s: RuleState): boolean => {
  const here = convOf(e)
  return !!(s.call && here && s.call.chats.some(c => c.kind === here.kind && c.id === here.id))
}

/**
 * The call's chat chime: someone else's message there plays even on screen
 * and focused, whatever "In the chat you're reading" says, and whatever a
 * channel's notification level, except Nothing. (The server default is "Only
 * @mentions", which this chime ignores, or it would be silent for everybody;
 * a channel you set to Nothing, or a category or server, stays silent.) Silent
 * under Do Not Disturb, in a conversation you muted, and while deafened.
 *
 * With "Messages in your call's chat" off the chat is not special at all: the
 * ordinary rules apply, as they did before the switch existed (see chime).
 */
const callChime = (e: Extract<Incoming, { type: 'dm' | 'group' | 'channel' }>, s: RuleState, call: NonNullable<RuleState['call']>): 'message' | 'notification' | null => {
  if (s.status === 'dnd' || call.deafened || e.authorId === s.me.id) return null
  const muted = e.type === 'dm' ? s.isMuted(e.partnerId)
    : e.type === 'group' ? s.isMuted(e.groupId)
    : placeMuted({ channelId: e.channelId, categoryId: e.categoryId, serverId: e.serverId }, s)
  if (muted) return null
  if (e.type === 'channel' && placeLevel({ channelId: e.channelId, categoryId: e.categoryId, serverId: e.serverId }, s) === 'nothing') return null
  const everyone = e.type === 'channel' ? e.mentionsEveryone : /@everyone/.test(e.content ?? '')
  // A ping of a role I hold arrives as mentionIds (the same test classify uses).
  const viaRole = e.type === 'channel' && !!e.mentionIds?.includes(s.me.id)
  return everyone || viaRole || mentionsMe(e.content, s.me) ? 'notification' : 'message'
}

/**
 * The sound for an event, or null for none. 'notification' is the brighter
 * chime for what is addressed to you — a mention, @everyone, a friend request.
 * Calls ring on their own (soundRingStart). A message in the call's chat
 * follows its own rule (callChime) and never also takes the ordinary one.
 * A message from a server has cues of its own: 'removed' for a kick or a ban,
 * 'lifted' for an unban. They play while deafened, being about you, not the room.
 */
export const chime = (e: Incoming, s: RuleState): 'message' | 'notification' | 'removed' | 'lifted' | null => {
  // Deafened keeps the call's chat quiet even with its switch off; with the
  // switch off and not deafened, a message there takes the ordinary path below.
  if (s.call && (s.call.sound || s.call.deafened) && (e.type === 'dm' || e.type === 'group' || e.type === 'channel') && inCallChat(e, s)) return callChime(e, s, s.call)
  if (s.status === 'dnd' || !s.sounds.messages || e.type === 'call') return null
  if (e.type === 'server') return e.good ? 'lifted' : 'removed'
  const kind = classify(e, s)
  if (!kind) return null
  if (s.focused && inOpen(e, s.open) && !s.sounds.reading) return null
  if (kind === 'mention' || kind === 'friend') return 'notification'
  if ((e.type === 'dm' || e.type === 'group') && /@everyone\b/.test(e.content ?? '')) return 'notification'
  return 'message'
}

/** The notice for an event, or null. Never while the window is in front, never while Do Not Disturb. */
export const decide = (e: Incoming, s: RuleState): Notice | null => {
  if (s.focused || s.status === 'dnd') return null
  const kind = classify(e, s)
  if (!kind) return null
  const text = (content: string) => (s.previews ? plainBody(content) || 'New message' : 'New message')

  switch (e.type) {
    case 'dm':
      return {
        id: `msg:${e.messageId}`, kind: 'message', conversation: { kind: 'dm', id: e.partnerId },
        title: e.authorName, body: text(e.content), icon: null,
        group: { id: `dm:${e.partnerId}`, title: e.authorName }, canReply: true,
      }
    case 'group':
      return {
        id: `msg:${e.messageId}`, kind: 'message', conversation: { kind: 'group', id: e.groupId },
        title: `${e.authorName} · ${e.groupName}`, body: text(e.content), icon: null,
        group: { id: `group:${e.groupId}`, title: e.groupName }, canReply: true,
      }
    case 'channel': {
      const where = `#${e.channelName} · ${e.serverName}`
      return {
        id: `msg:${e.messageId}`, kind,
        conversation: { kind: 'channel', id: e.channelId, ...(e.serverId ? { serverId: e.serverId } : {}) },
        title: `${e.authorName} · ${where}`, body: text(e.content), icon: null,
        group: { id: `channel:${e.channelId}`, title: where }, canReply: true,
      }
    }
    case 'friend':
      return {
        id: `friend:${e.userId}:${e.accepted ? 'accepted' : 'request'}`, kind: 'friend', conversation: null,
        title: e.accepted ? 'Friend request accepted' : 'Friend request',
        body: e.accepted ? `${e.name} accepted your friend request.` : `${e.name} sent you a friend request.`,
        icon: null, group: null, canReply: false,
      }
    case 'server':
      // No conversation: installed desktop apps drop a notice whose conversation
      // is a kind they do not know. The click finds its way by the id instead.
      return {
        id: `server:${e.serverId}:${e.noticeId}`, kind: 'message', conversation: null,
        title: e.serverName, body: text(e.content), icon: null,
        group: { id: `server:${e.serverId}`, title: e.serverName }, canReply: false,
      }
    case 'call':
      return {
        id: `call:${e.room}`, kind: 'call', conversation: { kind: e.kind, id: e.convId },
        title: e.name, body: 'Incoming call', icon: null, group: null, canReply: false,
      }
  }
}

/** The server a notice from `decide` came from, when a server itself sent it. */
export const serverOfNotice = (noticeId: string): string | null =>
  /^server:([^:]+):[^:]+$/.exec(noticeId)?.[1] ?? null

/**
 * What the tray dot and taskbar badge count: conversations holding something
 * that would notify. A channel muted since it was alerted no longer counts.
 */
export const unreadCount = (
  dms: { id: string; unread?: number }[],
  groups: { id: string; unread?: number }[],
  alerted: Iterable<string>,
  isMuted: (key: string) => boolean,
  channelMuted: (channelId: string) => boolean = () => false,
): number => {
  let n = 0
  for (const d of dms) if ((d.unread ?? 0) > 0 && !isMuted(d.id)) n++
  for (const g of groups) if ((g.unread ?? 0) > 0 && !isMuted(g.id)) n++
  for (const c of alerted) if (!channelMuted(c)) n++
  return n
}

/**
 * The mute key for an @everyone toast. The server names a DM by its
 * conversation id — both user ids, sorted, joined by `_` — and mutes key a DM
 * by the partner's id, so the partner is the half that is not you.
 */
export const everyoneMuteKey = (conversationId: string, myId: string): string => {
  const halves = conversationId.split('_')
  return halves.length === 2 && halves.includes(myId) ? halves.find(h => h !== myId) ?? conversationId : conversationId
}
