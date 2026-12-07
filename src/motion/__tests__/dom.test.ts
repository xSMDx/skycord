import { describe, it, expect, afterEach } from 'vitest'
import { springAnimate, tweenAnimate, staggerIn, growFrom, glideHeight, glideWidth } from '../dom'
import { setMotionSource } from '../mode'
import { setBlurSource } from '../blur'
import { PALETTE, springCurve } from '../springs'

// The node environment has no Web Animations API. A fake element records
// what our helpers ask the browser for, which is the behaviour under test:
// the durations, curves and keyframes after the motion and blur switches.
type Call = { kf: Keyframe[]; o: KeyframeAnimationOptions }
const fakeEl = (rect = { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) => {
  const calls: Call[] = []
  const el = {
    style: {} as Record<string, string>,
    animate: (kf: Keyframe[], o: KeyframeAnimationOptions) => { calls.push({ kf, o }); return { finished: Promise.resolve(), cancel() {} } },
    getBoundingClientRect: () => rect,
  }
  return { el: el as unknown as HTMLElement, calls }
}

afterEach(() => { setMotionSource(() => 'full'); setBlurSource(() => true) })

describe('springAnimate', () => {
  it('runs for the spring settle time on its linear() curve', () => {
    const { el, calls } = fakeEl()
    springAnimate(el, [{ transform: 'scale(.9)' }, { transform: 'none' }], PALETTE.dialog)
    const c = springCurve(PALETTE.dialog)
    expect(calls[0].o.duration).toBe(c.durationMs)
    expect(calls[0].o.easing).toBe(c.easing)
  })

  it('halves under Reduced and snaps without travel under Off', () => {
    const a = fakeEl(); setMotionSource(() => 'reduced')
    springAnimate(a.el, [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], PALETTE.dialog)
    expect(a.calls[0].o.duration).toBe(springCurve(PALETTE.dialog).durationMs / 2)

    const b = fakeEl(); setMotionSource(() => 'off')
    springAnimate(b.el, [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], PALETTE.dialog)
    expect(b.calls[0].o.duration).toBe(1)
    expect(b.calls[0].kf.every(k => !('transform' in k))).toBe(true)
    expect(b.calls[0].kf[1].opacity).toBe(1)
  })
})

describe('blur switch', () => {
  it('drops blur from keyframes when blur is off', () => {
    const { el, calls } = fakeEl(); setBlurSource(() => false)
    tweenAnimate(el, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }], { duration: 300 })
    expect(calls[0].kf.every(k => !('filter' in k))).toBe(true)
  })
})

describe('staggerIn', () => {
  it('unfolds rows 33ms apart from x 8px and a 4px blur, 300ms', () => {
    const rows = [fakeEl(), fakeEl(), fakeEl()]
    staggerIn(rows.map(r => r.el))
    expect(rows.map(r => r.calls[0].o.delay)).toEqual([0, 33, 66])
    expect(rows[0].calls[0].o.duration).toBe(300)
    expect(rows[0].calls[0].kf[0]).toMatchObject({ opacity: 0, transform: 'translateX(8px)', filter: 'blur(4px)' })
  })
})

describe('growFrom', () => {
  it('starts at the trigger rect and ends in place', () => {
    const { el, calls } = fakeEl({ left: 100, top: 50, width: 400, height: 300, right: 500, bottom: 350 })
    growFrom(el, { left: 120, top: 400, width: 40, height: 30, right: 160, bottom: 430 } as DOMRect)
    expect(calls[0].kf[0].transform).toBe('translate(20px, 350px) scale(0.1, 0.1)')
    expect(calls[0].kf[1].transform).toBe('none')
  })

  it('falls back to a fade when the trigger is gone', () => {
    const { el, calls } = fakeEl()
    growFrom(el, { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 } as DOMRect)
    expect(calls[0].kf.map(k => k.opacity)).toEqual([0, 1])
    expect(calls[0].o.duration).toBe(150)
  })
})

describe('glides', () => {
  // Found in the Wave 1 browser pass: a fold whose contents are empty (a voice
  // channel's invite row while you are not in it) opened 0 → 0, kept a
  // forward-filled height of 0, and later hid the invite button.
  it('hand the size back to CSS when they finish, in both directions', async () => {
    for (const [from, to] of [[0, 0], [40, 0], [0, 40]]) {
      let cancelled = 0
      const el = { style: {}, animate: () => ({ finished: Promise.resolve(), cancel() { cancelled++ } }) }
      glideHeight(el as unknown as HTMLElement, from, to, { duration: 350, easing: 'ease' })
      await new Promise(r => setTimeout(r, 0))
      expect(cancelled, `${from} → ${to}`).toBe(1)
    }
  })

  // S-01: each changed letter's width starts one gap after the last.
  it('can wait before they start, scaled like every other delay', () => {
    const a = fakeEl()
    glideWidth(a.el, 10, 20, { duration: 290, easing: 'ease', delay: 58 })
    expect(a.calls[0].o.delay).toBe(58)
    const b = fakeEl(); setMotionSource(() => 'reduced')
    glideWidth(b.el, 10, 20, { duration: 290, easing: 'ease', delay: 58 })
    expect(b.calls[0].o.delay).toBe(29)
  })
})
