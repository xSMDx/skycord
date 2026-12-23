/**
 * The spring palette and the maths that turns a spring into a curve.
 *
 * The values are the owner's measured taste: every spring here was approved on
 * a working preview during the 2026-12 motion review (the evidence lives in the
 * review folder's feedback-log.md). Pick one by role; adding a value is a
 * design decision, not a refactor.
 *
 * Springs are Motion-style: stiffness, damping, mass (1 unless given).
 */
import palette from './palette.json'

export type Spring = { stiffness: number; damping: number; mass?: number }
export type PaletteName = keyof typeof palette

export const PALETTE: Record<PaletteName, Spring> = palette

/** Damping ratio: < 1 overshoots, 1 settles fastest without overshoot, > 1 creeps. */
export const zeta = ({ stiffness, damping, mass = 1 }: Spring): number =>
  damping / (2 * Math.sqrt(stiffness * mass))

/**
 * The spring's step response from 0 to 1, sampled into 65 points over its
 * settle time (the envelope falling below 1/500, capped at 3s). `easing` is
 * the same curve as a CSS `linear()` function, so a CSS transition of
 * `durationMs` with it moves exactly like the JS spring from rest.
 */
export function springCurve(s: Spring): { durationMs: number; points: number[]; easing: string } {
  const mass = s.mass ?? 1
  const w0 = Math.sqrt(s.stiffness / mass)
  const z = zeta(s)
  let T: number
  if (z < 0.999) T = Math.log(500) / (z * w0)
  else if (z <= 1.001) T = 9 / w0
  else T = Math.log(500) / (w0 * (z - Math.sqrt(z * z - 1)))
  T = Math.min(T, 3)

  const x = (t: number): number => {
    if (z < 0.999) {
      const wd = w0 * Math.sqrt(1 - z * z)
      return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t))
    }
    if (z <= 1.001) return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
    const wd = w0 * Math.sqrt(z * z - 1)
    return 1 - Math.exp(-z * w0 * t) * (Math.cosh(wd * t) + (z * w0 / wd) * Math.sinh(wd * t))
  }

  const points = Array.from({ length: 65 }, (_, i) => (i === 64 ? 1 : x((i / 64) * T)))
  return {
    durationMs: Math.round(T * 1000),
    points,
    easing: `linear(${points.map(v => +v.toFixed(4)).join(', ')})`,
  }
}
