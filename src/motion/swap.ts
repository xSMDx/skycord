/**
 * S-01: a changed label swaps only the letters that differ (animate-ui's
 * Swapping Text). In pass 3 the owner picked Swap and slowed the card to
 * tempo ×1.45, so its 200ms letters 40ms apart become 290ms, 58ms apart.
 * SwapText.vue draws it; this file is the plan, kept pure for the tests.
 */
import { graphemes } from './typing'

/** `maxStagger`: in a long song title the letters move closer together, so the last one starts no later than this. */
export const SWAP = { duration: 290, gap: 58, maxStagger: 1200, easing: 'cubic-bezier(.4,0,.2,1)', blur: 4 } as const

/** One letter position: what it shows before (a) and after (b). */
export type SwapSlot = { a: string; b: string; changed: boolean; delay: number }

/** Letter by letter, left to right; only changed slots move, one gap apart. */
export const swapSlots = (from: string, to: string): SwapSlot[] => {
  const A = graphemes(from)
  const B = graphemes(to)
  const pairs = Array.from({ length: Math.max(A.length, B.length) }, (_, i) => ({ a: A[i] ?? '', b: B[i] ?? '' }))
  const moving = pairs.filter(p => p.a !== p.b).length
  const gap = moving > 1 ? Math.min(SWAP.gap, SWAP.maxStagger / (moving - 1)) : SWAP.gap
  let k = 0
  return pairs.map(({ a, b }) => {
    const changed = a !== b
    return { a, b, changed, delay: changed ? k++ * gap : 0 }
  })
}

/** When the last changed letter lands (ms at full speed); 0 if nothing moves. */
export const swapTotalMs = (slots: SwapSlot[]): number => {
  const delays = slots.filter(s => s.changed).map(s => s.delay)
  return delays.length ? Math.max(...delays) + SWAP.duration : 0
}
