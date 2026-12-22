/**
 * The keys bound to mute and deafen, and who listens for them.
 *
 * In the desktop app the shell does: it keeps the chords, listens while the app
 * is in the background, and tells this page which action fired. A browser tab
 * cannot listen outside itself, so there the chords live in localStorage and
 * work while the tab is focused. So does an app from before keybinds.
 */
import { reactive } from 'vue'
import { appBridge, type BindStatus, type ShellKeybindState } from './desktopBridge'
import {
  KEYBIND_ACTIONS, MOUSE4, MOUSE5, isTypingKey, matchPress, parseKeybinds, readMouse, refusal, sameChord, vkOf,
  type Chord, type KeybindAction, type Keybinds, type Refusal,
} from './keybinds'

const STORE_KEY = 'sk_keybinds'

export type KeybindMode = 'shell' | 'tab' | 'old-app'

/** The desktop app's keybind calls, when it has them. */
const shell = () => (inDesktopApp() ? appBridge()?.keybinds ?? null : null)
const inDesktopApp = () => !!(globalThis as { skycordDesktop?: unknown }).skycordDesktop
const modeNow = (): KeybindMode => (shell() ? 'shell' : inDesktopApp() ? 'old-app' : 'tab')

export const keybindView = reactive<{
  mode: KeybindMode
  binds: Keybinds
  status: Partial<Record<KeybindAction, BindStatus>>
  /** Mouse side buttons can be bound here. */
  mouse: boolean
}>({ mode: 'tab', binds: {}, status: {}, mouse: true })

const apply = (s: ShellKeybindState) => {
  keybindView.binds = s.binds
  keybindView.status = s.status
  keybindView.mouse = s.mouse
}

const readStored = (): Keybinds => {
  try { return parseKeybinds(JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null')) } catch { return {} }
}

/** What an app from before keybinds can use: its window goes Back and Forward
 *  on the side buttons whatever the page does, so those are left out. */
const usable = (binds: Keybinds, mouse: boolean): Keybinds => (mouse ? binds : Object.fromEntries(
  Object.entries(binds).filter(([, c]) => c.vk !== MOUSE4 && c.vk !== MOUSE5)))

export const loadKeybinds = async (): Promise<void> => {
  keybindView.mode = modeNow()
  const app = shell()
  if (app) {
    const s = await app.get().catch(() => null)
    if (s) apply(s)
    return
  }
  const mouse = keybindView.mode !== 'old-app'
  apply({ binds: usable(readStored(), mouse), status: {}, mouse })
}

/** Bind a chord to an action, or clear it with null. Answers why not. */
export const setKeybind = async (action: KeybindAction, chord: Chord | null): Promise<Refusal | null> => {
  const app = shell()
  if (app) {
    // A plain object: a reactive one cannot cross into the app.
    const r = await app.set(action, chord && { vk: chord.vk, ctrl: chord.ctrl, alt: chord.alt, shift: chord.shift })
    if (!r) return 'unknown-key'
    apply(r.state)
    return r.refused
  }
  const next = readStored()
  if (!chord) delete next[action]
  else {
    const why = refusal(chord)
    if (why) return why
    const clash = KEYBIND_ACTIONS.some(({ id }) => id !== action && next[id] && sameChord(next[id]!, chord))
    if (clash) return 'in-use'
    next[action] = { ...chord }
  }
  localStorage.setItem(STORE_KEY, JSON.stringify(next))
  keybindView.binds = usable(next, keybindView.mouse)
  return null
}

let recording = false
/** A key is being recorded: nothing fires, here or in the shell. */
export const setRecording = (on: boolean): void => {
  recording = on
  shell()?.recording(on)
}

/** The chords that can actually fire. One the computer would not give up, or
 *  cannot listen for, leaves the built-in shortcut it overlaps working. */
const live = (): Keybinds => {
  const out: Keybinds = {}
  for (const { id } of KEYBIND_ACTIONS) {
    const chord = keybindView.binds[id]
    if (chord && (keybindView.status[id] ?? 'ok') === 'ok') out[id] = chord
  }
  return out
}

type Mods = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey'>
const mods = (e: Mods) => ({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey })

/** AltGr reads as Ctrl+Alt, but it is typing a character. */
const typingWithAltGr = (e: KeyboardEvent): boolean =>
  !!e.getModifierState?.('AltGraph') && isTypingKey(vkOf(e))

/** The action a press belongs to. Linux registers each chord exactly; everywhere
 *  else extra modifiers are ignored. */
const claims = (vk: number, m: { ctrl: boolean; alt: boolean; shift: boolean }): KeybindAction | null => {
  const binds = live()
  const action = matchPress(binds, vk, m)
  if (!action) return null
  const exactOnly = keybindView.mode === 'shell' && !keybindView.mouse
  return !exactOnly || sameChord(binds[action]!, { vk, ...m }) ? action : null
}

/** Whether a key press belongs to a bound chord, so a built-in shortcut on
 *  the same keys must stand aside. */
export const isCustomPress = (e: KeyboardEvent): boolean =>
  !typingWithAltGr(e) && claims(vkOf(e), mods(e)) !== null

/** Page Up, Page Down, End, Home and Insert: bound on their own, they keep
 *  doing their job in a text box. */
const CARET_KEYS = new Set([0x21, 0x22, 0x23, 0x24, 0x2d])

/**
 * Listen for as long as the app view is up. Returns the call that stops it.
 * In the desktop app the page only cancels what the key would otherwise do in
 * its own window; the shell is what fires.
 */
export const startKeybinds = (handlers: Record<KeybindAction, () => void>): (() => void) => {
  const app = shell()
  keybindView.mode = modeNow()
  let stopped = false

  const onKeydown = (e: KeyboardEvent) => {
    if (recording || typingWithAltGr(e)) return
    const vk = vkOf(e)
    const action = claims(vk, mods(e))
    if (!action) return
    if (e.ctrlKey || e.altKey || !CARET_KEYS.has(vk)) e.preventDefault()
    if (!app && !e.repeat) handlers[action]()
  }
  // The side buttons are also the browser's Back and Forward, which happen on
  // the release: both halves are cancelled.
  const onMouse = (e: MouseEvent) => {
    if (recording) return
    const chord = readMouse(e)
    const action = chord && matchPress(live(), chord.vk, chord)
    if (!action) return
    e.preventDefault()
    if (!app && e.type === 'mousedown') handlers[action]()
  }
  const mouseEvents = ['mousedown', 'mouseup', 'auxclick'] as const
  // An object, not `true`: it reads the same to add and to remove everywhere.
  const CAPTURE = { capture: true }
  window.addEventListener('keydown', onKeydown, CAPTURE)
  mouseEvents.forEach(t => window.addEventListener(t, onMouse, CAPTURE))

  const off = app?.onFired(action => {
    const known = KEYBIND_ACTIONS.find(a => a.id === action)
    if (known) handlers[known.id]()
  })
  // Listening first, so what the computer refused is known when we read.
  app?.listen(true)
  void loadKeybinds().then(() => { if (stopped) keybindView.status = {} })

  return () => {
    stopped = true
    window.removeEventListener('keydown', onKeydown, CAPTURE)
    mouseEvents.forEach(t => window.removeEventListener(t, onMouse, CAPTURE))
    off?.()
    app?.listen(false)
  }
}
