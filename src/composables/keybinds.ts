/**
 * The page's side of keybinds: the actions, what may be bound to them, reading
 * a press while one is being recorded, and naming a chord.
 *
 * The rules mirror desktop/src/keybinds.ts, which is the copy that counts: the
 * shell does not trust the page, and the web client cannot import from desktop/.
 * A test holds the two together, so the page never offers a key the shell then
 * refuses.
 *
 * A key is its Windows virtual-key code, which is what KeyboardEvent.keyCode
 * reports: the key the layout gives, not the position on the board.
 */

/** A new action is one line here, one in the shell's list, and a handler. */
export const KEYBIND_ACTIONS = [
  { id: 'toggleMute', label: 'Toggle mute' },
  { id: 'toggleDeafen', label: 'Toggle deafen' },
] as const
export type KeybindAction = typeof KEYBIND_ACTIONS[number]['id']

export interface Chord { vk: number; ctrl: boolean; alt: boolean; shift: boolean }
export type Keybinds = Partial<Record<KeybindAction, Chord>>
export type Refusal = 'unknown-key' | 'typing-key' | 'reserved' | 'in-use'

export const MOUSE4 = 0x05
export const MOUSE5 = 0x06

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const F_KEYS = range(0x70, 0x87)
const DIGITS = range(0x30, 0x39)
const LETTERS = range(0x41, 0x5a)

const ON_ITS_OWN = new Set<number>([
  MOUSE4, MOUSE5, ...F_KEYS,
  0x13, 0x14, 0x21, 0x22, 0x23, 0x24, 0x2d, 0x5d, 0x90, 0x91,
])
const NEEDS_MODIFIER = new Set<number>([
  ...DIGITS, ...LETTERS,
  0x08, 0x09, 0x0d, 0x20, 0x2e,
  0x25, 0x26, 0x27, 0x28,
  ...range(0x60, 0x6b), 0x6d, 0x6e, 0x6f,
  ...range(0xba, 0xc0), ...range(0xdb, 0xdf), 0xe2,
])

const key = (c: Chord) => `${c.vk}|${+c.ctrl}${+c.alt}${+c.shift}`
const ctrlOf = (vk: number) => key({ vk, ctrl: true, alt: false, shift: false })
const altOf = (vk: number) => key({ vk, ctrl: false, alt: true, shift: false })
const RESERVED = new Set<string>([
  ...[0x41, 0x43, 0x56, 0x58, 0x5a].map(ctrlOf),
  ctrlOf(0x4b),
  altOf(0x26), altOf(0x28),
  altOf(0x09), altOf(0x73),
  key({ vk: 0x2e, ctrl: true, alt: true, shift: false }),
  altOf(0x25), altOf(0x27),
  ctrlOf(0x0d), altOf(0x0d),
])

export const refusal = (c: Chord): Exclude<Refusal, 'in-use'> | null => {
  const bare = ON_ITS_OWN.has(c.vk)
  if (!bare && !NEEDS_MODIFIER.has(c.vk)) return 'unknown-key'
  if (RESERVED.has(key(c))) return 'reserved'
  return !bare && !c.ctrl && !c.alt ? 'typing-key' : null
}

/** A key that types or edits: what AltGr must be left to do. */
export const isTypingKey = (vk: number): boolean => NEEDS_MODIFIER.has(vk)

export const sameChord = (a: Chord, b: Chord): boolean => key(a) === key(b)

/** Extra modifiers are ignored; of two matches the one asking for more wins. */
export const matchPress = (
  binds: Keybinds, vk: number, mods: { ctrl: boolean; alt: boolean; shift: boolean },
): KeybindAction | null => {
  let best: KeybindAction | null = null
  let most = -1
  for (const { id } of KEYBIND_ACTIONS) {
    const c = binds[id]
    if (!c || c.vk !== vk || (c.ctrl && !mods.ctrl) || (c.alt && !mods.alt) || (c.shift && !mods.shift)) continue
    const count = +c.ctrl + +c.alt + +c.shift
    if (count > most) { best = id; most = count }
  }
  return best
}

const readChord = (v: unknown): Chord | null => {
  if (!v || typeof v !== 'object') return null
  const { vk, ctrl, alt, shift } = v as Record<string, unknown>
  if (!Number.isInteger(vk) || typeof ctrl !== 'boolean' || typeof alt !== 'boolean' || typeof shift !== 'boolean') return null
  return { vk: vk as number, ctrl, alt, shift }
}

