/**
 * When a call counts as one that keeps dropping: three drops inside three
 * minutes. The warning goes once three minutes pass with none.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createDropWatch, DROP_WINDOW_MS } from '../callDrops'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const watch = () => {
  const state = { unstable: false }
  const drops = createDropWatch(unstable => { state.unstable = unstable })
  return { state, drops }
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('a call that keeps dropping', () => {
  it('is not one after a drop or two', async () => {
    const { state, drops } = watch()
    drops.dropped()
    await later(30_000)
    drops.dropped()
    expect(state.unstable).toBe(false)
  })

  it('is one on the third drop inside the window', async () => {
    const { state, drops } = watch()
    drops.dropped()
    await later(30_000)
    drops.dropped()
    await later(30_000)
    drops.dropped()
    expect(state.unstable).toBe(true)
  })

  it('is not one when the drops are spread wider than the window', async () => {
    const { state, drops } = watch()
    for (let i = 0; i < 5; i++) {
      drops.dropped()
      await later(DROP_WINDOW_MS / 2 + 1_000)
    }
    expect(state.unstable).toBe(false)
  })

  it('stays one while the drops go on', async () => {
    const { state, drops } = watch()
    for (let i = 0; i < 12; i++) {
      drops.dropped()
      await later(35_000)
    }
    expect(state.unstable).toBe(true)
  })

  it('stops being one once the call has held for a whole window', async () => {
    const { state, drops } = watch()
    for (let i = 0; i < 3; i++) drops.dropped()
    await later(DROP_WINDOW_MS - 1)
    expect(state.unstable).toBe(true)
    await later(1)
    expect(state.unstable).toBe(false)
  })

  it('starts over after a reset', () => {
    const { state, drops } = watch()
    for (let i = 0; i < 3; i++) drops.dropped()
    drops.reset()
    expect(state.unstable).toBe(false)
    drops.dropped()
    expect(state.unstable).toBe(false)
  })
})
