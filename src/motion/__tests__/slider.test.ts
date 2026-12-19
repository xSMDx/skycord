import { describe, it, expect } from 'vitest'
import { thumbCentre, trackEnds, grabOffset, valueAt, stepValues, wheelsOf, spokenClock } from '../slider'

// The slider thumb (owner-approved 2026-12-13): a circle at rest that opens
// into a pill holding the value while it is held. These are the numbers the
// component draws with; the component only applies them.

describe('thumbCentre', () => {
  it('runs the circle from one end of the track to the other, inside it', () => {
    expect(thumbCentre(200, 0, 16, 16)).toBe(8)
    expect(thumbCentre(200, 1, 16, 16)).toBe(192)
    expect(thumbCentre(200, 0.5, 16, 16)).toBe(100)
  })
  it('keeps the value spot when the pill opens in the middle', () => {
    expect(thumbCentre(200, 0.5, 16, 48)).toBe(100)
  })
  it('grows the pill inward at the ends, so it never leaves the track', () => {
    expect(thumbCentre(200, 0, 16, 48)).toBe(24)
    expect(thumbCentre(200, 1, 16, 48)).toBe(176)
  })
})

describe('trackEnds', () => {
  it('stops the fill and starts the rest a gap away from the thumb edges', () => {
    // A thumb 16 wide centred at 100 on a 200 track, gap 3: the fill's right
    // end sits at 89, the rest's left end at 111. Each part is a full-width
    // bar slid along, so the fill moves by 89 - 200 and the rest by 111.
    expect(trackEnds(200, 100, 8, 3)).toEqual({ fill: -111, rest: 111 })
  })
  it('hides the fill under the start when the thumb sits at the start', () => {
    const { fill } = trackEnds(200, 8, 8, 3)
    expect(fill + 200).toBeLessThanOrEqual(0)
  })
})

describe('grabOffset', () => {
  it('keeps the value it grabbed when you press off-centre on the thumb', () => {
    expect(grabOffset(105, 100, 16)).toBe(5)
    expect(grabOffset(94, 100, 16)).toBe(-6)
  })
  it('jumps to the pointer when you press the track away from the thumb', () => {
    expect(grabOffset(160, 100, 16)).toBe(0)
  })
})

describe('valueAt', () => {
  it('maps the pointer along the circle travel and snaps to the step', () => {
    expect(valueAt(8, 0, 200, 16, 0, 100, 1)).toBe(0)
    expect(valueAt(192, 0, 200, 16, 0, 100, 1)).toBe(100)
    expect(valueAt(100, 0, 200, 16, 0, 200, 1)).toBe(100)
    expect(valueAt(100, 0, 200, 16, 8, 96, 8)).toBe(56)
  })
  it('clamps beyond the ends', () => {
    expect(valueAt(-40, 0, 200, 16, 0, 100, 1)).toBe(0)
    expect(valueAt(400, 0, 200, 16, 0, 100, 1)).toBe(100)
  })
  it('subtracts the grab offset so the value does not jump', () => {
    expect(valueAt(105, 5, 200, 16, 0, 200, 1)).toBe(100)
  })
  it('returns clean decimals for a fractional step', () => {
    expect(valueAt(100, 0, 200, 16, 0, 1, 0.01)).toBe(0.5)
    expect(String(valueAt(63.2, 0, 200, 16, 0, 1, 0.01))).toBe('0.3')
  })
  it('never passes a max that is off the step grid', () => {
    expect(valueAt(192, 0, 200, 16, 0, 10, 3)).toBe(9)
  })
})

describe('stepValues', () => {
  it('lists every stop of a short range, for the widest label', () => {
    expect(stepValues(0, 3, 1)).toEqual([0, 1, 2, 3])
    expect(stepValues(8, 96, 8)).toHaveLength(12)
  })
  it('falls back to the ends for a long range', () => {
    expect(stepValues(0, 3900, 1)).toEqual([0, 3900])
  })
})

describe('wheelsOf', () => {
  it('rolls digits and keeps the other characters, keyed from the right', () => {
    expect(wheelsOf('150%')).toEqual([
      { key: '3d', ch: '1', digit: 1 },
      { key: '2d', ch: '5', digit: 5 },
      { key: '1d', ch: '0', digit: 0 },
      { key: '0s', ch: '%', digit: null },
    ])
  })
  it('lines place values up, so 9:59 → 10:00 keeps the colon still', () => {
    const a = wheelsOf('9:59').map(w => w.key)
    const b = wheelsOf('10:00').map(w => w.key)
    expect(a).toEqual(['3d', '2s', '1d', '0d'])
    expect(b).toEqual(['4d', '3d', '2s', '1d', '0d'])
  })
})

describe('spokenClock', () => {
  it('says a time the way a person would', () => {
    expect(spokenClock(0)).toBe('0 seconds')
    expect(spokenClock(65)).toBe('1 minute 5 seconds')
    expect(spokenClock(3723)).toBe('1 hour 2 minutes 3 seconds')
    expect(spokenClock(3600)).toBe('1 hour')
    expect(spokenClock(480)).toBe('8 minutes')
  })
})
