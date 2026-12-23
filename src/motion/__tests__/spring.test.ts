import { describe, it, expect } from 'vitest'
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
