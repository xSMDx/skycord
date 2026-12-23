/**
 * The settings page switch (owner-approved N-09), shared by User Settings and
 * Server Settings. The old page leaves the flow where it stood and fades into
 * a 5px blur in 150ms, so the new page lays out at once instead of waiting
 * (no `mode="out-in"`); the new page slides 12px in from the direction you
 * moved down or up the nav and comes into focus over 300ms, 60ms behind.
 * Both go through tweenAnimate, so the Motion and Blur switches apply.
 */
import { tweenAnimate } from './dom'

export const PAGE_OUT = { duration: 150, easing: 'cubic-bezier(0, 0, .58, 1)' }
export const PAGE_IN = { duration: 300, delay: 60, easing: 'cubic-bezier(.25, .1, .35, 1)' }

/** +1 moving down the nav, -1 moving up, 0 for the same page or one it does not list. */
export const travelDirection = (order: readonly string[], from: string, to: string): -1 | 0 | 1 => {
  const a = order.indexOf(from)
  const b = order.indexOf(to)
  if (a < 0 || b < 0 || a === b) return 0
  return b > a ? 1 : -1
}

/** Its offset parent must be the scrolling pane (position: relative). */
export function pageOut(el: HTMLElement): Animation {
  const { offsetTop, offsetLeft, offsetWidth } = el
  Object.assign(el.style, {
    position: 'absolute', top: `${offsetTop}px`, left: `${offsetLeft}px`, width: `${offsetWidth}px`, pointerEvents: 'none',
  })
  return tweenAnimate(el, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(5px)' }], { ...PAGE_OUT, fill: 'forwards' })
}

export function pageIn(el: HTMLElement, dir: -1 | 0 | 1): Animation {
  return tweenAnimate(el, [
    { opacity: 0, transform: `translateX(${12 * dir}px)`, filter: 'blur(5px)' },
    { opacity: 1, transform: 'none', filter: 'blur(0px)' },
  ], { ...PAGE_IN, fill: 'backwards' })
}
