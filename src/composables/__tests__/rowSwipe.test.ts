import { describe, it, expect } from 'vitest'
import longPress from '../useLongPress.ts?raw'
import {
  REST, READ_AT, EDGE, CLAIM_AFTER,
  claim, rowAt, rowFrom, settle, fingerSpeed, inDeadEdge, keepSide, rowName,
} from '../rowSwipe'

const both = { read: true, act: true }
const noRead = { read: false, act: true }
const noAct = { read: true, act: false }

describe('claim: who owns the gesture', () => {
  it('decides nothing at 9px, nor at 10', () => {
    expect(claim(9, 0, false, both)).toBe('undecided')
    expect(claim(-9, 9, false, both)).toBe('undecided')
    expect(claim(10, 10, false, both)).toBe('undecided')
  })

  it('has decided only past the distance the long press gives up at', () => {
    // a claimed drag must never leave a menu queued behind it
    const tolerance = Number(/const MOVE_TOLERANCE = (\d+)/.exec(longPress)?.[1])
    expect(CLAIM_AFTER).toBe(tolerance)
    expect(longPress).toMatch(/> MOVE_TOLERANCE/)
    expect(claim(tolerance, 0, false, both)).toBe('undecided')
    expect(claim(tolerance + 1, 0, false, both)).toBe('row')
  })

  it('gives sideways to the row and up or down to the list', () => {
    expect(claim(12, 8, false, both)).toBe('row')
    expect(claim(-12, 8, false, both)).toBe('row')
    expect(claim(8, 12, false, both)).toBe('scroll')
    expect(claim(12, -12, false, both)).toBe('scroll')
  })

  it('does not take a swipe to the right with nothing to read on a closed row', () => {
    expect(claim(20, 0, false, noRead)).toBe('scroll')
  })

  it('takes a swipe to the right to close an open row', () => {
    expect(claim(20, 0, true, noRead)).toBe('row')
  })

  it('does not take a swipe to the left on a row without actions', () => {
    expect(claim(-20, 0, false, noAct)).toBe('scroll')
    expect(claim(20, 0, false, noAct)).toBe('row')
  })
})

describe('rowAt: where the row is drawn', () => {
  it('follows the finger one for one between the two stops', () => {
    expect(rowAt(-100, both)).toBe(-100)
    expect(rowAt(-144, both)).toBe(-144)
    expect(rowAt(84, both)).toBe(84)
  })

  it('resists past -144 and never passes -220', () => {
    // -144 + rubber(x + 144, 200)
    expect(rowAt(-244, both)).toBeCloseTo(-144 - (100 * 200 * 0.55) / (200 + 55), 5)
    expect(rowAt(-244, both)).toBeGreaterThan(-244)
    expect(rowAt(-480, both)).toBeGreaterThanOrEqual(-220)
    expect(rowAt(-5000, both)).toBe(-220)
  })

  it('resists past 84 to the right', () => {
    expect(rowAt(184, both)).toBeCloseTo(84 + (100 * 160 * 0.55) / (160 + 55), 5)
  })

  it('never goes right of its place with nothing to read', () => {
    expect(rowAt(50, noRead)).toBe(0)
    expect(rowAt(-50, noRead)).toBe(-50)
  })

  it('never goes left of its place without actions', () => {
    expect(rowAt(-50, noAct)).toBe(0)
    expect(rowAt(50, noAct)).toBe(50)
  })
})

describe('rowFrom: a finger that catches the row where it is', () => {
  /** How far the row is from where it was caught, after the finger has gone dx since it landed. */
  const moved = (drawn: number, dx: number, can = both) => rowFrom(drawn, dx, can) - drawn

  it('from rest it is the normal drag, to the pixel', () => {
    for (const can of [both, noRead, noAct])
      for (let dx = -400; dx <= 400; dx += 7) expect(rowFrom(0, dx, can)).toBe(rowAt(dx, can))
  })

  it.each([
    ['past the buttons', -215, both],
    ['inside the buttons', -100, both],
    ['on the way home after a read, with nothing left to read', 50, noRead],
    ['past the Read stop', 90, both],
    ['past the buttons on a row with nothing to read', -215, noRead],
  ])('starts exactly where it is drawn: %s', (_what, drawn, can) => {
    expect(rowFrom(drawn, 0, can)).toBeCloseTo(drawn, 8)
  })

  it('follows the finger from there with no dead stretch', () => {
    expect(rowFrom(-100, -11, both)).toBe(-111)
    expect(rowFrom(-100, 11, both)).toBe(-89)
    expect(rowFrom(50, -11, noRead)).toBe(39)
    for (const dx of [-11, 11]) {
      // resisted past the stops, so less than the finger, but never nothing
      for (const drawn of [-215, 90]) {
        expect(Math.sign(moved(drawn, dx))).toBe(Math.sign(dx))
        expect(Math.abs(moved(drawn, dx))).toBeGreaterThan(1)
      }
    }
  })

  it('goes on through its place to the other side', () => {
    expect(rowFrom(50, -60, noRead)).toBe(-10)
    expect(rowFrom(50, -60, { read: false, act: false })).toBe(0)
    expect(rowFrom(-100, 120, both)).toBe(20)
    expect(rowFrom(-100, 120, noRead)).toBe(0)
  })

  it('goes no further out over a side that offers nothing', () => {
    expect(rowFrom(50, 30, noRead)).toBe(50)
    expect(rowFrom(-50, -30, noAct)).toBe(-50)
    expect(rowFrom(-50, 30, noAct)).toBe(-20)
  })
})

