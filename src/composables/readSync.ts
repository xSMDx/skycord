/**
 * Telling the server how far a DM, group chat or channel has been read.
 *
 * The unread count has to survive a reload, and a count held only in memory
 * cannot. The server keeps one marker per person per conversation; this moves
 * it. `now` is for the moment a conversation is opened or the window comes
 * back to it. `soon` is for messages that arrive while you are looking: they
 * are read as they land, so the marker follows them, but a burst is one
 * request, not one per message. `flush` is for leaving: a `soon` still waiting
 * goes at once, or it would also read what arrives after you left.
 *
 * A failed request is dropped on purpose. The count on screen is already
 * right, and the next request moves the marker past everything anyway.
 */
export type ReadKind = 'dm' | 'group' | 'channel'

export interface ReadSync {
  now(kind: ReadKind, id: string): void
  soon(kind: ReadKind, id: string): void
  flush(kind: ReadKind, id: string): void
}

export const createReadSync = (
  send: (kind: ReadKind, id: string) => Promise<unknown>,
  wait = 600,
): ReadSync => {
  const pending = new Map<string, ReturnType<typeof setTimeout>>()
  const fire = (kind: ReadKind, id: string) => {
    try { void Promise.resolve(send(kind, id)).catch(() => {}) } catch { /* offline: the next one catches up */ }
  }
  return {
    now(kind, id) {
      const key = `${kind}:${id}`
      const t = pending.get(key)
      if (t) { clearTimeout(t); pending.delete(key) }
      fire(kind, id)
    },
    soon(kind, id) {
      const key = `${kind}:${id}`
      if (pending.has(key)) return
      pending.set(key, setTimeout(() => { pending.delete(key); fire(kind, id) }, wait))
    },
    flush(kind, id) {
      if (pending.has(`${kind}:${id}`)) this.now(kind, id)
    },
  }
}
