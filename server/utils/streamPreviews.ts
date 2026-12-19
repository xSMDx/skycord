/**
 * The latest preview picture of each screen share, kept in memory.
 *
 * A sharer's client sends one small JPEG every few seconds; the hover card and
 * the server rail show the newest one. Nothing is written to disk or the
 * database: a picture lives as long as its share does, and the places that end
 * a share (the sharer stops, leaves, or the room empties) drop it.
 *
 * Pure bookkeeping, like streamWatchers.ts: the clock comes in, so every rule
 * is tested without a server. chatSocket decides when a picture is dropped and
 * the voice controller decides who may put or get one.
 */

/** The largest picture accepted: 48 KB. A 640-wide JPEG at quality .6 is well under it. */
export const PREVIEW_MAX_BYTES = 48 * 1024

/** A sharer's pictures come in at most this often. */
export const PREVIEW_MIN_GAP_MS = 5000

/** Whether these bytes start as a JPEG does (FF D8 FF), whatever they were labelled. */
export const isJpeg = (buf: Buffer): boolean =>
  buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff

export interface StreamPreview { bytes: Buffer; at: number }

export class StreamPreviews {
  /** room -> sharer -> their latest picture. */
  private rooms = new Map<string, Map<string, StreamPreview>>()
  /** sharer -> when their last accepted picture came in. */
  private lastUpload = new Map<string, number>()

  /**
   * Whether this person may send a picture now: one, then nothing for five
   * seconds. The gate is this class's own state rather than express-rate-limit,
   * so it holds under the test runner (which switches those limiters off) and
   * a refused attempt does not push the next one back.
   */
  allowUpload(userId: string, now: number): boolean {
    const last = this.lastUpload.get(userId)
    if (last !== undefined && now - last < PREVIEW_MIN_GAP_MS) return false
    this.lastUpload.set(userId, now)
    return true
  }

  put(room: string, userId: string, bytes: Buffer, now: number): void {
    let r = this.rooms.get(room)
    if (!r) { r = new Map(); this.rooms.set(room, r) }
    r.set(userId, { bytes, at: now })
  }

  get(room: string, userId: string): StreamPreview | null {
    return this.rooms.get(room)?.get(userId) ?? null
  }

  /** One sharer's picture and their gate: their next share starts fresh. */
  drop(room: string, userId: string): void {
    const r = this.rooms.get(room)
    if (r) {
      r.delete(userId)
      if (r.size === 0) this.rooms.delete(room)
    }
    this.lastUpload.delete(userId)
  }

  /** Everything of a room that has emptied. */
  forgetRoom(room: string): void {
    const r = this.rooms.get(room)
    if (!r) return
    for (const userId of r.keys()) this.lastUpload.delete(userId)
    this.rooms.delete(room)
  }
}

/** The one store the server runs on. */
export const streamPreviews = new StreamPreviews()
