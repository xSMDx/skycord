/**
 * The logic behind AppSelect: which row is selected, where the arrows and
 * type-ahead go, what each key does, and where the list sits on screen.
 * Pure functions, because the node test environment has no DOM.
 */
import { describe, it, expect } from 'vitest'
import {
  flatten, indexOfValue, firstEnabled, lastEnabled, stepEnabled, typeAhead, keyAction, placeList,
  type SelectItem, type KeyState,
} from '../selectModel'

const items: SelectItem[] = [
  { value: '', label: 'Default' },
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Bravo', disabled: true },
  { label: 'Group', options: [{ value: 'c', label: 'Charlie' }, { value: 'd', label: 'Cello' }] },
]
const { rows, sections } = flatten(items)

const key = (k: string, mods: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) => ({ key: k, ...mods })
const state = (over: Partial<KeyState> = {}): KeyState =>
  ({ open: false, active: -1, selected: 0, rows, typed: '', ...over })

describe('flatten', () => {
  it('numbers the options in order, through groups', () => {
    expect(rows.map(r => r.label)).toEqual(['Default', 'Alpha', 'Bravo', 'Charlie', 'Cello'])
    expect(rows.map(r => r.index)).toEqual([0, 1, 2, 3, 4])
  })
  it('keeps the groups apart for rendering, loose rows in their own unlabelled section', () => {
    expect(sections.map(s => [s.label, s.rows.length])).toEqual([[null, 3], ['Group', 2]])
  })
  it('leaves a hidden option out of the list', () => {
    const f = flatten([{ value: '', label: '+', hidden: true }, { value: 'p', label: 'Mix' }])
    expect(f.rows.map(r => r.label)).toEqual(['Mix'])
  })
  it('drops a group with nothing to show', () => {
    expect(flatten([{ label: 'Empty', options: [] }]).sections).toEqual([])
  })
})

describe('values', () => {
  it('matches by identity, so null and numbers stay what they are', () => {
    const f = flatten([{ value: null, label: 'Server default' }, { value: 5, label: 'Five' }, { value: '5', label: 'Text five' }])
    expect(indexOfValue(f.rows, null)).toBe(0)
    expect(indexOfValue(f.rows, 5)).toBe(1)
    expect(indexOfValue(f.rows, '5')).toBe(2)
    expect(indexOfValue(f.rows, 'gone')).toBe(-1)
  })
})

describe('stepping', () => {
  it('skips disabled rows', () => {
    expect(stepEnabled(rows, 1, 1)).toBe(3)
    expect(stepEnabled(rows, 3, -1)).toBe(1)
  })
  it('stops at the ends rather than wrapping, like a native select', () => {
    expect(stepEnabled(rows, 4, 1)).toBe(4)
    expect(stepEnabled(rows, 0, -1)).toBe(0)
  })
  it('moves several rows at once for Page Up and Down, clamped', () => {
    expect(stepEnabled(rows, 0, 10)).toBe(4)
    expect(stepEnabled(rows, 4, -10)).toBe(0)
  })
  it('knows the first and last row that can be chosen', () => {
    const f = flatten([{ value: 1, label: 'a', disabled: true }, { value: 2, label: 'b' }, { value: 3, label: 'c', disabled: true }])
    expect(firstEnabled(f.rows)).toBe(1)
    expect(lastEnabled(f.rows)).toBe(1)
    expect(firstEnabled([])).toBe(-1)
  })
})

describe('type-ahead', () => {
  it('finds the first row starting with what was typed, ignoring case', () => {
    expect(typeAhead(rows, 'al', 0)).toBe(1)
    expect(typeAhead(rows, 'CH', 0)).toBe(3)
  })
  it('the same letter again walks through the rows that start with it', () => {
    expect(typeAhead(rows, 'c', 0)).toBe(3)
    expect(typeAhead(rows, 'cc', 3)).toBe(4)
    expect(typeAhead(rows, 'ccc', 4)).toBe(3)
  })
  it('never lands on a disabled row, and says so when nothing matches', () => {
    expect(typeAhead(rows, 'b', 0)).toBe(-1)
    expect(typeAhead(rows, 'zz', 0)).toBe(-1)
  })
})

