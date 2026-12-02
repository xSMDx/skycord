import { PALETTE, type Spring } from './springs'

/** Pure helpers for list motion: staggered unfolding, FLIP playback, rolling digits. */

export type Rect = { left: number; top: number; width: number; height: number }

/**
 * Start offsets for rows that unfold one after another: 33ms apart, tightened
 * by √(10/n) past ten rows so a long list unfolds in about the same time.
 */
export const staggerDelays = (n: number, gap = 33): number[] => {
  const step = n > 10 ? gap * Math.sqrt(10 / n) : gap
  return Array.from({ length: Math.max(0, n) }, (_, i) => i * step)
}

/** How far each item moved between two layouts, to play the move back (FLIP). */
export const flipDeltas = (before: Rect[], after: Rect[]): { dx: number; dy: number }[] =>
  before.map((b, i) => ({ dx: b.left - after[i].left, dy: b.top - after[i].top }))

/**
 * The spring the rows below a deleted message close the gap on (owner-approved
 * M-08): the close-up spring's visible bob for one deletion, the flat highlight
 * spring when another came within 300ms, so a run of deletions does not keep
 * the list bobbing (my pick, from the card's own caveat).
 */
export const closeUpSpring = (lastDeleteAt: number | null, now: number): Spring =>
  lastDeleteAt !== null && now - lastDeleteAt < 300 ? PALETTE.highlight : PALETTE.closeUp

/**
 * The corner of a box nearest a click, as a transform-origin (owner-approved
 * O-05: the profile card grows out of that corner). Top left without a click.
 */
export const nearestCorner = (
  box: { left: number; top: number; width: number; height: number },
  click: { x: number; y: number } | null,
): string => {
  if (!click) return 'left top'
  const x = click.x < box.left + box.width / 2 ? 'left' : 'right'
  const y = click.y < box.top + box.height / 2 ? 'top' : 'bottom'
  return `${x} ${y}`
}

/** The digits a rolling number shows, most significant first; junk reads as 0. */
export const digitTargets = (value: number): number[] => {
  const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  return String(n).split('').map(Number)
}
