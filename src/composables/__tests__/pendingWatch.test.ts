import { describe, it, expect } from 'vitest'
import { createPendingWatch } from '../pendingWatch'

/**
 * "Watch stream" on someone in a call you are not in: you join the voice
 * channel, and their stream is joined the moment their share shows up in the
 * room. This is the waiting, with a clock that is passed in.
 */
describe('createPendingWatch', () => {
  it('has nothing to join until someone is wanted', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    expect(p.check(new Set(['u1']))).toBeNull()
  })

  it('says nothing until their share is there, then names them once', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    p.want('u1')
    expect(p.check(new Set())).toBeNull()
    expect(p.check(new Set(['u2']))).toBeNull()
    t = 3000
    expect(p.check(new Set(['u1', 'u2']))).toBe('u1')
    expect(p.check(new Set(['u1', 'u2']))).toBeNull()
  })

  it('gives up after fifteen seconds, quietly, and stays given up', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    p.want('u1')
    t = 14_999
    expect(p.check(new Set())).toBeNull()
    t = 15_000
    expect(p.check(new Set(['u1']))).toBeNull()
    t = 15_001
    expect(p.check(new Set(['u1']))).toBeNull()
  })

  it('can still be joined just inside the limit', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    p.want('u1')
    t = 14_999
    expect(p.check(new Set(['u1']))).toBe('u1')
  })

  it('wanting someone else replaces the first, and restarts the wait', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    p.want('u1')
    t = 10_000
    p.want('u2')
    t = 20_000                                   // 10 s after u2 was wanted
    expect(p.check(new Set(['u1']))).toBeNull()  // u1 was dropped
    expect(p.check(new Set(['u2']))).toBe('u2')
  })

  it('clear forgets who was wanted', () => {
    let t = 0
    const p = createPendingWatch(() => t)
    p.want('u1')
    p.clear()
    expect(p.check(new Set(['u1']))).toBeNull()
  })

  it('honours the limit it is given', () => {
    let t = 0
    const p = createPendingWatch(() => t, 1000)
    p.want('u1')
    t = 1000
    expect(p.check(new Set(['u1']))).toBeNull()
  })
})
