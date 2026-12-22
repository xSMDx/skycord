import { describe, it, expect } from 'vitest'
import { coverTint, capTint, parseColor, contrast, tintImage, TINT_ALPHA, type Rgb } from '../musicTint'
import card from '../MusicChannelCard.vue?raw'
import use from '../useCoverTint.ts?raw'
import tabsVue from '../../ui/AnimatedTabs.vue?raw'
import { tabName, widthsChanged } from '../../ui/tabCount'

const pixels = (...runs: [number, Rgb, number?][]): Uint8ClampedArray =>
  new Uint8ClampedArray(runs.flatMap(([n, [r, g, b], a]) => Array.from({ length: n }, () => [r, g, b, a ?? 255]).flat()))

/** What a text sits on: the tint at its strongest over the surface. */
const over = (t: Rgb, surface: Rgb): Rgb => t.map((v, i) => v * TINT_ALPHA + surface[i] * (1 - TINT_ALPHA)) as Rgb

// The dark tokens: --bg-floor (call panel), --bg-raised (phone sheet), --text-3.
const FLOOR: Rgb = [17, 18, 20]
const SHEET: Rgb = [30, 32, 36]
const INK: Rgb = [171, 177, 184]

describe('the main colour of a cover', () => {
  it('is the most common one, not the average of everything', () => {
    expect(coverTint(pixels([60, [176, 64, 42]], [40, [20, 90, 200]]))).toEqual([176, 64, 42])
  })
  it('ignores transparent pixels', () => {
    expect(coverTint(pixels([90, [0, 255, 0], 0], [10, [176, 64, 42]]))).toEqual([176, 64, 42])
  })
  it('is nothing for a near-black cover, or for no pixels', () => {
    expect(coverTint(pixels([100, [10, 10, 10]]))).toBeNull()
    expect(coverTint(pixels([100, [34, 34, 34]]))).toBeNull()
    expect(coverTint(new Uint8ClampedArray(0))).toBeNull()
  })
})

describe('the contrast cap', () => {
  const bright: [string, Rgb][] = [['white', [255, 255, 255]], ['yellow', [255, 255, 0]], ['cyan', [0, 255, 255]]]
  for (const [name, rgb] of bright) {
    for (const [where, surface] of [['the call panel', FLOOR], ['the phone sheet', SHEET]] as const) {
      it(`keeps text at 4.5:1 for a ${name} cover on ${where}`, () => {
        const t = capTint(rgb, surface, INK)!
        expect(t).not.toBeNull()
        expect(contrast(INK, over(t, surface))).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
  it('leaves a colour that already reads alone', () => {
    expect(capTint([176, 64, 42], FLOOR, INK)).toEqual([176, 64, 42])
  })
  it('works on a light theme, where a dark cover is the risk', () => {
    const surface: Rgb = [227, 229, 232], ink: Rgb = [83, 85, 92]
    const t = capTint([60, 20, 90], surface, ink)!
    expect(contrast(ink, over(t, surface))).toBeGreaterThanOrEqual(4.5)
  })
  it('gives no tint when the surface itself does not reach 4.5:1', () => {
    expect(capTint([255, 0, 0], [100, 100, 100], [120, 120, 120])).toBeNull()
  })
})

describe('the cap covers the Listening button too', () => {
  // --accent-text on the accent at .16, which lies over the wash.
  const pill = { ink: [91, 195, 243] as Rgb, fill: [56, 182, 241] as Rgb, alpha: 0.16 }
  const on = (under: Rgb): Rgb => pill.fill.map((v, i) => v * pill.alpha + under[i] * (1 - pill.alpha)) as Rgb
  for (const [name, rgb] of [['white', [255, 255, 255]], ['yellow', [255, 255, 0]], ['cyan', [0, 255, 255]]] as [string, Rgb][]) {
    for (const [where, surface] of [['the call panel', FLOOR], ['the phone sheet', SHEET]] as const) {
      it(`reads at 4.5:1 with a ${name} cover on ${where}`, () => {
        const t = capTint(rgb, surface, INK, pill)!
        expect(contrast(pill.ink, on(over(t, surface)))).toBeGreaterThanOrEqual(4.5)
        expect(contrast(INK, over(t, surface))).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
  it('does not take the wash away for a button that was already below 4.5:1 without it', () => {
    const weak = { ink: [60, 70, 80] as Rgb, fill: [56, 182, 241] as Rgb, alpha: 0.16 }
    expect(capTint([176, 64, 42], FLOOR, INK, weak)).toEqual([176, 64, 42])
  })
  it('is what the composable asks for', () => {
    expect(use).toMatch(/--accent-text/)
    expect(use).toMatch(/--accent-rgb/)
  })
})

describe('colours as the tokens write them', () => {
  it('reads hex and rgb(), and nothing it cannot see through', () => {
    expect(parseColor(' #abb1b8')).toEqual([171, 177, 184])
    expect(parseColor('rgb(30, 32, 36)')).toEqual([30, 32, 36])
    expect(parseColor('rgba(0, 0, 0, 0)')).toBeNull()
    expect(parseColor('')).toBeNull()
  })
  it('draws .18 at the top and nothing at the bottom', () => {
    expect(tintImage([1, 2, 3])).toBe('linear-gradient(180deg, rgba(1, 2, 3, 0.18) 0, rgba(1, 2, 3, 0.07) 61%, rgba(1, 2, 3, 0) 100%)')
  })
})

describe('the cover is read once, and safely', () => {
  it('follows the picture only, asks for CORS and survives a tainted canvas', () => {
    expect(use).toMatch(/crossOrigin = 'anonymous'/)
    expect(use).toMatch(/onerror/)
    expect(use).toMatch(/try \{[\s\S]*getImageData[\s\S]*\} catch/)
    expect(use).toMatch(/seen\.(get|has)\(/)
    expect(use).toMatch(/observer\?\.disconnect\(\)/)
  })
  it('is read for the playing song (CoverWash draws it, coverWash.test.ts)', () => {
    expect(card).toMatch(/useCoverTint\(coverSrc,/)
  })
})

describe('the count in the Up next tab', () => {
  it('is what a screen reader hears, and nothing changes at 0 or without one', () => {
    expect(tabName('Up next', 6, 'song')).toBe('Up next, 6 songs')
    expect(tabName('Up next', 1, 'song')).toBe('Up next, 1 song')
    expect(tabName('Up next', 0, 'song')).toBeUndefined()
    expect(tabName('History', undefined)).toBeUndefined()
  })
  it('re-measures on a changed width only, never on the first sighting', () => {
    const seen = new Map<object, number>()
    const a = {}
    expect(widthsChanged(seen, [{ target: a, width: 80 }])).toBe(false)
    expect(widthsChanged(seen, [{ target: a, width: 80 }])).toBe(false)
    expect(widthsChanged(seen, [{ target: a, width: 88 }])).toBe(true)
  })
  it('draws it with the digit spring, hidden from the reader, and lets the observer go', () => {
    expect(tabsVue).toMatch(/count\?: number/)
    expect(tabsVue).toMatch(/v-if="t\.count"[^>]*aria-hidden="true"/)
    expect(tabsVue).toMatch(/<RollingNumber :value="t\.count" :spring="PALETTE\.digit"/)
    expect(tabsVue).toMatch(/:aria-label="tabName\(t\.label, t\.count, t\.countNoun\)"/)
    expect(tabsVue).toMatch(/new ResizeObserver/)
    expect(tabsVue).toMatch(/onBeforeUnmount\([\s\S]*?disconnect\(\)/)
    expect(card).toMatch(/count: queued\.value, countNoun: 'song'/)
  })
})