/** Stored bindings (a browser keeps its own), keeping only what is allowed. */
export const parseKeybinds = (v: unknown): Keybinds => {
  const out: Keybinds = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const { id } of KEYBIND_ACTIONS) {
    const chord = readChord((v as Record<string, unknown>)[id])
    if (!chord || refusal(chord)) continue
    if (Object.values(out).some(other => sameChord(other, chord))) continue
    out[id] = chord
  }
  return out
}

/** What a key going down means while a bind is being recorded. */
export type Press =
  | { kind: 'chord'; chord: Chord }
  | { kind: 'waiting' }        // a modifier on its own: the key is still to come
  | { kind: 'cancel' }
  | { kind: 'windows-key' }

/** Shift, Ctrl, Alt, the Windows keys and AltGr. */
const MODIFIER_CODES = new Set([16, 17, 18, 91, 92, 224, 225])
/** Firefox numbers three punctuation keys its own way. */
const FIREFOX_CODES: Record<number, number> = { 59: 0xba, 61: 0xbb, 173: 0xbd }

export const vkOf = (e: Pick<KeyboardEvent, 'keyCode'>): number => FIREFOX_CODES[e.keyCode] ?? e.keyCode

export const readPress = (
  e: Pick<KeyboardEvent, 'keyCode' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>,
): Press => {
  if (MODIFIER_CODES.has(e.keyCode)) return { kind: 'waiting' }
  if (e.metaKey) return { kind: 'windows-key' }
  if (e.keyCode === 27 && !e.ctrlKey && !e.altKey && !e.shiftKey) return { kind: 'cancel' }
  return { kind: 'chord', chord: { vk: vkOf(e), ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey } }
}

/** A side button as a chord, or null for the others. */
export const readMouse = (
  e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): Chord | null => {
  if (e.button !== 3 && e.button !== 4) return null
  return { vk: e.button === 3 ? MOUSE4 : MOUSE5, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }
}

const NAMES = new Map<number, string>([
  [MOUSE4, 'Mouse 4'], [MOUSE5, 'Mouse 5'],
  [0x08, 'Backspace'], [0x09, 'Tab'], [0x0d, 'Enter'], [0x13, 'Pause'], [0x14, 'Caps Lock'], [0x20, 'Space'],
  [0x21, 'Page Up'], [0x22, 'Page Down'], [0x23, 'End'], [0x24, 'Home'],
  [0x25, '←'], [0x26, '↑'], [0x27, '→'], [0x28, '↓'], [0x2d, 'Insert'], [0x2e, 'Delete'], [0x5d, 'Menu'],
  ...[...DIGITS, ...LETTERS].map(vk => [vk, String.fromCharCode(vk)] as [number, string]),
  ...range(0x60, 0x69).map(vk => [vk, `Num ${vk - 0x60}`] as [number, string]),
  [0x6a, 'Num *'], [0x6b, 'Num +'], [0x6d, 'Num -'], [0x6e, 'Num .'], [0x6f, 'Num /'],
  ...F_KEYS.map(vk => [vk, `F${vk - 0x6f}`] as [number, string]),
  [0x90, 'Num Lock'], [0x91, 'Scroll Lock'],
  [0xba, ';'], [0xbb, '='], [0xbc, ','], [0xbd, '-'], [0xbe, '.'], [0xbf, '/'], [0xc0, '`'],
  [0xdb, '['], [0xdc, '\\'], [0xdd, ']'], [0xde, "'"],
])

/** The chord's keys as they are shown, modifiers first. */
export const chordLabels = (c: Chord): string[] => [
  ...(c.ctrl ? ['Ctrl'] : []), ...(c.alt ? ['Alt'] : []), ...(c.shift ? ['Shift'] : []),
  NAMES.get(c.vk) ?? `Key ${c.vk}`,
]

export const refusalText = (why: Refusal, otherLabel = ''): string => {
  switch (why) {
    case 'typing-key': return 'That key is used for typing. Hold Ctrl or Alt with it, or pick an F-key or a mouse side button.'
    case 'reserved': return 'Skycord or your computer already uses that combination.'
    case 'in-use': return `Already used for ${otherLabel}.`
    default: return "That key can't be used."
  }
}
