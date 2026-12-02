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

/** The digits a rolling number shows, most significant first; junk reads as 0. */
export const digitTargets = (value: number): number[] => {
  const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  return String(n).split('').map(Number)
}
