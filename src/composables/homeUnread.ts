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

/**
 * A chat's count when a list's answer comes in. `asked` is what the row showed
 * when the list was asked for, `now` what it shows as the answer arrives.
 */
export const settleCount = (asked: number, now: number, server: number): number => {
  // Nothing happened here meanwhile, so the server knows best.
  if (now === asked) return server
  // Messages came in, and the answer may or may not hold them.
  if (now > asked) return Math.max(now, server)
  // It was read here, and the server may not have heard yet.
  return now
}

/**
 * What has been read here, beside the rows' counts: a chat that showed none can
 * still be read while a list is on its way, and the numbers alone would not tell.
 */
export const createChatReads = () => {
  const readAt = new Map<string, number>()
  let reads = 0
  return {
    read: (id: string): void => { readAt.set(id, ++reads) },
    /**
     * Call as a list is asked for; what it returns gives each row's count once the
     * answer is in, and says whether the row has been read since.
     */
    asked: (rows: readonly { id: string; unread?: number }[]) => {
      const since = reads
      const had = new Map(rows.map(r => [r.id, r.unread ?? 0]))
      const readSince = (id: string): boolean => (readAt.get(id) ?? 0) > since
      const count = (id: string, now: number, server: number): number =>
        readSince(id) ? now : settleCount(had.get(id) ?? 0, now, server)
      return Object.assign(count, { readSince })
    },
  }
}
