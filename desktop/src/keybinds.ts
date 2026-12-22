/**
 * The rules for a keybind: what may be bound, what a press means, and what the
 * shell accepts from the page. Nothing here touches Electron or Windows, so CI
 * tests it anywhere.
 *
 * These are the rules that count. The page is a server's own web client, so it
 * cannot be trusted to hold itself to them: a server that could bind a bare
 * letter could learn what is typed in every other program. The web client has
 * the same rules (src/composables/keybinds.ts) only to explain a refusal before
 * asking; a test holds the two together.
 *
 * A key is its Windows virtual-key code: what Chromium reports as
 * KeyboardEvent.keyCode on every platform, and what GetAsyncKeyState takes.
 */

export const KEYBIND_ACTIONS = ['toggleMute', 'toggleDeafen'] as const
export type KeybindAction = typeof KEYBIND_ACTIONS[number]

export interface Chord { vk: number; ctrl: boolean; alt: boolean; shift: boolean }
export type Keybinds = Partial<Record<KeybindAction, Chord>>

/** Why a chord cannot be bound. `in-use` is another action's chord. */
export type Refusal = 'unknown-key' | 'typing-key' | 'reserved' | 'in-use'

/** The mouse's side buttons, VK_XBUTTON1 and VK_XBUTTON2. */
export const MOUSE4 = 0x05
export const MOUSE5 = 0x06

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

const F_KEYS = range(0x70, 0x87)
const DIGITS = range(0x30, 0x39)
const LETTERS = range(0x41, 0x5a)

/** Keys nobody types with, so they may be bound on their own. Pause, Caps
 *  Lock, Page Up/Down, End, Home, Insert, the menu key, Num and Scroll Lock. */
const ON_ITS_OWN = new Set<number>([
  MOUSE4, MOUSE5, ...F_KEYS,
  0x13, 0x14, 0x21, 0x22, 0x23, 0x24, 0x2d, 0x5d, 0x90, 0x91,
])

/** Keys that need Ctrl or Alt: what a person types and moves a cursor with. */
const NEEDS_MODIFIER = new Set<number>([
  ...DIGITS, ...LETTERS,
  0x08, 0x09, 0x0d, 0x20, 0x2e,          // backspace, tab, enter, space, delete
  0x25, 0x26, 0x27, 0x28,                // arrows
  ...range(0x60, 0x6b), 0x6d, 0x6e, 0x6f, // numpad
  ...range(0xba, 0xc0), ...range(0xdb, 0xdf), 0xe2, // punctuation
])

/** Chords that already mean something, as vk|ctrl|alt|shift. */
const key = (c: Chord) => `${c.vk}|${+c.ctrl}${+c.alt}${+c.shift}`
const ctrlOf = (vk: number) => key({ vk, ctrl: true, alt: false, shift: false })
const altOf = (vk: number) => key({ vk, ctrl: false, alt: true, shift: false })
const RESERVED = new Set<string>([
  // Select all, copy, paste, cut, undo: a mute on every paste is no mute key.
  ...[0x41, 0x43, 0x56, 0x58, 0x5a].map(ctrlOf),
  ctrlOf(0x4b),                              // Ctrl+K, Skycord's switcher
  altOf(0x26), altOf(0x28),                  // Alt+Up/Down, Skycord's channels
  altOf(0x09), altOf(0x73),                  // Alt+Tab, Alt+F4
  key({ vk: 0x2e, ctrl: true, alt: true, shift: false }), // Ctrl+Alt+Delete
  altOf(0x25), altOf(0x27),                  // Alt+Left/Right, the desktop app's back and forward
  ctrlOf(0x0d), altOf(0x0d),                 // the message box sends on Enter whatever is held
])

export const isAction = (v: unknown): v is KeybindAction =>
  typeof v === 'string' && (KEYBIND_ACTIONS as readonly string[]).includes(v)

