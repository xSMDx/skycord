/**
 * Where you left off in each conversation.
 *
 * Only a conversation you had scrolled up in is remembered: the message at the
 * top of your view and where it sat. A conversation left at its newest message
 * has no entry and opens at the newest, with whatever arrived meanwhile. A
 * message and an offset, not a scroll position: older pages load and drop, so
 * pixel positions do not survive a visit elsewhere.
 *
 * Kept for the signed-in session only, by whoever creates it.
 */
export interface Spot {
  /** The message's dbId. */
  id: string
  /** From the top of the view to the top of the message, in px (usually ≤ 0). */
  offset: number
}

export interface ScrollMemory {
  spotOf: (conv: string) => Spot | null
  /** `null`: left at the newest message. */
  leave: (conv: string, spot: Spot | null) => void
}

export const createScrollMemory = (): ScrollMemory => {
  const spots = new Map<string, Spot>()
  return {
    spotOf: conv => spots.get(conv) ?? null,
    leave: (conv, spot) => { if (spot) spots.set(conv, spot); else spots.delete(conv) },
  }
}

/**
 * The spot a view starting at `scrollTop` is at: the first row that reaches
 * below it. Rows are in order, so only a handful are measured, however long the
 * list. `id` is null for a message the server has not named yet.
 */
export const spotAt = <T>(
  rows: ArrayLike<T>,
  read: (row: T) => { id: string | null; top: number; height: number },
  scrollTop: number,
): Spot | null => {
  let low = 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >> 1
    const r = read(rows[mid])
    if (r.top + r.height > scrollTop) high = mid
    else low = mid + 1
  }
  for (let i = low; i < rows.length; i++) {
    const r = read(rows[i])
    if (r.id) return { id: r.id, offset: r.top - scrollTop }
  }
  return null
}
