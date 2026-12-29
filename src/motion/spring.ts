/**
 * A spring over one or more numbers that keeps its velocity when retargeted.
 *
 * CSS transitions restart from rest when interrupted, which is why anything
 * the pointer drives continuously (the shared highlight, sliders, rolling
 * digits, a press released mid-dip) runs here instead. Integration is
 * semi-implicit Euler in substeps of at most 1/240s; a frame gap is capped at
 * 50ms so a stalled tab doesn't fling the value.
 */
import type { Spring } from './springs'
import { motionMode, type MotionMode } from './mode'

type Value = number | number[]
type Schedule = (cb: (now: number) => void) => unknown

export type SpringHandle = {
  /** A velocity, in units per second (one per value), takes the place of the spring's own: a finger's throw. */
  to(target: Value, velocity?: Value): Promise<void>
  jump(target: Value): void
  stop(): void
  readonly value: Value
}

const defaultSchedule: Schedule = cb =>
  (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(() => cb(performance.now()), 16))

export function createSpring(
  spring: Spring,
  apply: (v: Value) => void,
  initial: Value,
  opts: { restDelta?: number; schedule?: Schedule; mode?: () => MotionMode } = {},
): SpringHandle {
  const { stiffness, damping, mass = 1 } = spring
  const restDelta = opts.restDelta ?? 0.01
  const schedule = opts.schedule ?? defaultSchedule
  const mode = opts.mode ?? motionMode
  const scalar = !Array.isArray(initial)

  let x = ([] as number[]).concat(initial)
  let v = x.map(() => 0)
  let target = x.slice()
  let running = false
  let stopped = false
  let last = 0
  let waiters: (() => void)[] = []

  const emit = () => apply(scalar ? x[0] : x.slice())
  const settle = () => {
    x = target.slice(); v = v.map(() => 0); emit()
    running = false
    waiters.splice(0).forEach(r => r())
  }

  const frame = (now: number) => {
    if (stopped) { running = false; return }
    const m = mode()
    if (m.snap) { settle(); return }
    const dt = Math.min(0.05, (now - last) / 1000) / m.timeScale
    last = now
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)))
    const h = dt / steps
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < x.length; i++) {
        v[i] += ((-stiffness * (x[i] - target[i]) - damping * v[i]) / mass) * h
        x[i] += v[i] * h
      }
    }
    const moving = x.some((xi, i) => Math.abs(xi - target[i]) > restDelta || Math.abs(v[i]) > restDelta * 10)
    if (!moving) { settle(); return }
    emit()
    schedule(frame)
  }

  return {
    to(t, velocity) {
      target = ([] as number[]).concat(t)
      stopped = false
      // Without one the spring keeps what it has. The frames run on scaled time,
      // so the speed is scaled with it: on screen it stays the finger's.
      if (velocity !== undefined) {
        const { timeScale } = mode()
        v = ([] as number[]).concat(velocity).map(n => n * timeScale)
      }
      const done = new Promise<void>(r => waiters.push(r))
      if (mode().snap) { settle(); return done }
      if (!running) { running = true; last = performance.now(); schedule(frame) }
      return done
    },
    jump(t) {
      x = ([] as number[]).concat(t); target = x.slice(); v = v.map(() => 0); emit()
    },
    stop() { stopped = true },
    get value() { return scalar ? x[0] : x.slice() },
  }
}
