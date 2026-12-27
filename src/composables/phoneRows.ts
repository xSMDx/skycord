/**
 * The phone's chat list: what each row is told to draw, and the rules of the one
 * row whose swipe buttons are showing. Plain functions, so they can be tested
 * without the view.
 */
import type { AvatarCrop, DM, Group } from '@/types'
import type { NoticeThread } from './serverNotices'
import { chatLine, rowTime } from './chatLine'
import { typingIn } from './dmTyping'

/** A chat as the list holds it. */
export type PhoneChat =
  | { kind: 'dm';     id: string; dm: DM }
  | { kind: 'group';  id: string; group: Group }
  | { kind: 'server'; id: string; thread: NoticeThread }

/** What the rows need from the app, by the rules the computer's rows use. */
export interface RowContext {
  me: string
  now: number
  /** The list's id of the chat that is open, or null. */
  activeId: string | null
  muted: (id: string) => boolean
  pinned: (id: string) => boolean
  inCall: (kind: 'dm' | 'group', id: string) => boolean
  typing: Record<string, { username: string }>
  roomOf: (userId: string) => string | null
  groupName: (g: Group) => string
  /** A person's presence now; `fallback` is what the list came with. */
  presence: (userId: string, fallback: string) => string
  serverIcon: (name: string, icon: string | null) => string
}

/**
 * PhoneChatRow's props, all but `open`. Each is a plain value or the store's own
 * object, never a fresh one: Vue draws a row again only when one of them differs.
 */
export const phoneRow = (c: PhoneChat, ctx: RowContext) => {
  const base = {
    id: c.id, who: '', mentions: 0, muted: false, pinned: false,
    typing: false, room: null as string | null, inCall: false, active: c.id === ctx.activeId, server: false,
    // The face.
    shape: 'group' as 'person' | 'group' | 'server', src: null as string | null,
    crop: null as AvatarCrop | null, status: null as string | null,
  }
  // A server's own messages: nobody's name in front, and nothing to mute or pin.
  if (c.kind === 'server') {
    const t = c.thread
    return {
      ...base, name: t.name, time: rowTime(t.ts, ctx.now), line: t.preview, unread: t.unread, server: true,
      shape: 'server' as const, src: ctx.serverIcon(t.name, t.icon), crop: t.crop ?? null,
    }
  }
  const chat = { ...base, muted: ctx.muted(c.id), pinned: ctx.pinned(c.id), inCall: ctx.inCall(c.kind, c.id) }
  if (c.kind === 'dm') {
    const d = c.dm
    const said = chatLine({ text: d.lastMsg ?? '', authorId: d.lastAuthorId, me: ctx.me, group: false })
    return {
      ...chat, name: d.name, time: rowTime(d.lastActiveAt ?? 0, ctx.now), who: said.who, line: said.text,
      unread: d.unread ?? 0, typing: typingIn(ctx.typing, d.id) !== null, room: ctx.roomOf(d.id),
      shape: 'person' as const, src: d.avatar, crop: d.avatarCrop ?? null, status: ctx.presence(d.id, d.status),
    }
  }
  const g = c.group
  const said = chatLine({
    text: g.lastMsg ?? '', authorId: g.lastAuthorId, authorName: g.lastAuthorName,
    me: ctx.me, group: true, system: !!g.lastSystem,
  })
  return {
    ...chat, name: ctx.groupName(g), time: rowTime(+new Date(g.lastMessageAt), ctx.now),
    who: said.who, line: said.text || `${g.memberCount} Members`,
    unread: g.unread ?? 0, mentions: g.mentions ?? 0, src: g.avatar ?? null,
  }
}

/** The voice room each person is in. A room with no name (not yours to see, or its server not loaded) is left out. */
export const roomsByPerson = (
  activity: Record<string, readonly { channelName: string | null; userIds: readonly string[] }[]>,
): Map<string, string> => {
  const rooms = new Map<string, string>()
  for (const list of Object.values(activity))
    for (const { channelName, userIds } of list)
      if (channelName !== null) for (const id of userIds) rooms.set(id, channelName)
  return rooms
}

/** Which row is open after one asks to open or close. Only the open one can close itself. */
export const nextOpen = (open: string | null, id: string, wants: boolean): string | null =>
  wants ? id : open === id ? null : open

/**
 * A tap while a row is open. On that row it is the row's own. Anywhere else in
 * the list it only closes; outside the list it closes and does its job too.
 */
export const tapWhileOpen = (where: 'row' | 'list' | 'outside'): { close: boolean; swallow: boolean } =>
  ({ close: where !== 'row', swallow: where === 'list' })

/** How the open row's chat stands: its place in the list, muted, unread. Null once it has left the list. */
export const rowStand = (openId: string | null, rows: readonly { id: string; muted: boolean; unread: number }[]) => {
  const at = rows.findIndex(r => r.id === openId)
  return { id: openId, stand: at < 0 ? null : `${at} ${rows[at].muted} ${rows[at].unread}` }
}

/** Whether the open row's chat moved, was muted, read or written to, or went: a row left open would be on the wrong one. */
export const movedOn = (before: ReturnType<typeof rowStand>, now: ReturnType<typeof rowStand>): boolean =>
  now.id !== null && (now.stand === null || (before.id === now.id && before.stand !== now.stand))

/** A clock for the rows' times: on, it ticks at once and then every minute. */
export const minuteClock = (tick: () => void): ((on: boolean) => void) => {
  let timer: ReturnType<typeof setInterval> | undefined
  return on => {
    clearInterval(timer)
    if (!on) return
    tick()
    timer = setInterval(tick, 60_000)
  }
}
