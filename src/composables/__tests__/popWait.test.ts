import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPopWait } from '../popWait'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('waiting for a conversation to have slid away', () => {
  it('follows once, after the slide, and says it is leaving until then', () => {
    const follow = vi.fn()
    const pop = createPopWait(follow, 340)
    expect(pop.leaving()).toBe(false)
    pop.changed(false)
    expect(pop.leaving()).toBe(true)
    vi.advanceTimersByTime(339)
    expect(follow).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(follow).toHaveBeenCalledTimes(1)
    expect(pop.leaving()).toBe(false)
  })

  it('is over by the time it follows, so the follow is not held up by it', () => {
    let during: boolean | undefined
    const pop = createPopWait(() => { during = pop.leaving() }, 340)
    pop.changed(false)
    vi.advanceTimersByTime(340)
    expect(during).toBe(false)
  })

  it('is called off by a new conversation', () => {
    const follow = vi.fn()
    const pop = createPopWait(follow, 340)
    pop.changed(false)
    pop.changed(true)
    expect(pop.leaving()).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(follow).not.toHaveBeenCalled()
  })

  it('starts over when it goes again, and stops with the app', () => {
    const follow = vi.fn()
    const pop = createPopWait(follow, 340)
    pop.changed(false)
    vi.advanceTimersByTime(200)
    pop.changed(false)
    vi.advanceTimersByTime(200)
    expect(follow).not.toHaveBeenCalled()
    pop.stop()
    vi.advanceTimersByTime(1000)
    expect(follow).not.toHaveBeenCalled()
  })
})
