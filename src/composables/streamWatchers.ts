/**
 * Who is watching each screen share, as this client keeps it.
 *
 * Shape: call room → sharer id → watcher ids, in the order they started
 * watching (the server keeps that order, so faces do not reshuffle).
 *
 * The server sends a room's whole picture on every change (`stream:watchers`)
 * and only to the people seated in that call, so there is nothing to merge: a
 * room is replaced, and a room where nobody watches anything is dropped. A
 * payload that is not that shape is ignored rather than allowed to wipe the
 * room. Pure, so it is tested without a socket; useSocket holds the ref.
 */
export type StreamWatcherState = Record<string, Record<string, string[]>>

export const applyStreamWatchers = (state: StreamWatcherState, payload: unknown): StreamWatcherState => {
  if (!payload || typeof payload !== 'object') return state
  const { room, streams } = payload as { room?: unknown; streams?: unknown }
  if (typeof room !== 'string' || !room) return state
  if (!streams || typeof streams !== 'object' || Array.isArray(streams)) return state

  const clean: Record<string, string[]> = {}
  for (const [sharer, ids] of Object.entries(streams as Record<string, unknown>)) {
    if (!Array.isArray(ids)) continue
    const list = ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    if (list.length) clean[sharer] = list
  }
  const next = { ...state }
  if (Object.keys(clean).length) next[room] = clean
  else delete next[room]
  return next
}

/** Who is watching `sharerId` in `room`; empty when nobody, or no call. */
export const watchersFor = (state: StreamWatcherState, room: string | null, sharerId: string): string[] =>
  (room && state[room]?.[sharerId]) || []
