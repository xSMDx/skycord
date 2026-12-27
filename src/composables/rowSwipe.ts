/**
 * The rules of a swipe on a phone's chat row (PhoneChatRow). Pure: who owns the
 * gesture, where the row is drawn under the finger, and where it goes when let
 * go. Distances are px, to the right positive.
 */
import { project, rubber, velocityOf } from './sheetDrag'

/** Open: two 72px buttons uncovered. */
export const REST = -144
/** Past this to the right, letting go marks the chat read. */
export const READ_AT = 60
/** Past this it resists to the right; to the left the buttons' width is the stop. */
const READ_STOP = 84
/** However far the finger goes, the row goes no further left than this. */
const FURTHEST = -220
/** The same distance the long press gives up at (useLongPress), so a claimed drag has no menu queued. */
export const CLAIM_AFTER = 10
/** Left to Android's own back gesture, on both sides. */
export const EDGE = 24
/** Only this much of the finger's recent path says how fast it is moving. */
const SPEED_WINDOW = 90
/** How much of the coasting distance counts: a flick opens, a stalled drag does not. */
const COAST = 0.3

export type Claim = 'undecided' | 'row' | 'scroll'
/** What this row offers. `act`: Mute and Pin. */
export interface RowCan { read: boolean; act: boolean }
/** Which side's buttons the row is uncovering. */
export type Side = 'read' | 'acts'

/** 10px decides. Sideways wins only when it is the larger, and only in a direction this row offers. */
export const claim = (dx: number, dy: number, open: boolean, can: RowCan): Claim => {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= CLAIM_AFTER) return 'undecided'
  if (Math.abs(dx) <= Math.abs(dy)) return 'scroll'
  // To the right also closes an open row, whatever there is to read.
  const offered = dx > 0 ? can.read || open : can.act
  return offered ? 'row' : 'scroll'
}

/** Where the row is drawn for a finger that would put it at x. */
export const rowAt = (x: number, can: RowCan): number => {
  if (x > 0) {
    if (!can.read) return 0
    return x > READ_STOP ? READ_STOP + rubber(x - READ_STOP, 160) : x
  }
  if (!can.act) return 0
  return x < REST ? Math.max(FURTHEST, REST + rubber(x - REST, 200)) : x
}

/** rubber backwards: how far past a stop a finger is for the row to show `r` past it. */
const unrubber = (r: number, dim: number, c = 0.55): number => {
  const short = Math.min(r, dim - 1)
  return (short * dim) / (c * (dim - short))
}

/** rowAt backwards: where the finger would be for the row to be drawn at x. */
const fingerFor = (x: number): number =>
  x > READ_STOP ? READ_STOP + unrubber(x - READ_STOP, 160)
  : x < REST ? REST - unrubber(REST - x, 200)
  : x

/**
 * Where the row is drawn when the finger that took it at `drawn` has gone `dx`.
 * A row can be caught on its way somewhere: it starts from where it is, not
 * resisted a second time. From rest (0) this is rowAt.
 */
export const rowFrom = (drawn: number, dx: number, can: RowCan): number => {
  const at = drawn + dx
  // Caught over a side that offers nothing (Read, once read): home, or back to where it was, no further.
  if (drawn > 0 && !can.read) return at > 0 ? Math.min(drawn, at) : rowAt(at, can)
  if (drawn < 0 && !can.act) return at < 0 ? Math.max(drawn, at) : rowAt(at, can)
  return rowAt(fingerFor(drawn) + dx, can)
}

/** Where it goes when let go at x with speed v px/s. */
export const settle = (x: number, v: number, can: RowCan): { to: 0 | -144; read: boolean } => {
  if (x > READ_AT && can.read) return { to: 0, read: true }
  if (can.act && x + project(v) * COAST < REST / 2) return { to: -144, read: false }
  return { to: 0, read: false }
}

/**
 * The spring carries the finger's speed and can run past the row's own place.
 * Stopped there, it does not flash the other side's buttons, or a Read side on
 * a row with nothing to read.
 */
export const keepSide = (x: number, side: Side | null): number =>
  side === 'acts' ? Math.min(0, x) : side === 'read' ? Math.max(0, x) : x

/** The finger's speed in px/s at `now`: nothing if it has been still for the whole window. */
export const fingerSpeed = (samples: readonly { x: number; t: number }[], now: number): number =>
  velocityOf(samples.filter(s => now - s.t <= SPEED_WINDOW).map(s => ({ y: s.x, t: s.t })))

/** Whether a touch at x starts too near the side of a row spanning left to right. */
export const inDeadEdge = (x: number, left: number, right: number): boolean =>
  x - left < EDGE || right - x < EDGE

/** What a screen reader calls the row: the name first, then the marks in words, what was said and when. */
export const rowName = (r: {
  name: string; server: boolean; unread: number; mentions: number; muted: boolean; pinned: boolean
  typing: boolean; room: string | null; inCall: boolean; who: string; line: string; time: string
  /** A person's presence, in the dot's words; null for a group and a server. */
  presence?: string | null
}): string => [
  r.name,
  r.presence?.toLowerCase(),
  r.server && 'server',
  r.unread > 0 && `${r.unread > 99 ? '99+' : r.unread} unread`,
  r.mentions > 0 && 'mentioned',
  r.muted && 'muted',
  r.pinned && 'pinned',
  r.room && `in ${r.room}`,
  r.inCall && 'call in progress',
  r.typing ? 'typing' : r.who + r.line,
  r.time,
].filter(Boolean).join(', ')
