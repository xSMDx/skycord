/** How far below what it ends under the wash reaches. */
const PAST_PX = 28

export interface WashBox { height: number; shift: number }

/**
 * A hosted wash, from where the end is drawn: `originTop` is the top of the
 * host, and `scrolled` how far a body between them has scrolled. It keeps the
 * size it has unscrolled and moves up with the content.
 */
export const washBox = (endBottom: number, originTop: number, scrolled: number): WashBox => ({
  height: Math.max(0, Math.round(endBottom + scrolled - originTop + PAST_PX)),
  shift: scrolled ? -Math.round(scrolled) : 0,
})
