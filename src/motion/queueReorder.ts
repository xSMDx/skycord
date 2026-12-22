/**
 * The arithmetic of dragging a row in Up next (owner pick "drag=A"): the row
 * follows the pointer 1:1, the others make way, the drop settles. Pure and
 * unit-tested; MusicQueueList wires it to the pointer.
 *
 * The geometry (heldOffset, dropIndex, shiftFor, restOffset) is the drawer's
 * queueDrag; this adds what a list of channel songs needs on top: a song is
 * always named by its id, never by a position that may have gone stale.
 */
import { dropIndex, shiftFor, restOffset, type Slot } from '@/composables/queueDrag'

/** A control may drag when they run the channel and there is another song to swap with. */
export const canDrag = (canControl: boolean, count: number): boolean => canControl && count > 1

/** Mouse only, main button. Touch and keyboard use the row menu's Move up and Move down. */
export const startsDrag = (e: { pointerType: string; button: number }): boolean => e.pointerType === 'mouse' && e.button === 0

/**
 * How far the held row sits from its own slot, before any resistance: the
 * pointer in the list's coordinates, less where on the row it was grabbed,
 * less the slot's top.
 */
export const heldRaw = (pointerY: number, listTop: number, grabDy: number, slotTop: number): number =>
  pointerY - listTop - grabDy - slotTop

/** Where the held row is drawn (it stops hard at the list's ends, owner pick drag=A) and the index it would land at. */
export const dropFor = (slots: readonly Slot[], from: number, raw: number): { offset: number; to: number } => {
  const me = slots[from]
  const first = slots[0]
  const last = slots[slots.length - 1]
  const min = first.top - me.top
  const max = last.top + last.height - (me.top + me.height)
  const offset = Math.max(min, Math.min(max, raw))
  const centres = slots.map(s => s.top + s.height / 2)
  // At an end it lands there, whatever the row heights.
  const to = offset >= max ? slots.length - 1 : offset <= min ? 0 : dropIndex(centres, from, centres[from] + offset)
  return { offset, to }
}

/**
 * What a new list means for a drag: the same songs in the same order is no change (an update that only
 * touches something else, or an answer that re-dealt into the old order, which the wait's timeout settles).
 */
export const classifyUpdate = (prev: readonly string[], next: readonly string[]): 'ignore' | 'apply' =>
  prev.length === next.length && prev.every((id, i) => id === next[i]) ? 'ignore' : 'apply'

/** How far each row steps aside while the held one is over `to`. */
export const shiftTargets = (count: number, from: number, to: number, pitch: number): number[] =>
  Array.from({ length: count }, (_, i) => (i === from ? 0 : shiftFor(i, from, to, pitch)))

export const restFor = restOffset

/** Where the dragged song is in the queue now, or -1 when it has gone. */
export const rebase = (ids: readonly string[], grabbedId: string): number => ids.indexOf(grabbedId)

/**
 * The move to send on drop: the song's id and the target index in the queue
 * as it stands now, held inside it. Null when the song is gone or the drop
 * is where it already is.
 */
export const commitFor = (ids: readonly string[], grabbedId: string, to: number): { entryId: string; toIndex: number } | null => {
  const at = ids.indexOf(grabbedId)
  if (at < 0) return null
  const toIndex = Math.max(0, Math.min(ids.length - 1, to))
  return toIndex === at ? null : { entryId: grabbedId, toIndex }
}

/** The order a drop will make: `id` moved to `toIndex`. Unknown ids change nothing. */
export const predictedOrder = (ids: readonly string[], id: string, toIndex: number): string[] => {
  const at = ids.indexOf(id)
  if (at < 0) return [...ids]
  const out = ids.filter((_, i) => i !== at)
  out.splice(toIndex, 0, id)
  return out
}

/**
 * The translate that draws each row at its place in `order` while the list still lays it where it was.
 * `laid` is the ids as the list lays them, `tops` their tops; the result follows `order`.
 */
export const drawnBases = (order: readonly string[], laid: readonly string[], tops: readonly number[]): number[] =>
  order.map((id, place) => tops[place] - tops[laid.indexOf(id)])

/** A press that has travelled less than this is a click, not a drag (my pick: 4 px). */
const SLOP_PX = 4
export const pointerMoved = (startY: number, y: number): boolean => Math.abs(y - startY) >= SLOP_PX

/**
 * A press becomes a drag only through something the person does: the pointer travels, or they turn
 * the wheel more down or up than sideways (with Ctrl that is zoom). The list scrolling is not asked about:
 * the browser scrolls it too (scroll anchoring, a clamp, a resize). Once a drag it stays one.
 */
export const latches = (was: boolean, startY: number, y: number, wheel?: { deltaY: number; deltaX: number; ctrlKey: boolean }): boolean =>
  was || pointerMoved(startY, y) || (!!wheel && Math.abs(wheel.deltaY) > Math.abs(wheel.deltaX) && !wheel.ctrlKey)
