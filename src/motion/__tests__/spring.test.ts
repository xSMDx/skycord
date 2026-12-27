import { describe, it, expect, vi, afterEach } from 'vitest'
import { motionModeFor, motionMode, setMotionSource } from '../mode'
import { createSpring } from '../spring'
import { PALETTE } from '../springs'

// A frame clock the test controls: the node environment has no
// requestAnimationFrame, and a hidden browser pane pauses it anyway.
const schedule = (cb: (now: number) => void) => setTimeout(() => cb(performance.now()), 16)
const full = () => ({ timeScale: 1, snap: false })

describe('motion mode', () => {
  it('maps the switches', () => {
    expect(motionModeFor('full', false)).toEqual({ timeScale: 1, snap: false })
    expect(motionModeFor('reduced', false)).toEqual({ timeScale: 0.5, snap: false })
    expect(motionModeFor('off', false)).toEqual({ timeScale: 1, snap: true })
    expect(motionModeFor('full', true)).toEqual({ timeScale: 1, snap: true })
  })

  it('reads the registered source live', () => {
    let m: 'full' | 'reduced' | 'off' = 'full'
    setMotionSource(() => m)
    expect(motionMode().snap).toBe(false)
    m = 'off'
    expect(motionMode().snap).toBe(true)
    setMotionSource(() => 'full')
  })
})

describe('createSpring', () => {
  it('settles on the target', async () => {
    let v = 0
    const sp = createSpring(PALETTE.press, x => { v = x as number }, 1, { restDelta: 0.0005, schedule, mode: full })
    sp.jump(0.97)
    expect(v).toBe(0.97)
    await sp.to(1)
    expect(v).toBe(1)
  })

  it('retargets from current position and velocity', async () => {
    const seen: number[][] = []
    const sp = createSpring(PALETTE.highlight, x => { seen.push(x as number[]) }, [0, 0], { restDelta: 0.05, schedule, mode: full })
    void sp.to([100, 40])
    await new Promise(r => setTimeout(r, 60))
    const mid = sp.value as number[]
    expect(mid[0]).toBeGreaterThan(0)
    const from = seen.length
    await sp.to([20, 80])
    expect(sp.value).toEqual([20, 80])
    // it carries on from where it was: nothing after the retarget is back at the start
    expect(seen.slice(from).every(p => p[1] > 0)).toBe(true)
  })

  it('snaps in flight when the mode turns off', async () => {
    let mode = { timeScale: 1, snap: false }
    let v = 0
    const sp = createSpring(PALETTE.dialog, x => { v = x as number }, 0, { schedule, mode: () => mode })
    const done = sp.to(100)
    await new Promise(r => setTimeout(r, 40))
    expect(v).toBeGreaterThan(0)
    expect(v).toBeLessThan(100)
    mode = { timeScale: 1, snap: true }
    await done
    expect(v).toBe(100)
  })

  it('jumps straight to the target when snapping from the start', async () => {
    let v = 0
    const sp = createSpring(PALETTE.toast, x => { v = x as number }, 0, { schedule, mode: () => ({ timeScale: 1, snap: true }) })
    await sp.to(50)
    expect(v).toBe(50)
  })

  it('runs slower when the time scale is larger', async () => {
    const run = async (timeScale: number) => {
      let v = 0
      const sp = createSpring(PALETTE.dialog, x => { v = x as number }, 0, { schedule, mode: () => ({ timeScale, snap: false }) })
      void sp.to(100)
      await new Promise(r => setTimeout(r, 80))
      sp.stop()
      return v
    }
    expect(await run(4)).toBeLessThan(await run(1))
  })
})

/*
 * A spring that is let go of can be given the finger's speed. The clock here
 * is driven by hand, so the frames can be compared to the digit.
 */
describe('createSpring, given a speed', () => {
  afterEach(() => { vi.restoreAllMocks() })

  const rig = (initial: number | number[] = 0, mode = full) => {
    let t = 0
    vi.spyOn(performance, 'now').mockImplementation(() => t)
    const queue: ((now: number) => void)[] = []
    const seen: (number | number[])[] = []
    const sp = createSpring(PALETTE.tabs, v => { seen.push(v) }, initial, { schedule: cb => queue.push(cb), mode })
    const pump = (n: number) => { for (let i = 0; i < n; i++) { t += 16; queue.shift()?.(t) } }
    return { sp, seen, pump }
  }

  it('draws the same frames as before when none is given, mid-flight retarget included', () => {
    const { sp, seen, pump } = rig()
    void sp.to(100); pump(5); void sp.to(20); pump(5)
    // recorded from the spring before it took a second argument
    expect((seen as number[]).map(v => +v.toFixed(4))).toEqual(
      [4.2265, 12.8563, 23.5775, 34.8707, 45.7882, 52.4043, 54.3097, 53.2688, 50.5273, 46.9404])
  })

  const framesTo95 = (velocity?: number) => {
    const { sp, seen, pump } = rig()
    void sp.to(100, velocity)
    for (let n = 1; n < 500; n++) { pump(1); if ((seen.at(-1) as number) >= 95) return n }
    return Infinity
  }

  it('arrives sooner when thrown towards the target', () => {
    expect(framesTo95(600)).toBeLessThan(framesTo95())
  })

  it('first goes further away when thrown away from it, then comes back', () => {
    const { sp, seen, pump } = rig()
    void sp.to(100, -2000)
    pump(3)
    expect(Math.min(...(seen as number[]))).toBeLessThan(-10)
    pump(200)
    expect(sp.value).toBe(100)
  })

  it('takes one speed per value for a spring over several', () => {
    const { sp, pump } = rig([0, 0])
    void sp.to([100, 100], [900, -900])
    pump(2)
    const [a, b] = sp.value as number[]
    expect(a).toBeGreaterThan(0)
    expect(b).toBeLessThan(0)
  })

  it('counts the speed in real seconds when motion runs at half time', () => {
    const first = (timeScale: number) => {
      const { sp, pump } = rig(0, () => ({ timeScale, snap: false }))
      // thrown at the spot it rests on, so only the throw moves it
      void sp.to(0, 1000)
      pump(1)
      vi.restoreAllMocks()
      return sp.value as number
    }
    // half time takes bigger steps of spring time: the screen speed must not double with it
    expect(first(0.5)).toBeGreaterThan(first(1) * 0.6)
    expect(first(0.5)).toBeLessThan(first(1) * 1.4)
  })

  it('still jumps when motion is off', async () => {
    const { sp, seen } = rig(0, () => ({ timeScale: 1, snap: true }))
    await sp.to(100, -5000)
    expect(seen).toEqual([100])
  })
})
