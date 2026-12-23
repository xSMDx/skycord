import { describe, it, expect, afterEach } from 'vitest'
import { travelDirection, pageOut, pageIn } from '../pages'
import { setMotionSource } from '../mode'
import { setBlurSource } from '../blur'

// Settings page switch (owner-approved N-09). A fake element records what the
// helpers ask the browser for.
type Call = { kf: Keyframe[]; o: KeyframeAnimationOptions }
const fakeEl = (box = { offsetTop: 120, offsetLeft: 40, offsetWidth: 700 }) => {
  const calls: Call[] = []
  const el = {
    ...box,
    style: {} as Record<string, string>,
    animate: (kf: Keyframe[], o: KeyframeAnimationOptions) => { calls.push({ kf, o }); return { finished: Promise.resolve(), cancel() {} } },
  }
  return { el: el as unknown as HTMLElement, calls, style: el.style }
}

afterEach(() => { setMotionSource(() => 'full'); setBlurSource(() => true) })

describe('travelDirection', () => {
  const order = ['account', 'profile', 'appearance', 'voice']
  it('is +1 moving down the nav and -1 moving up', () => {
    expect(travelDirection(order, 'account', 'voice')).toBe(1)
    expect(travelDirection(order, 'voice', 'profile')).toBe(-1)
  })
  it('is 0 for the same page or one the nav does not list', () => {
    expect(travelDirection(order, 'voice', 'voice')).toBe(0)
    expect(travelDirection(order, 'account', 'debug')).toBe(0)
  })
})

describe('pageOut', () => {
  it('takes the old page out of the flow where it stood and fades it into a 5px blur in 150ms', () => {
    const { el, calls, style } = fakeEl()
    pageOut(el)
    expect(style.position).toBe('absolute')
    expect(style.top).toBe('120px')
    expect(style.left).toBe('40px')
    expect(style.width).toBe('700px')
    expect(calls[0].o.duration).toBe(150)
    expect(calls[0].o.easing).toBe('cubic-bezier(0, 0, .58, 1)')
    expect(calls[0].kf[1]).toMatchObject({ opacity: 0, filter: 'blur(5px)' })
  })
})

describe('pageIn', () => {
  it('slides 12px from the direction of travel and comes into focus over 300ms', () => {
    const down = fakeEl(); pageIn(down.el, 1)
    expect(down.calls[0].kf[0]).toMatchObject({ opacity: 0, transform: 'translateX(12px)', filter: 'blur(5px)' })
    expect(down.calls[0].o.duration).toBe(300)
    expect(down.calls[0].o.easing).toBe('cubic-bezier(.25, .1, .35, 1)')
    const up = fakeEl(); pageIn(up.el, -1)
    expect(up.calls[0].kf[0]).toMatchObject({ transform: 'translateX(-12px)' })
  })

  it('drops the blur when blur is off, and the travel when motion is off', () => {
    setBlurSource(() => false)
    const a = fakeEl(); pageIn(a.el, 1)
    expect(a.calls[0].kf.every(k => !('filter' in k))).toBe(true)
    setMotionSource(() => 'off')
    const b = fakeEl(); pageIn(b.el, 1)
    expect(b.calls[0].kf.every(k => !('transform' in k))).toBe(true)
  })
})
