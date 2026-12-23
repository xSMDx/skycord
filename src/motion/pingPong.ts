/**
 * Long titles that move (owner's request: "add ping pong animations for the
 * titles and sub titles that are too long on hover and on mobile the same thing
 * but every 30 sec it plays").
 *
 * The values are the lead's pick, flagged to the owner (my pick): linear travel
 * at 40 px/s, 600 ms held at each end, a 12 px fade at both edges while moving.
 * Speed, hold and fade are CSS custom properties on the text (`--pp-speed`,
 * `--pp-hold`, `--pp-fade`) with these as the defaults.
 *
 * The top of this file is arithmetic, unit-tested. The bottom is the shared
 * round scheduler (one timer for every row that plays on its own) and the
 * shared observers (one IntersectionObserver, one ResizeObserver).
 */

/** Travel speed, px per second. */
export const SPEED = 40
/** Held still at each end, ms. */
export const HOLD_MS = 600
/** Edge fade while moving, px. */
export const FADE_PX = 12
/** Without hover: one round trip this often per overflowing text, ms. */
export const PERIOD_MS = 30000
/** Easing back to the start when the pointer leaves, ms (the --dur-3 step). */
export const EASE_BACK_MS = 240

import type { MotionMode } from './mode'

export interface Tuning { speed: number; hold: number; fade: number }

const positive = (raw: string, fallback: number, allowZero = false): number => {
  const n = parseFloat(raw)
  return Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) ? n : fallback
}

/** The tuning, from the CSS custom properties on the text. Anything unusable falls back to the default. */
export const tuningFrom = (get: (name: string) => string): Tuning => ({
  speed: positive(get('--pp-speed'), SPEED),
  hold: positive(get('--pp-hold'), HOLD_MS, true),
  fade: positive(get('--pp-fade'), FADE_PX, true),
})

/** Titles travel only at the Full setting with no OS request to reduce motion (owner ruling R31): Reduced does not travel. */
export const travelAllowed = (m: MotionMode): boolean => !m.snap && m.timeScale === 1

/** Hover and keyboard focus are separate reasons to play; a mouse click's focus is not one (the caller filters it). */
export const playsOn = (hovered: boolean, keyboardFocused: boolean): boolean => hovered || keyboardFocused

/** Visual left and right fade, per keyframe offset. Reading "lead" is the side text leaves by, "trail" the side it comes from. */
export interface Fades { offsets: number[]; left: number[]; right: number[] }
const sides = (offsets: number[], lead: number[], trail: number[], rtl: boolean): Fades =>
  rtl ? { offsets, left: trail, right: lead } : { offsets, left: lead, right: trail }

/**
 * The fades of one round trip (`offs`: start, leave start, reach end, leave end, back): an edge fades
 * whenever it hides text, so only the trailing one at the start hold, both while travelling, only the
 * leading one at the end hold. A fade grows or goes over the first or last `fade` px of travel.
 */
export const edgeFades = (fade: number, rtl: boolean, offs: readonly number[], distance: number): Fades => {
  const [o0, a, b, c, o4] = offs
  const share = distance > 0 ? Math.min(fade / distance, 0.5) : 0.5
  const out = (b - a) * share
  const home = (o4 - c) * share
  const F = fade
  return sides(
    [o0, a, a + out, Math.max(a + out, b - out), b, c, c + home, Math.max(c + home, o4 - home), o4],
    [0, 0, F, F, F, F, F, F, 0],
    [F, F, F, F, 0, 0, F, F, F],
    rtl,
  )
}

/** The fades while the text eases home from wherever it is: both stay until near the end, then only the trailing one. */
export const easeBackFades = (fade: number, rtl: boolean, left: number, right: number): Fades => {
  const lead = rtl ? right : left
  const trail = rtl ? left : right
  return sides([0, 0.2, 0.8, 1], [lead, fade, fade, 0], [trail, fade, fade, fade], rtl)
}

/** How far the text sticks out of its box, px. A pixel of rounding is not overflow. */
export const overflowOf = (scrollWidth: number, clientWidth: number): number => {
  const d = scrollWidth - clientWidth
  return d > 1 ? d : 0
}

/** Time to cross `distance` px at `speed` px/s, ms. */
export const travelMs = (distance: number, speed: number): number => (distance / speed) * 1000

/** One round trip: hold, travel, hold, travel back. Keyframe offsets for [start, leave start, reach end, leave end, back]. */
export const roundTrip = (distance: number, speed: number, hold: number): { durationMs: number; offsets: [number, number, number, number, number] } => {
  const t = travelMs(distance, speed)
  const total = 2 * (hold + t)
  return { durationMs: total, offsets: [0, hold / total, (hold + t) / total, (2 * hold + t) / total, 1] }
}

/** Where the text travels to: left for left-to-right text, right for right-to-left (its start is on the right). */
export const shiftPx = (distance: number, rtl: boolean): number => (distance === 0 ? 0 : rtl ? distance : -distance)

