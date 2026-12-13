/**
 * When a hover card is open, and for whom.
 *
 * One controller for the LIVE card, the server rail card and a stream's "+N"
 * list (spec, Parts 1 and 3). The rules:
 * - it opens only after the pointer has rested on an anchor for the open
 *   delay, so a pointer passing over the sidebar opens nothing (and asks the
 *   server for nothing);
 * - once open, moving to another anchor moves it at once;
 * - it stays open while the pointer is on the anchor or on the card, and
 *   closes a grace period after it leaves both;
 * - Esc, an outside click, or its anchor going away closes it at once.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createHoverCard } from '../hoverCard'

/** Timers the test moves by hand. */
let now = 0
let timers: { at: number; fn: () => void; id: number }[] = []
let seq = 0
const setTimer = (fn: () => void, ms: number) => { const id = ++seq; timers.push({ at: now + ms, fn, id }); return id }
const clearTimer = (id: unknown) => { timers = timers.filter(t => t.id !== id) }
const advance = (ms: number) => {
  const until = now + ms
  for (;;) {
    const due = timers.filter(t => t.at <= until).sort((a, b) => a.at - b.at)[0]
    if (!due) break
    timers = timers.filter(t => t !== due)
    now = due.at
    due.fn()
  }
  now = until
}

type S = { key: string | null; open: boolean }
let changes: S[] = []
const make = (openDelay = 500, closeGrace = 200) =>
  createHoverCard<string>({ openDelay, closeGrace, setTimer, clearTimer, onChange: s => changes.push(s) })

beforeEach(() => { now = 0; timers = []; changes = [] })

describe('createHoverCard', () => {
  it('opens after the pointer rests on an anchor for the open delay', () => {
    const c = make()
    c.enterAnchor('a')
    advance(499)
    expect(c.state().open).toBe(false)
    expect(changes.some(s => s.open)).toBe(false)
    advance(1)
    expect(c.state()).toEqual({ key: 'a', open: true })
  })

  it('opens nothing for a pointer that passes over', () => {
    const c = make()
    c.enterAnchor('a')
    advance(200)
    c.leaveAnchor()
    c.enterAnchor('b')
    advance(200)
    c.leaveAnchor()
    advance(2000)
    expect(changes.some(s => s.open)).toBe(false)
  })

  it('opens at once with no delay', () => {
    const c = make(0)
    c.enterAnchor('a')
    expect(c.state()).toEqual({ key: 'a', open: true })
  })

  it('moves to another anchor at once while open', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.leaveAnchor()
    c.enterAnchor('b')
    expect(c.state()).toEqual({ key: 'b', open: true })
  })

  it('closes a grace period after the pointer leaves', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.leaveAnchor()
    advance(199)
    expect(c.state().open).toBe(true)
    advance(1)
    expect(c.state()).toEqual({ key: null, open: false })
  })

  it('stays open while the pointer crosses from the anchor onto the card', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.leaveAnchor()
    advance(100)
    c.enterCard()
    advance(1000)
    expect(c.state().open).toBe(true)
    c.leaveCard()
    advance(200)
    expect(c.state().open).toBe(false)
  })

  it('closes at once when told to', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.close()
    expect(c.state()).toEqual({ key: null, open: false })
  })

  it('closes at once when its own anchor goes away, and ignores any other', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.anchorGone('b')
    expect(c.state().open).toBe(true)
    c.anchorGone('a')
    expect(c.state()).toEqual({ key: null, open: false })
  })

  it('cancels a pending open when the anchor it waits for goes away', () => {
    const c = make()
    c.enterAnchor('a')
    advance(300)
    c.anchorGone('a')
    advance(1000)
    expect(changes.some(s => s.open)).toBe(false)
  })

  it('tells its listener only when something changed', () => {
    const c = make()
    c.enterAnchor('a'); advance(500)
    c.enterCard(); c.leaveCard(); c.enterCard()
    expect(changes).toEqual([{ key: 'a', open: true }])
  })
})