describe('settle: where it goes when let go', () => {
  it('opens from -80 at rest and closes from -40', () => {
    expect(settle(-80, 0, both)).toEqual({ to: REST, read: false })
    expect(settle(-40, 0, both)).toEqual({ to: 0, read: false })
  })

  it('takes a flick from -30 to open', () => {
    expect(settle(-30, -600, both)).toEqual({ to: REST, read: false })
    expect(settle(-100, 600, both)).toEqual({ to: 0, read: false })
  })

  it('reads past 60 to the right when there is something to read', () => {
    expect(settle(61, 0, both)).toEqual({ to: 0, read: true })
    expect(settle(READ_AT, 0, both)).toEqual({ to: 0, read: false })
    expect(settle(61, 0, noRead)).toEqual({ to: 0, read: false })
  })

  it('never opens a row without actions', () => {
    expect(settle(-30, -900, noAct)).toEqual({ to: 0, read: false })
    expect(settle(-120, 0, noAct)).toEqual({ to: 0, read: false })
  })
})

describe('keepSide: a row on its way home does not cross over', () => {
  it('stops at its place instead of showing the other side', () => {
    expect(keepSide(3, 'acts')).toBe(0)
    expect(keepSide(-3, 'acts')).toBe(-3)
    expect(keepSide(-3, 'read')).toBe(0)
    expect(keepSide(3, 'read')).toBe(3)
    expect(keepSide(-147, null)).toBe(-147)
  })
})

describe('fingerSpeed', () => {
  it('is px per second over the last 90ms', () => {
    // the slow start is more than 90ms old and does not count
    const samples = [{ x: 0, t: 0 }, { x: 5, t: 200 }, { x: 35, t: 230 }, { x: 65, t: 260 }]
    expect(fingerSpeed(samples, 260)).toBeCloseTo(1000, 5)
  })

  it('is nothing for a finger that stopped before lifting', () => {
    expect(fingerSpeed([{ x: 0, t: 0 }, { x: 90, t: 30 }, { x: 90, t: 400 }], 400)).toBe(0)
  })

  it('is nothing with one sample, or none', () => {
    expect(fingerSpeed([{ x: 4, t: 10 }], 10)).toBe(0)
    expect(fingerSpeed([], 10)).toBe(0)
  })
})

describe('inDeadEdge: Android keeps the screen edges for back', () => {
  it('is the outer 24px on either side', () => {
    expect(EDGE).toBe(24)
    expect(inDeadEdge(68 + 23, 68, 360)).toBe(true)
    expect(inDeadEdge(68 + 24, 68, 360)).toBe(false)
    expect(inDeadEdge(360 - 23, 68, 360)).toBe(true)
    expect(inDeadEdge(360 - 24, 68, 360)).toBe(false)
  })
})

describe('rowName: the row for a screen reader', () => {
  const plain = {
    name: 'Ana', server: false, unread: 0, mentions: 0, muted: false, pinned: false,
    typing: false, room: null, inCall: false, who: '', line: 'see you', time: '14:05',
  }

  it('says the name, then what was said, then the time', () => {
    expect(rowName(plain)).toBe('Ana, see you, 14:05')
    expect(rowName({ ...plain, who: 'You: ' })).toBe('Ana, You: see you, 14:05')
  })

  it('says the marks in words after the name', () => {
    expect(rowName({ ...plain, unread: 3, mentions: 1, muted: true, pinned: true, room: 'Lounge', inCall: true }))
      .toBe('Ana, 3 unread, mentioned, muted, pinned, in Lounge, call in progress, see you, 14:05')
  })

  it('stops counting at 99', () => {
    expect(rowName({ ...plain, unread: 99 })).toContain('99 unread')
    expect(rowName({ ...plain, unread: 240 })).toContain('99+ unread')
  })

  it('tells a server from a person right after its name', () => {
    expect(rowName({ ...plain, server: true, unread: 1 })).toBe('Ana, server, 1 unread, see you, 14:05')
  })

  it('says a person’s presence after the name, in the dot’s words in lower case', () => {
    expect(rowName({ ...plain, presence: 'Online', unread: 2 })).toBe('Ana, online, 2 unread, see you, 14:05')
    expect(rowName({ ...plain, presence: 'Do Not Disturb' })).toBe('Ana, do not disturb, see you, 14:05')
    // A group or a server has none.
    expect(rowName({ ...plain, presence: null })).toBe('Ana, see you, 14:05')
  })

  it('says typing in place of the line', () => {
    expect(rowName({ ...plain, typing: true })).toBe('Ana, typing, 14:05')
  })

  it('leaves out what is not there', () => {
    expect(rowName({ ...plain, line: '', time: '' })).toBe('Ana')
  })
})
