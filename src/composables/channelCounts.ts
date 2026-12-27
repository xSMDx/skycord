/**
 * The server's list of channels, and how its counts are laid over the ones kept
 * here. Plain functions of their inputs, so the rules can be tested alone.
 */
import type { AttachmentSummary } from '@/types'

/** One row of `GET /conversations/channels`. */
export interface ChannelRow {
  id:              string
  serverId:        string
  category:        string | null
  /** Left out by the server when there is nothing to count. */
  unread?:         number
  mentions?:       number
  lastMessageAt:   string | null
  lastMessage:     string
  lastAttachments: AttachmentSummary | null
  lastAuthorId:    string | null
  lastAuthorName:  string | null
}

export interface Counts { unread: Record<string, number>; mentions: Record<string, number> }

/** `touched` = channels counted or cleared here since the list was asked for: theirs stay as they are. */
export const mergeCounts = (now: Counts, rows: readonly ChannelRow[], touched: ReadonlySet<string>): Counts => {
  const merge = (here: Record<string, number>, key: 'unread' | 'mentions') => {
    // Built from nothing, so a channel the list no longer names keeps no count.
    const next: Record<string, number> = {}
    for (const row of rows) {
      const n = row[key]
      if (n && !touched.has(row.id)) next[row.id] = n
    }
    for (const id of touched) if (here[id]) next[id] = here[id]
    return next
  }
  return { unread: merge(now.unread, 'unread'), mentions: merge(now.mentions, 'mentions') }
}
