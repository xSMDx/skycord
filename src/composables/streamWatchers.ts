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
export const watchersFor = (state: StreamWatcherState, room: string | null, sharerId: string | null): string[] =>
  (room && sharerId && state[room]?.[sharerId]) || []

/** A watcher as a face: the shape VoiceAvatarGroup draws, with no audio state (that is not what it shows here). */
export type WatcherFace = { id: string; name: string; avatar: string; speaking: boolean; muted: boolean; deafened: boolean }

/**
 * Watcher ids as faces, named from the call's own tiles, in the order given.
 * Someone with no tile here yet is left out until they have one, rather than
 * drawn nameless.
 */
export const facesOf = (ids: string[], tiles: readonly { id: string; name: string; avatar: string }[]): WatcherFace[] =>
  ids.flatMap(id => {
    const t = tiles.find(x => x.id === id)
    return t ? [{ id: t.id, name: t.name, avatar: t.avatar, speaking: false, muted: false, deafened: false }] : []
  })
