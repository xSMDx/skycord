import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  overflowOf, travelMs, roundTrip, shiftPx, spreadOffset, tuningFrom, createRounds,
  SPEED, HOLD_MS, FADE_PX, PERIOD_MS, travelAllowed, distanceChanged, edgeFades, easeBackFades, playsOn,
} from '../pingPong'

afterEach(() => { vi.useRealTimers() })

describe('the ruled values', () => {
  it('are 40 px/s, a 600 ms hold, a 12 px fade and one round every 30 s', () => {
    expect([SPEED, HOLD_MS, FADE_PX, PERIOD_MS]).toEqual([40, 600, 12, 30000])
  })
  it('are read from the CSS custom properties, falling back to the defaults', () => {
    const get = (m: Record<string, string>) => (name: string) => m[name] ?? ''
    expect(tuningFrom(get({}))).toEqual({ speed: 40, hold: 600, fade: 12 })
    expect(tuningFrom(get({ '--pp-speed': ' 80 ', '--pp-hold': '300', '--pp-fade': '8px' }))).toEqual({ speed: 80, hold: 300, fade: 8 })
    expect(tuningFrom(get({ '--pp-speed': '0', '--pp-hold': 'x', '--pp-fade': '-3px' }))).toEqual({ speed: 40, hold: 600, fade: 12 })
  })
})

describe('overflowOf', () => {
  it('is how far the text sticks out, and 0 when it fits', () => {
    expect(overflowOf(300, 200)).toBe(100)
    expect(overflowOf(200, 200)).toBe(0)
    expect(overflowOf(150, 200)).toBe(0)
  })
  it('ignores a sub-pixel rounding difference', () => {
    expect(overflowOf(201, 200)).toBe(0)
    expect(overflowOf(202, 200)).toBe(2)
  })
})

describe('roundTrip', () => {
  it('travels linearly at the speed and holds at each end', () => {
    expect(travelMs(100, 40)).toBe(2500)
    const r = roundTrip(100, 40, 600)
    expect(r.durationMs).toBe(6200)
    expect(r.offsets[0]).toBe(0)
    expect(r.offsets[1]).toBeCloseTo(600 / 6200)
    expect(r.offsets[2]).toBeCloseTo(3100 / 6200)
    expect(r.offsets[3]).toBeCloseTo(3700 / 6200)
    expect(r.offsets[4]).toBe(1)
  })
  it('a longer title takes longer, at the same speed', () => {
    expect(roundTrip(200, 40, 600).durationMs).toBeGreaterThan(roundTrip(100, 40, 600).durationMs)
  })
})

describe('shiftPx', () => {
  it('goes left for left-to-right text and right for right-to-left text', () => {
    expect(shiftPx(100, false)).toBe(-100)
    expect(shiftPx(100, true)).toBe(100)
    expect(Object.is(shiftPx(0, false), 0)).toBe(true)
  })
})

describe('spreadOffset', () => {
  it('spreads starts evenly inside the period, so rows do not move together', () => {
    const offs = Array.from({ length: 20 }, (_, i) => spreadOffset(i, 30000))
    expect(offs.every(o => o >= 0 && o < 30000)).toBe(true)
    expect(new Set(offs.map(o => Math.round(o))).size).toBe(20)
    const sorted = [...offs].sort((a, b) => a - b)
    const gaps = sorted.slice(1).map((o, i) => o - sorted[i])
    expect(Math.min(...gaps)).toBeGreaterThan(500)
  })
})

