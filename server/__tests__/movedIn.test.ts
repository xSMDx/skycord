/** Who a moderator put where, and for how long that counts. No database. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  recordMove, wasMovedInto, arrived, unseated, leftForGood, awaitSwitch, resetMoves,
  ARRIVE_MS, REJOIN_MS, MOVE_BACKSTOP_MS,
} from '../utils/movedIn'

beforeEach(resetMoves)

describe('a move', () => {
  it('counts for the channel named, while they are on their way', () => {
    recordMove('u', 'c2', 1000)
    expect(wasMovedInto('u', 'c2', 1000)).toBe(true)
    expect(wasMovedInto('u', 'c3', 1000)).toBe(false)
    expect(wasMovedInto('v', 'c2', 1000)).toBe(false)
  })

  it('lapses if they never arrive', () => {
    recordMove('u', 'c2', 1000)
    expect(wasMovedInto('u', 'c2', 1000 + ARRIVE_MS)).toBe(true)
    expect(wasMovedInto('u', 'c2', 1001 + ARRIVE_MS)).toBe(false)
  })

  it('lasts as long as they are seated there', () => {
    recordMove('u', 'c2', 1000)
    arrived('u', 'c2')
    expect(wasMovedInto('u', 'c2', 1000 + 10 * 3600_000)).toBe(true)
  })

  it('survives a dropped connection for a while, then lapses', () => {
    recordMove('u', 'c2', 1000)
    arrived('u', 'c2')
    unseated('u', 'c2', 50_000)
    expect(wasMovedInto('u', 'c2', 50_000 + REJOIN_MS)).toBe(true)
    expect(wasMovedInto('u', 'c2', 50_001 + REJOIN_MS)).toBe(false)
  })

  it('ends when they leave on purpose or are taken out', () => {
    recordMove('u', 'c2', 1000)
    arrived('u', 'c2')
    leftForGood('u', 'c2')
    expect(wasMovedInto('u', 'c2', 1000)).toBe(false)
  })

  it('keeps the channel they are sitting in until they leave it', () => {
    recordMove('u', 'c2', 1000)
    arrived('u', 'c2')
    recordMove('u', 'c3', 2000)
    expect(wasMovedInto('u', 'c2', 2000)).toBe(true)
    leftForGood('u', 'c2')
    expect(wasMovedInto('u', 'c2', 2000)).toBe(false)
    expect(wasMovedInto('u', 'c3', 2000)).toBe(true)
  })

  it('is replaced by the next move', () => {
    recordMove('u', 'c2', 1000)
    recordMove('u', 'c3', 2000)
    expect(wasMovedInto('u', 'c2', 2000)).toBe(false)
    expect(wasMovedInto('u', 'c3', 2000)).toBe(true)
  })

  it('is not touched by leaving some other channel', () => {
    recordMove('u', 'c2', 1000)
    leftForGood('u', 'c1')
    unseated('u', 'c1', 1000)
    expect(wasMovedInto('u', 'c2', 1000)).toBe(true)
  })
})

describe('the eight seconds given to switch', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('runs out for somebody who never left the old channel', () => {
    const remove = vi.fn()
    awaitSwitch('u', 'c1', remove)
    vi.advanceTimersByTime(MOVE_BACKSTOP_MS - 1)
    expect(remove).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('is dropped once they have left it, however they left', () => {
    const remove = vi.fn()
    awaitSwitch('u', 'c1', remove)
    leftForGood('u', 'c1')
    awaitSwitch('v', 'c1', remove)
    unseated('v', 'c1', Date.now())
    vi.advanceTimersByTime(MOVE_BACKSTOP_MS)
    expect(remove).not.toHaveBeenCalled()
  })

  it('starts again with a second move, and only the newest counts', () => {
    const first = vi.fn(), second = vi.fn()
    awaitSwitch('u', 'c1', first)
    awaitSwitch('u', 'c2', second)
    vi.advanceTimersByTime(MOVE_BACKSTOP_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
