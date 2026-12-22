import { describe, it, expect } from 'vitest'
import { SWAP, swapSlots, swapTotalMs } from '../swap'

// S-01, pass 3: the owner picked Swap (animate-ui's Swapping Text) and set
// tempo ×1.45 on the card, so its 200ms letters 40ms apart become 290 / 58.
describe('S-01 letter swap', () => {
  it("runs at the owner's tempo: 200ms letters 40ms apart, ×1.45", () => {
    expect(SWAP.duration).toBe(290)
    expect(SWAP.gap).toBe(58)
    expect(SWAP.easing).toBe('cubic-bezier(.4,0,.2,1)')
    expect(SWAP.blur).toBe(4)
  })

  it('moves only the letters that differ, left to right, one gap apart', () => {
    const s = swapSlots('Online', 'Idle')
    expect(s.map(x => [x.a, x.b, x.changed])).toEqual([
      ['O', 'I', true], ['n', 'd', true], ['l', 'l', false], ['i', 'e', true], ['n', '', true], ['e', '', true],
    ])
    expect(s.filter(x => x.changed).map(x => x.delay)).toEqual([0, 58, 116, 174, 232])
  })

  it('grows a longer word letter by letter', () => {
    const s = swapSlots('Idle', 'Invisible')
    expect(s).toHaveLength(9)
    expect(s[0]).toMatchObject({ a: 'I', b: 'I', changed: false })
    expect(s.slice(4).every(x => x.a === '' && x.changed)).toBe(true)
  })

  it('keeps a letter and its accent in one slot', () => {
    expect(swapSlots('éx', 'ab')).toHaveLength(2)
  })

  it('does nothing when the text is the same', () => {
    const s = swapSlots('Online', 'Online')
    expect(s.some(x => x.changed)).toBe(false)
    expect(swapTotalMs(s)).toBe(0)
  })

  it('ends when the last letter lands', () => {
    expect(swapTotalMs(swapSlots('Online', 'Idle'))).toBe(232 + 290)
  })
})

describe('a long title does not take longer and longer', () => {
  const all = (n: number) => swapSlots('a'.repeat(n), 'b'.repeat(n))
  it('keeps the picked 58 ms between letters up to 21 of them', () => {
    expect(all(21).map(x => x.delay)).toEqual(Array.from({ length: 21 }, (_, i) => i * 58))
  })
  it('past that the last letter always starts 1.2 s after the first, evenly spaced', () => {
    for (const n of [22, 40, 80, 200]) {
      const s = all(n)
      expect(swapTotalMs(s)).toBeCloseTo(1200 + 290, 5)
      expect(s[1].delay).toBeCloseTo(1200 / (n - 1), 5)
    }
  })
  it('counts the letters that change, not the length', () => {
    const long = 'x'.repeat(80)
    expect(swapSlots(`${long}ab`, `${long}cd`).filter(x => x.changed).map(x => x.delay)).toEqual([0, 58])
  })
})
