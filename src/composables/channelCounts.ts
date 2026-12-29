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

/**
 * What happened here while the list was on its way. `counted`: messages were
 * only added. `cleared`: it was read, whether or not more arrived after.
 * `gone`: the channel, or a whole server, was removed or closed to you.
 */
export type Change = 'counted' | 'cleared' | 'gone'

/**
 * The rows that still stand. A removed server is noted by its own id, as most
 * of its channels are not known here then: only a channel noted after it, so
 * counted again once you were back, is kept. `changed` has to be in the order
 * things happened.
 */
export const standingRows = (
  rows: readonly ChannelRow[], changed: ReadonlyMap<string, Change>,
): ChannelRow[] => {
  const order = [...changed.keys()]
  return rows.filter(row =>
    changed.get(row.id) !== 'gone'
    && (changed.get(row.serverId) !== 'gone' || order.indexOf(row.id) > order.indexOf(row.serverId)))
}

/**
 * The list may or may not include a message that arrived while it was on its
 * way. So a channel only counted here takes the higher of the two numbers:
 * adding them could count a message twice, and keeping only ours would lose
 * everything from before. One read here meanwhile keeps what is here, because
 * the server may not have heard of the reading.
 */
export const mergeCounts = (
  now: Counts, rows: readonly ChannelRow[], changed: ReadonlyMap<string, Change>,
): Counts => {
  const standing = standingRows(rows, changed)
  const dropped = new Set(rows.filter(r => !standing.includes(r)).map(r => r.id))
  // A row still standing for a removed server was counted again since: you are
  // back in, so it is as if read and then counted.
  const back = new Set(standing.filter(r => changed.get(r.serverId) === 'gone').map(r => r.id))
  const cleared = (id: string) => back.has(id) || changed.get(id) === 'cleared'
  const merge = (here: Record<string, number>, key: 'unread' | 'mentions') => {
    // Built from nothing, so a channel the list no longer names keeps no count.
    const next: Record<string, number> = {}
    for (const row of standing) {
      const n = row[key]
      if (n && !cleared(row.id)) next[row.id] = n
    }
    for (const [id, what] of changed) {
      if (what === 'gone' || dropped.has(id) || !here[id]) continue
      next[id] = cleared(id) ? here[id] : Math.max(here[id], next[id] ?? 0)
    }
    return next
  }
  return { unread: merge(now.unread, 'unread'), mentions: merge(now.mentions, 'mentions') }
}
