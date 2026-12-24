/**
 * Who a moderator has put in a voice channel.
 *
 * Somebody moved into a channel may stay there without Connect. That lasts as
 * long as they are in it: a short wait for them to arrive, then for as long as
 * they are seated, plus a while to come back after a dropped connection.
 * Leaving on purpose ends it.
 *
 * Also the wait a moved person is given to switch before the server takes them
 * out of the channel they were moved from.
 *
 * Kept in this process, like the call seats it follows.
 */

/** To get from the move notice to a seat in the new channel. */
export const ARRIVE_MS = 30_000
/** To come back after the connection dropped. */
export const REJOIN_MS = 60_000
/** To leave the old channel by themselves. */
export const MOVE_BACKSTOP_MS = 8_000

/** `until` is null while they are seated there. */
const moves = new Map<string, Map<string, number | null>>()
const waiting = new Map<string, { channelId: string; timer: ReturnType<typeof setTimeout> }>()

/**
 * The newest move replaces one they have not arrived from yet. A channel they
 * are still sitting in stays theirs until they leave it.
 */
export const recordMove = (userId: string, channelId: string, now = Date.now()): void => {
  const mine = new Map([...(moves.get(userId) ?? [])].filter(([, until]) => until === null))
  mine.set(channelId, now + ARRIVE_MS)
  moves.set(userId, mine)
}

export const wasMovedInto = (userId: string, channelId: string, now = Date.now()): boolean => {
  const mine = moves.get(userId)
  const until = mine?.get(channelId)
  if (!mine || until === undefined) return false
  if (until === null || now <= until) return true
  forget(userId, channelId)
  return false
}

const forget = (userId: string, channelId: string): void => {
  const mine = moves.get(userId)
  mine?.delete(channelId)
  if (mine && !mine.size) moves.delete(userId)
}

export const arrived = (userId: string, channelId: string): void => {
  const mine = moves.get(userId)
  if (mine?.has(channelId)) mine.set(channelId, null)
}

/** Their last seat went without anybody saying they left. */
export const unseated = (userId: string, channelId: string, now = Date.now()): void => {
  stopWaiting(userId, channelId)
  const mine = moves.get(userId)
  if (mine?.has(channelId)) mine.set(channelId, now + REJOIN_MS)
}

/** They hung up, switched channel, or were taken out. */
export const leftForGood = (userId: string, channelId: string): void => {
  stopWaiting(userId, channelId)
  forget(userId, channelId)
}

/** Run `remove` unless they leave `channelId` first. One wait per person. */
export const awaitSwitch = (userId: string, channelId: string, remove: () => void): void => {
  const earlier = waiting.get(userId)
  if (earlier) clearTimeout(earlier.timer)
  const timer = setTimeout(() => { waiting.delete(userId); remove() }, MOVE_BACKSTOP_MS)
  timer.unref?.()
  waiting.set(userId, { channelId, timer })
}

const stopWaiting = (userId: string, channelId: string): void => {
  const w = waiting.get(userId)
  if (w?.channelId !== channelId) return
  clearTimeout(w.timer)
  waiting.delete(userId)
}

export const resetMoves = (): void => {
  moves.clear()
  for (const w of waiting.values()) clearTimeout(w.timer)
  waiting.clear()
}
