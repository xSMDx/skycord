/**
 * The height a call panel is held at, or null for its own.
 *
 * A panel that opens upward grows from its bottom edge, so every change in its
 * content's height moves everything in it, a search field included. While held
 * it takes its cap and the content lies at the top of that space. One that
 * opens downward does not move its content as it changes, and one whose cap
 * does not fit above the anchor is left to place itself as it always did.
 */
export const heldHeight = (w: {
  hold: boolean
  dir: 'down' | 'up'
  anchorTop: number
  /** The panel's max-height in px. */
  cap: number
  gap: number
  edge: number
}): number | null => (w.hold && w.dir === 'up' && w.cap > 0 && w.anchorTop - w.cap - w.gap >= w.edge ? w.cap : null)
