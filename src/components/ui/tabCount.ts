/** A tab with a count (AnimatedTabs): what it is called, and when its pill must measure again. */

/** "Up next, 6 songs". Nothing (the plain label) without a count, or at 0. */
export const tabName = (label: string, count?: number, noun = 'item'): string | undefined =>
  count ? `${label}, ${count} ${noun}${count === 1 ? '' : 's'}` : undefined

/**
 * Records each width and says whether one changed. A first sighting is not a
 * change, so a ResizeObserver's first report never moves the pill.
 */
export const widthsChanged = <K>(known: Map<K, number>, entries: readonly { target: K; width: number }[]): boolean => {
  let changed = false
  for (const { target, width } of entries) {
    const was = known.get(target)
    if (was !== undefined && was !== width) changed = true
    known.set(target, width)
  }
  return changed
}
