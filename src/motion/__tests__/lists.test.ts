import { describe, it, expect } from 'vitest'
import { staggerDelays, flipDeltas, digitTargets, closeUpSpring } from '../lists'
import { PALETTE } from '../springs'

describe('staggerDelays', () => {
  it('spaces rows 33ms apart', () => {
    expect(staggerDelays(5)).toEqual([0, 33, 66, 99, 132])
  })

  // Past ten rows the gap shrinks so a long menu still unfolds in about the
  // same time as a short one (the context-menu reference does the same).
  it('tightens the gap for long lists', () => {
    expect(staggerDelays(40)[1]).toBeCloseTo(33 * Math.sqrt(10 / 40))
    expect(staggerDelays(10)[1]).toBe(33)
  })

  it('returns nothing for an empty list', () => {
    expect(staggerDelays(0)).toEqual([])
  })
})

describe('flipDeltas', () => {
  it('measures how far each item jumped, so it can be played back', () => {
    expect(flipDeltas(
      [{ left: 0, top: 50, width: 10, height: 10 }, { left: 40, top: 0, width: 10, height: 10 }],
      [{ left: 0, top: 20, width: 10, height: 10 }, { left: 10, top: 0, width: 10, height: 10 }],
    )).toEqual([{ dx: 0, dy: 30 }, { dx: 30, dy: 0 }])
  })
})

describe('digitTargets', () => {
  it('handles growth and shrink', () => {
    expect(digitTargets(9)).toEqual([9])
    expect(digitTargets(10)).toEqual([1, 0])
    expect(digitTargets(1000)).toEqual([1, 0, 0, 0])
    expect(digitTargets(99.6)).toEqual([1, 0, 0])
    expect(digitTargets(-3)).toEqual([0])
  })

  it('never yields NaN for junk input', () => {
    expect(digitTargets(Number.NaN)).toEqual([0])
    expect(digitTargets(Infinity)).toEqual([0])
  })
})

describe('closeUpSpring', () => {
  // M-08: the rows below a deleted message close the gap with a visible bob;
  // a run of deletions (a moderator cleaning up) settles flat instead (my pick,
  // from the card's own caveat).
  it('bobs on the close-up spring for a single deletion', () => {
    expect(closeUpSpring(null, 1000)).toBe(PALETTE.closeUp)
    expect(closeUpSpring(500, 1000)).toBe(PALETTE.closeUp)
  })
  it('goes flat when another deletion came within 300ms', () => {
    expect(closeUpSpring(800, 1000)).toBe(PALETTE.highlight)
  })
})