describe('keys on a closed select', () => {
  it.each(['Enter', ' ', 'ArrowDown', 'ArrowUp'])('%j opens on the selected row', k => {
    expect(keyAction(key(k), state({ selected: 3 }))).toEqual({ type: 'open', active: 3 })
  })
  it('opens on the first enabled row when nothing is selected', () => {
    expect(keyAction(key('Enter'), state({ selected: -1 }))).toEqual({ type: 'open', active: 0 })
  })
  it('Home and End open at the ends', () => {
    expect(keyAction(key('Home'), state({ selected: 3 }))).toEqual({ type: 'open', active: 0 })
    expect(keyAction(key('End'), state({ selected: 0 }))).toEqual({ type: 'open', active: 4 })
  })
  it('a letter opens on the row it spells', () => {
    expect(keyAction(key('a'), state())).toEqual({ type: 'open', active: 1, typed: 'a' })
  })
  it('leaves Tab, Escape and shortcuts alone', () => {
    expect(keyAction(key('Tab'), state())).toBeNull()
    expect(keyAction(key('Escape'), state())).toBeNull()
    expect(keyAction(key('k', { ctrlKey: true }), state())).toBeNull()
    expect(keyAction(key('k', { metaKey: true }), state())).toBeNull()
    expect(keyAction(key('ArrowDown', { altKey: false, ctrlKey: true }), state())).toBeNull()
  })
})

describe('keys on an open select', () => {
  const open = (over: Partial<KeyState> = {}) => state({ open: true, active: 1, ...over })
  it('arrows, Home, End and the page keys move', () => {
    expect(keyAction(key('ArrowDown'), open())).toEqual({ type: 'move', active: 3 })
    expect(keyAction(key('ArrowUp'), open())).toEqual({ type: 'move', active: 0 })
    expect(keyAction(key('Home'), open({ active: 4 }))).toEqual({ type: 'move', active: 0 })
    expect(keyAction(key('End'), open())).toEqual({ type: 'move', active: 4 })
    expect(keyAction(key('PageDown'), open())).toEqual({ type: 'move', active: 4 })
    expect(keyAction(key('PageUp'), open({ active: 4 }))).toEqual({ type: 'move', active: 0 })
  })
  it('Enter and Space choose the active row', () => {
    expect(keyAction(key('Enter'), open())).toEqual({ type: 'choose', active: 1, passKey: false })
    expect(keyAction(key(' '), open())).toEqual({ type: 'choose', active: 1, passKey: false })
  })
  it('Space belongs to the search while one is being typed', () => {
    expect(keyAction(key(' '), open({ typed: 'server' }))).toEqual({ type: 'type', active: 1, typed: 'server ' })
  })
  it('Tab chooses and lets focus move on', () => {
    expect(keyAction(key('Tab'), open())).toEqual({ type: 'choose', active: 1, passKey: true })
  })
  it('Alt+ArrowUp chooses and closes', () => {
    expect(keyAction(key('ArrowUp', { altKey: true }), open())).toEqual({ type: 'choose', active: 1, passKey: false })
  })
  it('Escape closes without choosing', () => {
    expect(keyAction(key('Escape'), open())).toEqual({ type: 'close' })
  })
  it('typing moves to the match and remembers what was typed', () => {
    expect(keyAction(key('c'), open())).toEqual({ type: 'type', active: 3, typed: 'c' })
    expect(keyAction(key('e'), open({ active: 3, typed: 'c' }))).toEqual({ type: 'type', active: 4, typed: 'ce' })
    // Nothing matches: stay where it is.
    expect(keyAction(key('z'), open())).toEqual({ type: 'type', active: 1, typed: 'z' })
  })
})

describe('placing the list', () => {
  const vp = { width: 1000, height: 600 }
  const trigger = { left: 100, top: 100, right: 340, bottom: 136 }
  const list = { width: 240, height: 200 }

  it('sits under the trigger, at least as wide as it', () => {
    expect(placeList(trigger, list, vp)).toEqual({ left: 100, top: 140, maxHeight: 320, up: false, rtl: false })
  })
  it('flips above when there is no room below', () => {
    const low = { left: 100, top: 540, right: 340, bottom: 576 }
    expect(placeList(low, list, vp)).toEqual({ left: 100, top: 336, maxHeight: 320, up: true, rtl: false })
  })
  it('takes the roomier side and shrinks to fit when neither side is enough', () => {
    const short = { width: 1000, height: 300 }
    const p = placeList({ left: 100, top: 170, right: 340, bottom: 206 }, { width: 240, height: 320 }, short)
    expect(p.up).toBe(true)
    expect(p.maxHeight).toBe(158)        // 170 - 4 gap - 8 edge
    expect(p.top).toBe(8)
  })
  it('stays below when the list fits there, even with more room above', () => {
    const mid = { left: 100, top: 360, right: 340, bottom: 396 }
    expect(placeList(mid, { width: 240, height: 120 }, vp).up).toBe(false)
  })
  it('is pulled back inside the right and left edges', () => {
    expect(placeList({ left: 900, top: 100, right: 990, bottom: 136 }, list, vp).left).toBe(752)
    expect(placeList({ left: -30, top: 100, right: 60, bottom: 136 }, list, vp).left).toBe(8)
  })
  it('lines up with the right edge of the trigger in a right-to-left page', () => {
    const p = placeList({ left: 400, top: 100, right: 500, bottom: 136 }, list, vp, true)
    expect(p.left).toBe(260)
    expect(p.rtl).toBe(true)
  })
})
