/**
 * Several songs into a channel's queue, one at a time.
 *
 * The channel takes songs the way a click sends them (one `music:queue` each,
 * through the same path), and holds the line the server draws: ten actions a
 * minute, ten songs waiting per person, fifty in the queue. So a batch is not
 * a burst: each song waits for its answer (it landed, or it was refused), and
 * the first refusal ends the run with its reason. What was not sent stays
 * where the person left it, picked.
 *
 * Pure: no socket and no state in here, so node can run it. `send` is the
 * app's part (useChannelBatch).
 */
export type Settled = { ok: true } | { ok: false; reason: string }

export interface BatchOutcome<T> {
  /** What the channel took, in order. */
  sent: T[]
  /** What it did not: the refused song and everything after it, or what a stop left. */
  left: T[]
  /** The server's reason for the refusal, or null (all went, or it was stopped by hand). */
  reason: string | null
}

export const runChannelBatch = async <T>(
  items: readonly T[],
  send: (item: T) => Promise<Settled>,
  opts: { signal?: AbortSignal; onSent?: (n: number) => void } = {},
): Promise<BatchOutcome<T>> => {
  const sent: T[] = []
  for (let i = 0; i < items.length; i++) {
    // A stop lets the song in hand finish: it is checked between songs.
    if (opts.signal?.aborted) return { sent, left: items.slice(i), reason: null }
    const r = await send(items[i])
    if (!r.ok) return { sent, left: items.slice(i), reason: r.reason }
    sent.push(items[i])
    opts.onSent?.(sent.length)
  }
  return { sent, left: [], reason: null }
}

const songs = (n: number): string => `${n} ${n === 1 ? 'song' : 'songs'}`

/** How a run ended, said once: all of it, or how far it got and why not. */
export const channelBatchText = (o: { sent: number; total: number; channel: string; reason: string | null }): string => {
  if (o.sent >= o.total) return `Added ${songs(o.sent)} to ${o.channel}`
  const left = o.total - o.sent
  return `Added ${o.sent} of ${o.total} to ${o.channel}. ${o.reason ? `${o.reason} ` : ''}${left} not added — still selected.`
}
