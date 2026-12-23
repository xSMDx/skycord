/**
 * Thin adapters from the motion maths to the Web Animations API. Every helper
 * goes through the same two switches: motionMode() (Reduced halves time, Off
 * or the OS preference snaps without travel) and blurOn() (Light performance
 * drops blur).
 */
import { springCurve, PALETTE, type Spring } from './springs'
import { motionMode } from './mode'
import { blurOn } from './blur'
import { staggerDelays } from './lists'

/** Content coming in (rows, panels, pages): the approved arrival tween. */
export const EASE_CONTENT = 'cubic-bezier(.215,.61,.355,1)'

const TRAVEL = new Set(['transform', 'translate', 'scale', 'rotate'])
const BLUR = new Set(['filter', 'backdropFilter'])
const without = (kf: Keyframe[], keys: Set<string>): Keyframe[] =>
  kf.map(k => Object.fromEntries(Object.entries(k).filter(([p]) => !keys.has(p))) as Keyframe)

const prepare = (kf: Keyframe[], snap: boolean): Keyframe[] => {
  let out = blurOn() ? kf : without(kf, BLUR)
  if (snap) out = without(out, TRAVEL)
  return out
}

/** Animate on a palette spring: its settle time on its sampled curve. */
export function springAnimate(el: Element, keyframes: Keyframe[], spring: Spring, opts: KeyframeAnimationOptions = {}): Animation {
  const m = motionMode()
  const kf = prepare(keyframes, m.snap)
  if (m.snap) return el.animate(kf, { fill: 'both', ...opts, duration: 1, delay: 0, easing: 'linear' })
  const c = springCurve(spring)
  return el.animate(kf, { fill: 'both', ...opts, duration: c.durationMs * m.timeScale, delay: Number(opts.delay ?? 0) * m.timeScale, easing: c.easing })
}

/** Animate on a fixed tween (ms at full speed), through the same switches. */
export function tweenAnimate(el: Element, keyframes: Keyframe[], opts: { duration: number; easing?: string; delay?: number; fill?: FillMode }): Animation {
  const m = motionMode()
  const kf = prepare(keyframes, m.snap)
  if (m.snap) return el.animate(kf, { duration: 1, fill: opts.fill ?? 'both' })
  return el.animate(kf, {
    duration: opts.duration * m.timeScale,
    delay: (opts.delay ?? 0) * m.timeScale,
    easing: opts.easing ?? EASE_CONTENT,
    fill: opts.fill ?? 'both',
  })
}

/** Rows unfolding one after another: x 8px + blur 4px → clear, 300ms, 33ms apart. */
export function staggerIn(rows: Element[], opts: { x?: number; blur?: number; duration?: number; delay?: number } = {}): Animation[] {
  const { x = 8, blur = 4, duration = 300, delay = 0 } = opts
  const delays = staggerDelays(rows.length)
  return rows.map((r, i) => tweenAnimate(r, [
    { opacity: 0, transform: `translateX(${x}px)`, filter: `blur(${blur}px)` },
    { opacity: 1, transform: 'none', filter: 'blur(0px)' },
  ], { duration, delay: delay + delays[i], easing: EASE_CONTENT }))
}

type RectLike = { left: number; top: number; width: number; height: number; right: number; bottom: number }

/**
 * Grow a surface out of the element that opened it (settings from the gear,
 * the image viewer from its thumbnail), or shrink it back with `reverse`.
 * A trigger that is gone or off screen falls back to a 150ms fade.
 */
export function growFrom(
  el: HTMLElement,
  trigger: Element | RectLike,
  opts: { spring?: Spring; reverse?: boolean; fromRadius?: string; toRadius?: string } = {},
): Animation {
  const { spring = PALETTE.grow, reverse = false, fromRadius = '50%', toRadius = '12px' } = opts
  const a: RectLike = 'getBoundingClientRect' in trigger ? trigger.getBoundingClientRect() : trigger
  const vw = typeof innerWidth === 'number' ? innerWidth : Infinity
  const vh = typeof innerHeight === 'number' ? innerHeight : Infinity
  const gone = a.width === 0 || a.height === 0 || a.right < 0 || a.bottom < 0 || a.left > vw || a.top > vh
  if (gone) return tweenAnimate(el, reverse ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease' })
  const b = el.getBoundingClientRect()
  el.style.transformOrigin = '0 0'
  const kf: Keyframe[] = [
    { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${+(a.width / b.width).toFixed(4)}, ${+(a.height / b.height).toFixed(4)})`, borderRadius: fromRadius },
    { transform: 'none', borderRadius: toRadius },
  ]
  return springAnimate(el, reverse ? kf.reverse() : kf, spring)
}

/**
 * Height and width glides: layout animation, allowed only in the places the
 * owner approved (glideAllowList.test.ts). Every glide hands the size back to
 * CSS when it finishes, so the class it animated towards holds the end state
 * and content can still grow afterwards. (Keeping a closing glide filled
 * pinned a fold that opened 0 → 0 shut, hiding what appeared in it later.)
 */
type GlideOpts = { duration: number; easing: string; delay?: number }
function glide(prop: 'height' | 'width', el: HTMLElement, from: number, to: number, opts: GlideOpts): Animation {
  const a = tweenAnimate(el, [{ [prop]: `${from}px` }, { [prop]: `${to}px` }], { duration: opts.duration, easing: opts.easing, delay: opts.delay, fill: 'forwards' })
  a.finished.then(() => a.cancel(), () => {})
  return a
}
export const glideHeight = (el: HTMLElement, from: number, to: number, opts: GlideOpts) => glide('height', el, from, to, opts)
export const glideWidth = (el: HTMLElement, from: number, to: number, opts: GlideOpts) => glide('width', el, from, to, opts)