describe('createRounds: one timer for every row', () => {
  const mk = () => {
    const rounds = createRounds({ period: 30000, tick: 1000, now: () => Date.now(), hidden: () => false })
    return rounds
  }
  it('starts its one timer with the first row and clears it with the last', () => {
    vi.useFakeTimers()
    const r = mk()
    const a = r.add({ eligible: () => true, play: () => {} })
    const b = r.add({ eligible: () => true, play: () => {} })
    expect(vi.getTimerCount()).toBe(1)
    a(); expect(vi.getTimerCount()).toBe(1)
    b(); expect(vi.getTimerCount()).toBe(0)
  })
  it('plays each row once per period, and not together', () => {
    vi.useFakeTimers()
    const r = mk()
    const plays: number[] = [0, 0, 0]
    const first: (number | null)[] = [null, null, null]
    const offs = [0, 1, 2].map(i => r.add({ eligible: () => true, play: () => { plays[i]++; first[i] ??= Date.now() } }))
    vi.advanceTimersByTime(30000)
    expect(plays).toEqual([1, 1, 1])
    expect(new Set(first).size).toBe(3)
    vi.advanceTimersByTime(30000)
    expect(plays).toEqual([2, 2, 2])
    offs.forEach(o => o())
  })
  it('skips a row that is off screen or whose page is hidden', () => {
    vi.useFakeTimers()
    let hidden = false
    const r = createRounds({ period: 30000, tick: 1000, now: () => Date.now(), hidden: () => hidden })
    let on = false, n = 0
    const off = r.add({ eligible: () => on, play: () => { n++ } })
    vi.advanceTimersByTime(30000)
    expect(n).toBe(0)
    on = true; hidden = true
    vi.advanceTimersByTime(30000)
    expect(n).toBe(0)
    hidden = false
    vi.advanceTimersByTime(30000)
    expect(n).toBeGreaterThanOrEqual(1)
    off()
  })
})

describe('travelAllowed: only at full motion', () => {
  it('is true for Full, false for Reduced (half time), Off and the OS setting', () => {
    expect(travelAllowed({ timeScale: 1, snap: false })).toBe(true)
    expect(travelAllowed({ timeScale: 0.5, snap: false })).toBe(false)
    expect(travelAllowed({ timeScale: 1, snap: true })).toBe(false)
  })
})

describe('edgeFades: every edge that hides text fades while it moves', () => {
  // offsets of one round trip: 0, leave start, reach end, leave end, back
  const offs = [0, 0.1, 0.5, 0.6, 1]
  it('left-to-right: trailing only at the start hold, both while travelling, leading only at the end hold', () => {
    const f = edgeFades(12, false, offs, 120)
    const want = [0, 0.1, 0.14, 0.46, 0.5, 0.6, 0.64, 0.96, 1]
    f.offsets.forEach((o, i) => expect(o).toBeCloseTo(want[i]))
    expect(f.left).toEqual([0, 0, 12, 12, 12, 12, 12, 12, 0])
    expect(f.right).toEqual([12, 12, 12, 12, 0, 0, 12, 12, 12])
  })
  it('right-to-left starts on the other side', () => {
    const l = edgeFades(12, false, offs, 120)
    const r = edgeFades(12, true, offs, 120)
    expect(r.left).toEqual(l.right)
    expect(r.right).toEqual(l.left)
  })
  it('a travel shorter than two fades still keeps its offsets in order', () => {
    const f = edgeFades(12, false, offs, 8)
    expect([...f.offsets].sort((a, b) => a - b)).toEqual(f.offsets)
  })
})

describe('easeBackFades: no hard clip on the way home', () => {
  it('keeps both edges faded until near the end, starting from what is showing', () => {
    const f = easeBackFades(12, false, 12, 0)
    expect(f.left[0]).toBe(12)
    expect(f.right[0]).toBe(0)
    expect(f.left).toEqual([12, 12, 12, 0])
    expect(f.right).toEqual([0, 12, 12, 12])
    expect(easeBackFades(12, true, 0, 12).left).toEqual([0, 12, 12, 12])
    expect(easeBackFades(12, true, 0, 12).right).toEqual([12, 12, 12, 0])
  })
})

describe('playsOn: hover and keyboard focus are separate', () => {
  it('plays while either is true', () => {
    expect(playsOn(true, false)).toBe(true)
    expect(playsOn(false, true)).toBe(true)
    expect(playsOn(false, false)).toBe(false)
  })
})

describe('distanceChanged', () => {
  it('ignores a change under 2 px (a mid-swap box is a pixel wider)', () => {
    expect(distanceChanged(447, 448)).toBe(false)
    expect(distanceChanged(448, 447)).toBe(false)
    expect(distanceChanged(447, 449)).toBe(true)
    expect(distanceChanged(0, 2)).toBe(true)
    expect(distanceChanged(200, 0)).toBe(true)
  })
})
