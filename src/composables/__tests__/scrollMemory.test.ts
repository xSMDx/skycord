import { describe, it, expect } from 'vitest'
import { createScrollMemory, spotAt } from '../scrollMemory'

/*
 * "Where I left off": a conversation you had scrolled up in opens again at the
 * same message; one you left at the newest message opens at the newest.
 */

/** Rows as the list lays them out: top and height in the scroller's pixels. */
const rows = [
  { id: 'a', top: 0, height: 100 },
  { id: 'b', top: 100, height: 100 },
  { id: 'c', top: 200, height: 100 },
  { id: 'd', top: 300, height: 100 },
]
const read = (r: { id: string | null; top: number; height: number }) => r

describe('spotAt', () => {
  it('takes the first message showing, and how far its top is from the top of the view', () => {
    expect(spotAt(rows, read, 130)).toEqual({ id: 'b', offset: -30 })
  })

  it('takes the next one when a message ends exactly at the top of the view', () => {
    expect(spotAt(rows, read, 200)).toEqual({ id: 'c', offset: 0 })
  })

  it('takes the first message when the view starts above it (a date line, the welcome)', () => {
    expect(spotAt([{ id: 'a', top: 80, height: 100 }], read, 0)).toEqual({ id: 'a', offset: 80 })
  })

  it('passes over a message with no id yet (still being sent)', () => {
    const sending = [rows[0], { id: null, top: 100, height: 100 }, rows[2]]
    expect(spotAt(sending, read, 130)).toEqual({ id: 'c', offset: 70 })
  })

  it('has no answer for an empty list', () => {
    expect(spotAt([], read, 0)).toBeNull()
  })
})

describe('createScrollMemory', () => {
  it('keeps one spot per conversation, and forgets it when you leave at the newest message', () => {
    const m = createScrollMemory()
    m.leave('dm:1', { id: 'a', offset: -4 })
    m.leave('dm:2', { id: 'b', offset: 0 })
    expect(m.spotOf('dm:1')).toEqual({ id: 'a', offset: -4 })
    m.leave('dm:1', null)
    expect(m.spotOf('dm:1')).toBeNull()
    expect(m.spotOf('dm:2')).toEqual({ id: 'b', offset: 0 })
  })

  it('is its own for each signed-in session', () => {
    const one = createScrollMemory()
    one.leave('dm:1', { id: 'a', offset: 0 })
    expect(createScrollMemory().spotOf('dm:1')).toBeNull()
  })
})
