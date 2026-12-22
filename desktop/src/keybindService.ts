/**
 * Listening for the bound keys, wherever the person is.
 *
 * On Windows nothing is hooked and nothing is taken from anybody: every few
 * milliseconds the shell asks whether the bound keys, and the modifiers,
 * are down, and fires on the change to down. It never asks about any other key.
 * Elsewhere the chords are registered with the system (globalShortcut), which
 * takes them from other programs and knows no mouse buttons.
 *
 * It runs only while there is a chord, the server's page is listening and no
 * key is being recorded. Electron and the addon arrive as arguments, so CI
 * tests this without either.
 */
import {
  KEYBIND_ACTIONS, MOUSE4, MOUSE5, isAction, isTypingKey, matchPress, parseKeybinds, readChord, refusal,
  sameChord, toAccelerator, type KeybindAction, type Keybinds, type Refusal,
} from './keybinds'

/** `taken`: another program holds it. `unsupported`: this system cannot listen
 *  for it. `unavailable`: listening does not work in this install at all. */
export type BindStatus = 'ok' | 'taken' | 'unsupported' | 'unavailable'

export interface KeybindState {
  binds: Keybinds
  status: Partial<Record<KeybindAction, BindStatus>>
  /** Mouse side buttons can be bound here. */
  mouse: boolean
}

export interface ServiceDeps {
  platform: string
  /** Which of these virtual keys are down; null when the addon cannot say. */
  keysDown: ((vks: number[]) => boolean[] | null) | null
  shortcuts: { register(accelerator: string, cb: () => void): boolean; unregister(accelerator: string): void }
  every(ms: number, fn: () => void): () => void
  load(): unknown
  save(binds: Keybinds): void
  fire(action: KeybindAction): void
}

/** Asked for every 10 ms; Windows' own timer step makes that about 16, often
 *  enough for any press a finger makes. Asking for 15 lands near 19, and 30 at
 *  the slow end. */
export const POLL_MS = 10

const CTRL = 0x11
const ALT = 0x12
const SHIFT = 0x10
const RIGHT_ALT = 0xa5

export const createKeybindService = (deps: ServiceDeps) => {
  const polled = deps.platform === 'win32'
  let binds = parseKeybinds(deps.load())
  let listening = false
  let recording = false
  let broken = polled && !deps.keysDown
  let stopTimer: (() => void) | null = null
  /** The keys down at the last look. Null until the first one, so a key already
   *  held when listening starts is not read as a press. */
  let held: Set<number> | null = null
  let registered: string[] = []
  const taken = new Set<KeybindAction>()

  const bound = () => KEYBIND_ACTIONS.filter(a => binds[a])

  const poll = () => {
    const keys = [...new Set(bound().map(a => binds[a]!.vk))]
    const asked = [...keys, CTRL, ALT, SHIFT, RIGHT_ALT]
    const answer = deps.keysDown!(asked)
    if (!answer) { broken = true; apply(); return }
    const down = new Set(asked.filter((_, i) => answer[i]))
    if (held) {
      const mods = { ctrl: down.has(CTRL), alt: down.has(ALT), shift: down.has(SHIFT) }
      // AltGr reads as Ctrl+Alt with the right Alt down. It is how many layouts
      // type @ and accented letters, so it must not fire a chord on such a key.
      const altGr = mods.ctrl && down.has(RIGHT_ALT)
      for (const vk of keys) {
        if (!down.has(vk) || held.has(vk) || (altGr && isTypingKey(vk))) continue
        const action = matchPress(binds, vk, mods)
        if (action) deps.fire(action)
      }
    }
    held = down
  }

  const stop = () => {
    stopTimer?.()
    stopTimer = null
    for (const accelerator of registered) deps.shortcuts.unregister(accelerator)
    registered = []
  }

  const register = () => {
    for (const action of bound()) {
      const accelerator = toAccelerator(binds[action]!)
      if (!accelerator) continue
      let ok = false
      try { ok = deps.shortcuts.register(accelerator, () => deps.fire(action)) } catch { /* not ok */ }
      if (ok) { registered.push(accelerator); taken.delete(action) } else taken.add(action)
    }
  }

  const apply = () => {
    stop()
    if (!listening || recording || !bound().length) return
    if (!polled) register()
    else if (!broken) {
      held = null
      stopTimer = deps.every(POLL_MS, poll)
    }
  }

  const statusOf = (action: KeybindAction): BindStatus => {
    if (polled) return broken ? 'unavailable' : 'ok'
    if (!toAccelerator(binds[action]!)) return 'unsupported'
    return taken.has(action) ? 'taken' : 'ok'
  }

  const state = (): KeybindState => ({
    binds: { ...binds },
    status: Object.fromEntries(bound().map(a => [a, statusOf(a)])),
    mouse: polled,
  })

  const set = (action: unknown, value: unknown): { state: KeybindState; refused: Refusal | null } => {
    const answer = (refused: Refusal | null) => ({ state: state(), refused })
    if (!isAction(action)) return answer('unknown-key')
    const next = { ...binds }
    if (value === null) delete next[action]
    else {
      const chord = readChord(value)
      const why = chord ? refusal(chord) : 'unknown-key'
      if (!chord || why) return answer(why ?? 'unknown-key')
      // Only the poll can hear a mouse button.
      if (!polled && (chord.vk === MOUSE4 || chord.vk === MOUSE5)) return answer('unknown-key')
      if (bound().some(a => a !== action && sameChord(binds[a]!, chord))) return answer('in-use')
      next[action] = chord
    }
    binds = next
    taken.delete(action)
    // In force first: a save that fails is reported, not half applied.
    apply()
    deps.save(binds)
    return answer(null)
  }

  return {
    state,
    set,
    listen(on: boolean) { if (listening !== on) { listening = on; apply() } },
    recording(on: boolean) { if (recording !== on) { recording = on; apply() } },
    /** Whether a side button is ours just now, so Back/Forward should not happen on it. */
    usesSideButton(dir: 'back' | 'forward'): boolean {
      const vk = dir === 'back' ? MOUSE4 : MOUSE5
      return polled && listening && (recording || (!broken && bound().some(a => binds[a]!.vk === vk)))
    },
  }
}

export type KeybindService = ReturnType<typeof createKeybindService>
