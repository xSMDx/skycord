/**
 * Who is watching each screen share in a call.
 *
 * LiveKit cannot answer this for anyone but the sharer's own client, and only
 * for the first subscriber (LocalTrackSubscribed carries no identity), so each
 * watcher tells the server which streams they have joined and the server tells
 * the call. This is the bookkeeping half: pure, so its rules are tested
 * without sockets. chatSocket decides which room a report belongs to and who
 * is seated there, and broadcasts when `report` says the picture changed.
 *
 * Shape: room → sharer → watcher → when they started watching. Insertion
 * order is kept by rebuilding a sharer's map sorted by that time, so a person
 * who re-reports (a second stream joined, a reconnect) keeps their place in
 * the row of faces instead of jumping to the end.
 */

/** The most sharers one report may name. A call rarely has more than a few shares. */
export const STREAM_WATCH_CAP = 25

type Watchers = Map<string, number>       // watcherId → since
type Room = Map<string, Watchers>         // sharerId → watchers

export class StreamWatchers {
  private rooms = new Map<string, Room>()

  /**
   * Replace everything `watcherId` watches in `room` with `sharers`.
   * Returns whether the room's view changed, which is when the call is told.
   */
  report(room: string, watcherId: string, sharers: unknown, seated: ReadonlySet<string>, now: number): boolean {
    if (!Array.isArray(sharers)) return false
    const want = new Set<string>()
    for (const id of sharers) {
      if (want.size >= STREAM_WATCH_CAP) break
      if (typeof id !== 'string' || !id || id === watcherId || !seated.has(id)) continue
      want.add(id)
    }
    const before = this.key(room)
    const r = this.rooms.get(room) ?? new Map<string, Watchers>()
    // Off every stream not in the new list.
    for (const [sharer, w] of r) {
      if (!want.has(sharer) && w.delete(watcherId) && w.size === 0) r.delete(sharer)
    }
    // Onto every stream in it, keeping the time they first started watching.
    for (const sharer of want) {
      const w = r.get(sharer) ?? new Map<string, number>()
      if (!w.has(watcherId)) w.set(watcherId, now)
      r.set(sharer, w)
    }
    if (r.size) this.rooms.set(room, r)
    else this.rooms.delete(room)
    return this.key(room) !== before
  }

  /** Someone left the call: off every stream, and their own stream gone. */
  dropPerson(room: string, userId: string): boolean {
    const r = this.rooms.get(room)
    if (!r) return false
    let changed = r.delete(userId)
    for (const [sharer, w] of r) {
      if (w.delete(userId)) {
        changed = true
        if (w.size === 0) r.delete(sharer)
      }
    }
    if (!r.size) this.rooms.delete(room)
    return changed
  }

  /** A share ended: nobody watches it any more. A new share starts from empty. */
  dropSharer(room: string, sharerId: string): boolean {
    const r = this.rooms.get(room)
    if (!r) return false
    const changed = r.delete(sharerId)
    if (!r.size) this.rooms.delete(room)
    return changed
  }

  forgetRoom(room: string): void {
    this.rooms.delete(room)
  }

  /** sharerId → watcher ids, in the order they started watching. */
  view(room: string): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    const r = this.rooms.get(room)
    if (!r) return out
    for (const [sharer, w] of r) {
      if (!w.size) continue
      out[sharer] = [...w].sort((x, y) => x[1] - y[1]).map(([id]) => id)
    }
    return out
  }

  private key(room: string): string {
    const v = this.view(room)
    return JSON.stringify(Object.keys(v).sort().map(k => [k, v[k]]))
  }
}
