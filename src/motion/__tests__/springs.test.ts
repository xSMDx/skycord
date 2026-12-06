import { describe, it, expect } from 'vitest'
import { PALETTE, zeta, springCurve } from '../springs'

// The palette is the owner's measured taste (three review passes, 2026-12).
// These values were approved on working previews; changing one is a design
// decision, not a refactor, so the test pins them.
describe('spring palette', () => {
  it('holds the approved palette', () => {
    expect(PALETTE.highlight).toEqual({ stiffness: 500, damping: 40 })
    expect(PALETTE.digit).toEqual({ stiffness: 200, damping: 20, mass: 0.4 })
    expect(Object.keys(PALETTE)).toEqual(expect.arrayContaining([
      'highlight', 'press', 'tooltip', 'toast', 'switch', 'tabs', 'grow', 'page', 'slide', 'closeUp', 'digit',
      'dialog', 'badge', 'slider', 'lift', 'expressive', 'callTile', 'sheet', 'house', 'floatRise', 'viewer', 'railPress',
    ]))
  })

  it('reads damping ratio from stiffness, damping and mass', () => {
    expect(zeta({ stiffness: 100, damping: 20 })).toBeCloseTo(1)
    expect(zeta(PALETTE.highlight)).toBeCloseTo(0.894, 3)
    expect(zeta(PALETTE.digit)).toBeCloseTo(1.118, 3)
  })
})

describe('springCurve', () => {
  it('starts at 0 and ends exactly at 1', () => {
    for (const s of Object.values(PALETTE)) {
      const c = springCurve(s)
      expect(c.points).toHaveLength(65)
      expect(c.points[0]).toBe(0)
      expect(c.points.at(-1)).toBe(1)
    }
  })

  // An underdamped spring overshoots by exp(-πζ/√(1-ζ²)). The curve ends once
  // it is within 1/500 of rest, so an overshoot smaller than that (page, ζ .93,
  // ~0.03%) never shows; anything larger must.
  it('shows overshoot exactly when it is larger than the settle threshold', () => {
    for (const s of Object.values(PALETTE)) {
      const z = zeta(s)
      const overshoot = z < 1 ? Math.exp(-Math.PI * z / Math.sqrt(1 - z * z)) : 0
      const peak = Math.max(...springCurve(s).points)
      if (overshoot > 1 / 500) expect(peak).toBeGreaterThan(1)
      else expect(peak).toBeLessThanOrEqual(1 + 1 / 500)
    }
  })

  it('settles where the review page settled', () => {
    expect(springCurve(PALETTE.highlight).durationMs).toBe(311)
    expect(springCurve(PALETTE.press).durationMs).toBe(414)
    expect(springCurve(PALETTE.badge).durationMs).toBe(311)
  })

  it('writes a CSS linear() easing from the same points', () => {
    const c = springCurve(PALETTE.press)
    expect(c.easing.startsWith('linear(0, ')).toBe(true)
    expect(c.easing.endsWith(', 1)')).toBe(true)
    expect(c.easing.split(',')).toHaveLength(65)
  })
})
