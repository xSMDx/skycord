/**
 * The unread DMs and group chats shown under the Skycord logo on the server
 * rail: one round avatar each, newest first, with a count badge.
 *
 * Pure, so what the rail lists is tested without mounting the app. The rows
 * come from the sidebar's own conversation list, so a conversation the user
 * closed stays off the rail as it stays off the sidebar.
 */

export interface UnreadSource { kind: 'dm' | 'group' | 'server'; id: string; ts: number; unread?: number }

/** More than this many unread chats and the rest fold into a "+N" button. */
export const RAIL_UNREAD_MAX = 5
/** A badge says "99+" from the count after this. */
export const BADGE_CAP = 99

export const homeUnread = <T extends UnreadSource>(
  rows: readonly T[],
  isMuted: (id: string) => boolean,
  max: number = RAIL_UNREAD_MAX,
): { shown: T[]; more: number; total: number } => {
  // A muted conversation does not announce itself anywhere else (the tray
  // count skips it too), so it is not listed here either.
  const unread = rows
    .filter(r => (r.unread ?? 0) > 0 && !isMuted(r.id))
    .sort((a, b) => b.ts - a.ts)
  return { shown: unread.slice(0, max), more: Math.max(0, unread.length - max), total: unread.length }
}

/** What a count badge reads: the number, or "99+" past the cap. */
export const countLabel = (n: number): string => (n > BADGE_CAP ? `${BADGE_CAP}+` : String(n))