/** The keyframes of one round trip (the transform; the fades are edgeFades on the same offsets). */
export const roundTripFrames = (distance: number, rtl: boolean, speed: number, hold: number): { frames: Keyframe[]; durationMs: number } => {
  const { durationMs, offsets } = roundTrip(distance, speed, hold)
  const end = `translateX(${shiftPx(distance, rtl)}px)`
  const home = 'translateX(0)'
  const at = [home, home, end, end, home]
  return { durationMs, frames: at.map((transform, i) => ({ transform, offset: offsets[i] })) }
}

const GOLDEN = 0.6180339887498949

/** Where in the period row number `seq` first plays: evenly spread, so rows do not move together. */
export const spreadOffset = (seq: number, period: number): number => (((seq + 1) * GOLDEN) % 1) * period

// ── the round scheduler: one timer for every row ───────────────────────────

export interface RoundEntry {
  /** On screen, overflowing and not already moving. */
  eligible: () => boolean
  play: () => void
}

export interface RoundsOptions {
  period: number
  /** How often the one timer wakes, ms. */
  tick: number
  now: () => number
  /** The page is not visible. */
  hidden: () => boolean
}

export const createRounds = (o: RoundsOptions): { add: (e: RoundEntry) => () => void } => {
  const entries = new Map<number, RoundEntry & { nextAt: number; seq: number }>()
  let timer: ReturnType<typeof setInterval> | null = null
  let seq = 0

  const run = (): void => {
    const now = o.now()
    const hidden = o.hidden()
    for (const e of entries.values()) {
      if (e.nextAt > now) continue
      if (!hidden && e.eligible()) {
        e.nextAt = now + o.period
        e.play()
      } else {
        // Not on screen right now: look again somewhere inside the next period, not all at once.
        e.nextAt = now + spreadOffset(e.seq, o.period)
      }
    }
  }

  return {
    add: entry => {
      const id = seq++
      entries.set(id, { ...entry, seq: id, nextAt: o.now() + spreadOffset(id, o.period) })
      if (!timer) timer = setInterval(run, o.tick)
      return () => {
        entries.delete(id)
        if (!entries.size && timer) { clearInterval(timer); timer = null }
      }
    },
  }
}

// ── the shared host (browser only) ──────────────────────────────────────────

type Box = { onVisible?: (visible: boolean) => void; onResize?: () => void }
const boxes = new WeakMap<Element, Box>()
let io: IntersectionObserver | null = null
let ro: ResizeObserver | null = null
let watched = 0

/** One IntersectionObserver and one ResizeObserver for every text; both go when the last text does. */
export const watchBox = (el: Element, box: Box): (() => void) => {
  if (typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined') return () => {}
  io ??= new IntersectionObserver(list => { for (const r of list) boxes.get(r.target)?.onVisible?.(r.isIntersecting) })
  ro ??= new ResizeObserver(list => { for (const r of list) boxes.get(r.target)?.onResize?.() })
  boxes.set(el, box)
  io.observe(el)
  ro.observe(el)
  watched++
  return () => {
    io?.unobserve(el)
    ro?.unobserve(el)
    boxes.delete(el)
    if (--watched === 0) { io?.disconnect(); ro?.disconnect(); io = null; ro = null }
  }
}

let rounds: ReturnType<typeof createRounds> | null = null
/** The one scheduler for texts that play on their own (no hover). */
export const sharedRounds = (): ReturnType<typeof createRounds> =>
  (rounds ??= createRounds({ period: PERIOD_MS, tick: 1000, now: () => Date.now(), hidden: () => document.hidden }))

let motionWatchers = 0
let motionObs: MutationObserver | null = null
let motionMq: MediaQueryList | null = null
const motionCbs = new Set<() => void>()
const fireMotion = (): void => { motionCbs.forEach(cb => cb()) }

/** Tell me when the app's motion setting (the data-motion attribute) or the OS preference changes. One observer for everyone. */
export const watchMotion = (cb: () => void): (() => void) => {
  if (typeof MutationObserver === 'undefined') return () => {}
  if (!motionWatchers++) {
    motionObs = new MutationObserver(fireMotion)
    motionObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion', 'data-performance'] })
    if (typeof matchMedia === 'function') {
      motionMq = matchMedia('(prefers-reduced-motion: reduce)')
      motionMq.addEventListener?.('change', fireMotion)
    }
  }
  motionCbs.add(cb)
  return () => {
    motionCbs.delete(cb)
    if (!--motionWatchers) {
      motionObs?.disconnect(); motionObs = null
      motionMq?.removeEventListener?.('change', fireMotion); motionMq = null
    }
  }
}

/** A distance under 2 px apart is the same one: a box mid-swap is a pixel wider than its text. */
export const distanceChanged = (was: number, now: number): boolean => Math.abs(now - was) >= 2
