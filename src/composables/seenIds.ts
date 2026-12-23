/**
 * "Have I handled this message already?" for the live handlers. A message
 * must make one sound and one unread count however many times the wire hands
 * it over (a reconnect replay, an echo through a second room). Returns true
 * the first time an id is offered and false after. A message with no id
 * cannot be matched, so it always passes. Bounded: the oldest ids are
 * forgotten, which is fine — a replay is of recent messages.
 */
export const createSeenIds = (limit = 500): ((id: string | undefined | null) => boolean) => {
  const seen = new Set<string>()
  return id => {
    if (!id) return true
    if (seen.has(id)) return false
    seen.add(id)
    if (seen.size > limit) seen.delete(seen.values().next().value as string)
    return true
  }
}
