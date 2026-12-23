/**
 * The logic behind AppSelect, kept free of the DOM so it can be tested: the
 * option list, where the arrows and type-ahead go, what each key does, and
 * where the list sits on screen.
 */
export type SelectValue = string | number | boolean | null

export interface SelectOption {
  value: SelectValue
  label: string
  disabled?: boolean
  /** Shown on the closed control when selected, but not offered in the list. */
  hidden?: boolean
}
export interface SelectGroup { label: string; options: SelectOption[] }
export type SelectItem = SelectOption | SelectGroup

export interface SelectRow extends SelectOption { index: number }
export interface SelectSection { label: string | null; rows: SelectRow[] }

const isGroup = (i: SelectItem): i is SelectGroup => 'options' in i

/** Every row that can be seen, numbered in order, and the same rows by group. */
export const flatten = (items: SelectItem[]): { rows: SelectRow[]; sections: SelectSection[] } => {
  const rows: SelectRow[] = []
  const sections: SelectSection[] = []
  const add = (o: SelectOption, section: SelectSection) => {
    if (o.hidden) return
    const row = { ...o, index: rows.length }
    rows.push(row)
    section.rows.push(row)
  }
  let loose: SelectSection | null = null
  for (const item of items) {
    if (isGroup(item)) {
      const section: SelectSection = { label: item.label, rows: [] }
      item.options.forEach(o => add(o, section))
      if (section.rows.length) { sections.push(section); loose = null }
      continue
    }
    if (item.hidden) continue
    if (!loose) { loose = { label: null, rows: [] }; sections.push(loose) }
    add(item, loose)
  }
  return { rows, sections }
}

export const indexOfValue = (rows: SelectRow[], value: SelectValue): number =>
  rows.findIndex(r => r.value === value)

export const firstEnabled = (rows: SelectRow[]): number => rows.findIndex(r => !r.disabled)
export const lastEnabled = (rows: SelectRow[]): number => {
  for (let i = rows.length - 1; i >= 0; i--) if (!rows[i].disabled) return i
  return -1
}

/** Move `delta` enabled rows from `from`, stopping at the ends (no wrap). */
export const stepEnabled = (rows: SelectRow[], from: number, delta: number): number => {
  const dir = Math.sign(delta)
  let at = from
  let left = Math.abs(delta)
  for (let i = from + dir; left > 0 && i >= 0 && i < rows.length; i += dir) {
    if (rows[i].disabled) continue
    at = i
    left--
  }
  return at
}

/**
 * The row that `typed` spells, or -1. One letter pressed again and again walks
 * through the rows starting with it, as a native select does; a longer word
 * may stay on the row it is already on.
 */
export const typeAhead = (rows: SelectRow[], typed: string, from: number): number => {
  const needle = typed.toLocaleLowerCase()
  if (!needle) return -1
  const repeat = needle.split('').every(c => c === needle[0])
  const search = repeat ? needle[0] : needle
  const start = Math.max(0, repeat ? from + 1 : from)
  for (let n = 0; n < rows.length; n++) {
    const row = rows[(start + n) % rows.length]
    if (!row.disabled && row.label.toLocaleLowerCase().startsWith(search)) return row.index
  }
  return -1
}

export interface KeyState {
  open: boolean
  /** The highlighted row while open. */
  active: number
  /** The row holding the value, -1 when the value is not in the list. */
  selected: number
  rows: SelectRow[]
  /** What type-ahead has collected so far. */
  typed: string
}
export type KeyInput = { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }
export type KeyAction =
  | { type: 'open'; active: number; typed?: string }
  | { type: 'move'; active: number }
  | { type: 'type'; active: number; typed: string }
  /** `passKey`: let the key do its own work too (Tab still moves focus). */
  | { type: 'choose'; active: number; passKey: boolean }
  | { type: 'close' }

const PAGE = 10

/** What a key on the focused control should do, or null to leave it alone. */
export const keyAction = (e: KeyInput, s: KeyState): KeyAction | null => {
  if (e.ctrlKey || e.metaKey) return null
  const printable = e.key.length === 1 && !e.altKey

  if (!s.open) {
    const at = s.rows[s.selected] && !s.rows[s.selected].disabled ? s.selected : firstEnabled(s.rows)
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') return { type: 'open', active: at }
    if (e.key === 'Home') return { type: 'open', active: firstEnabled(s.rows) }
    if (e.key === 'End') return { type: 'open', active: lastEnabled(s.rows) }
    if (printable) {
      const hit = typeAhead(s.rows, e.key, s.selected)
      return { type: 'open', active: hit >= 0 ? hit : at, typed: e.key }
    }
    return null
  }

  const move = (active: number): KeyAction => ({ type: 'move', active })
  if (e.altKey) return e.key === 'ArrowUp' ? { type: 'choose', active: s.active, passKey: false } : null
  switch (e.key) {
    case 'ArrowDown': return move(stepEnabled(s.rows, s.active, 1))
    case 'ArrowUp':   return move(stepEnabled(s.rows, s.active, -1))
    case 'PageDown':  return move(stepEnabled(s.rows, s.active, PAGE))
    case 'PageUp':    return move(stepEnabled(s.rows, s.active, -PAGE))
    case 'Home':      return move(firstEnabled(s.rows))
    case 'End':       return move(lastEnabled(s.rows))
    case 'Enter':     return { type: 'choose', active: s.active, passKey: false }
    case 'Tab':       return { type: 'choose', active: s.active, passKey: true }
    case 'Escape':    return { type: 'close' }
  }
  if (e.key === ' ' && !s.typed) return { type: 'choose', active: s.active, passKey: false }
  if (printable) {
    const typed = s.typed + e.key
    const hit = typeAhead(s.rows, typed, s.active)
    return { type: 'type', active: hit >= 0 ? hit : s.active, typed }
  }
  return null
}

type Box = { left: number; top: number; right: number; bottom: number }

/** Between the control and the list, and between the list and the window edge. */
const GAP = 4
const EDGE = 8
export const MAX_LIST_HEIGHT = 320

/**
 * Where the list goes, in viewport pixels: under the control, or above it when
 * it does not fit below and there is more room above; never past an edge.
 */
export const placeList = (
  trigger: Box, list: { width: number; height: number }, viewport: { width: number; height: number }, rtl = false,
): { left: number; top: number; maxHeight: number; up: boolean; rtl: boolean } => {
  const below = viewport.height - trigger.bottom - GAP - EDGE
  const above = trigger.top - GAP - EDGE
  const wanted = Math.min(list.height, MAX_LIST_HEIGHT)
  const up = wanted > below && above > below
  const maxHeight = Math.max(0, Math.min(MAX_LIST_HEIGHT, up ? above : below))
  const top = up ? trigger.top - GAP - Math.min(wanted, maxHeight) : trigger.bottom + GAP
  const width = Math.max(list.width, trigger.right - trigger.left)
  const wantedLeft = rtl ? trigger.right - width : trigger.left
  const left = Math.max(EDGE, Math.min(wantedLeft, viewport.width - width - EDGE))
  return { left, top, maxHeight, up, rtl }
}