/** The shape of a chord as sent or stored, or null. Says nothing of the rules. */
export const readChord = (v: unknown): Chord | null => {
  if (!v || typeof v !== 'object') return null
  const { vk, ctrl, alt, shift } = v as Record<string, unknown>
  if (!Number.isInteger(vk) || typeof ctrl !== 'boolean' || typeof alt !== 'boolean' || typeof shift !== 'boolean') return null
  return { vk: vk as number, ctrl, alt, shift }
}

export const refusal = (c: Chord): Exclude<Refusal, 'in-use'> | null => {
  const bare = ON_ITS_OWN.has(c.vk)
  if (!bare && !NEEDS_MODIFIER.has(c.vk)) return 'unknown-key'
  if (RESERVED.has(key(c))) return 'reserved'
  // Shift is not enough: Shift+M is a capital M.
  return !bare && !c.ctrl && !c.alt ? 'typing-key' : null
}

/** A key that types or edits: what AltGr must be left to do. */
export const isTypingKey = (vk: number): boolean => NEEDS_MODIFIER.has(vk)

export const sameChord = (a: Chord, b: Chord): boolean => key(a) === key(b)

/** The stored bindings, keeping only what would be accepted today. */
export const parseKeybinds = (v: unknown): Keybinds => {
  const out: Keybinds = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const action of KEYBIND_ACTIONS) {
    const chord = readChord((v as Record<string, unknown>)[action])
    if (!chord || refusal(chord)) continue
    if (Object.values(out).some(other => sameChord(other, chord))) continue
    out[action] = chord
  }
  return out
}

/**
 * The action a key going down fires, given the modifiers held with it. Extra
 * modifiers are ignored, so a bind works while sprinting on Shift; when two
 * match, the one asking for more of them wins.
 */
export const matchPress = (
  binds: Keybinds, vk: number, mods: { ctrl: boolean; alt: boolean; shift: boolean },
): KeybindAction | null => {
  let best: KeybindAction | null = null
  let most = -1
  for (const action of KEYBIND_ACTIONS) {
    const c = binds[action]
    if (!c || c.vk !== vk || (c.ctrl && !mods.ctrl) || (c.alt && !mods.alt) || (c.shift && !mods.shift)) continue
    const count = +c.ctrl + +c.alt + +c.shift
    if (count > most) { best = action; most = count }
  }
  return best
}

const ACCELERATOR_KEYS = new Map<number, string>([
  [0x08, 'Backspace'], [0x09, 'Tab'], [0x0d, 'Enter'], [0x14, 'Capslock'], [0x20, 'Space'],
  [0x21, 'PageUp'], [0x22, 'PageDown'], [0x23, 'End'], [0x24, 'Home'],
  [0x25, 'Left'], [0x26, 'Up'], [0x27, 'Right'], [0x28, 'Down'], [0x2d, 'Insert'], [0x2e, 'Delete'],
  ...[...DIGITS, ...LETTERS].map(vk => [vk, String.fromCharCode(vk)] as [number, string]),
  ...range(0x60, 0x69).map(vk => [vk, `num${vk - 0x60}`] as [number, string]),
  [0x6a, 'nummult'], [0x6b, 'numadd'], [0x6d, 'numsub'], [0x6e, 'numdec'], [0x6f, 'numdiv'],
  ...F_KEYS.map(vk => [vk, `F${vk - 0x6f}`] as [number, string]),
  [0x90, 'Numlock'], [0x91, 'Scrolllock'],
  [0xba, ';'], [0xbb, '='], [0xbc, ','], [0xbd, '-'], [0xbe, '.'], [0xbf, '/'], [0xc0, '`'],
  [0xdb, '['], [0xdc, '\\'], [0xdd, ']'], [0xde, "'"],
])

/** The chord as Electron's globalShortcut writes it, or null when it has no
 *  way to: a mouse button, Pause, the menu key. */
export const toAccelerator = (c: Chord): string | null => {
  const name = ACCELERATOR_KEYS.get(c.vk)
  if (!name) return null
  return [c.ctrl && 'Control', c.alt && 'Alt', c.shift && 'Shift', name].filter(Boolean).join('+')
}
