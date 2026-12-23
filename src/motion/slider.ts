/**
 * The slider thumb's numbers (owner's pick, 2026-12-13): a circle at rest
 * that opens into a pill holding the value while it is held, with the track
 * stopping a small gap short of it on both sides. SpringSlider only applies
 * these; they live here so they can be tested without a DOM.
 *
 * All lengths are layout pixels along the track, from its left end.
 */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * The thumb's centre. The value's own spot is on the circle's travel, which
 * runs inside the track; a pill wider than the circle keeps that centre in
 * the middle and grows inward at the ends, so it never leaves the track.
 */
export function thumbCentre(track: number, p: number, circle: number, thumb: number): number {
  const spot = circle / 2 + p * (track - circle)
  return clamp(spot, thumb / 2, Math.max(thumb / 2, track - thumb / 2))
}

/**
 * The two parts of the track. Each is a full-width bar slid along on a
 * transform, so its round end stays round and the gap stays the same at any
 * value: the fill ends `gap` before the thumb's left edge, the rest starts
 * `gap` after its right edge. `half` is half the thumb's drawn width.
 */
export function trackEnds(track: number, centre: number, half: number, gap: number): { fill: number; rest: number } {
  return { fill: centre - half - gap - track, rest: centre + half + gap }
}

/**
 * Pressing on the thumb keeps the value it holds: the pointer's distance from
 * the centre is kept for the whole drag. A press on the track away from the
 * thumb (more than `slop` past the circle) jumps the value to the pointer.
 */
export function grabOffset(x: number, centre: number, circle: number, slop = 6): number {
  const d = x - centre
  return Math.abs(d) <= circle / 2 + slop ? d : 0
}

const decimals = (step: number) => (String(step).split('.')[1] ?? '').length

/** The value under the pointer, on the circle's travel, snapped to the step and kept in range. */
export function valueAt(x: number, offset: number, track: number, circle: number, min: number, max: number, step: number): number {
  if (!(max > min) || !(step > 0)) return min
  const travel = Math.max(1, track - circle)
  const p = clamp((x - offset - circle / 2) / travel, 0, 1)
  const n = Math.min(Math.round((p * (max - min)) / step), Math.floor((max - min) / step + 1e-9))
  return Number((min + n * step).toFixed(decimals(step)))
}

/** Every stop of a short range (to find the widest label), or just the ends of a long one. */
export function stepValues(min: number, max: number, step: number, limit = 60): number[] {
  const n = Math.floor((max - min) / step + 1e-9)
  if (!(n >= 0) || n > limit) return [min, max]
  return Array.from({ length: n + 1 }, (_, i) => Number((min + i * step).toFixed(decimals(step))))
}

export type Wheel = { key: string; ch: string; digit: number | null }

/**
 * A value's text as wheels: digits roll, everything else stays put. Keys
 * count from the right, so place values line up across a change — 9:59 →
 * 10:00 keeps the colon still and adds a wheel on the left — and a key says
 * whether the place is a digit, so a letter never turns into a wheel in place.
 */
export function wheelsOf(text: string): Wheel[] {
  const chars = Array.from(text)
  return chars.map((ch, i) => {
    const place = chars.length - 1 - i
    const digit = /\d/.test(ch) ? Number(ch) : null
    return { key: `${place}${digit === null ? 's' : 'd'}`, ch, digit }
  })
}

/** A time said the way a person would: "1 minute 5 seconds", "1 hour". */
export function spokenClock(sec: number): string {
  const t = Math.max(0, Math.floor(sec))
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60
  const say = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  const parts = [h ? say(h, 'hour') : '', m ? say(m, 'minute') : '', s || (!h && !m) ? say(s, 'second') : '']
  return parts.filter(Boolean).join(' ')
}
