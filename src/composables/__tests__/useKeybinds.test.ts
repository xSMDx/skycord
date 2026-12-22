/**
 * Where the bound keys are kept and who listens for them: the desktop shell
 * when there is one, this tab otherwise. One press must never toggle twice.
 */
/// <reference types="node" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'

type Bridge = ReturnType<typeof shellBridge>

const F8 = { vk: 0x77, ctrl: false, alt: false, shift: false }
const F9 = { vk: 0x78, ctrl: false, alt: false, shift: false }
const MOUSE4 = { vk: 0x05, ctrl: false, alt: false, shift: false }
const KEY = 'sk_keybinds'

let store: Map<string, string>
let win: EventTarget

const shellBridge = (state: { binds: object; status: object; mouse: boolean }) => {
  let fired: ((a: unknown) => void) | null = null
  const calls: unknown[][] = []
  const keybinds = {
    get: async () => state,
    set: vi.fn(async (_action: string, _chord: unknown) => ({ state, refused: null as string | null })),
    listen: (on: boolean) => { calls.push(['listen', on]) },
    recording: (on: boolean) => { calls.push(['recording', on]) },
    onFired: (cb: (a: unknown) => void) => { fired = cb; return () => { fired = null } },
  }
  return { keybinds, calls, fire: (a: unknown) => fired?.(a) }
}

const load = async (bridge?: Bridge | 'old-app') => {
  vi.resetModules()
  if (bridge) {
    vi.stubGlobal('skycordDesktop', {
      changeInstance: () => {},
      ...(bridge === 'old-app' ? {} : { keybinds: bridge.keybinds }),
    })
  }
  return import('../useKeybinds')
}

const press = (type: string, props: Record<string, unknown>) => {
  const e = new Event(type, { cancelable: true })
  const all = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, ...props }
  for (const [k, v] of Object.entries(all)) Object.defineProperty(e, k, { value: v })
  win.dispatchEvent(e)
  return e
}
const key = (keyCode: number, extra: Record<string, unknown> = {}) => press('keydown', { keyCode, ...extra })

const handlers = () => ({ toggleMute: vi.fn(), toggleDeafen: vi.fn() })
const settle = () => new Promise(r => setTimeout(r, 0))

beforeEach(() => {
  store = new Map()
  win = new EventTarget()
  vi.stubGlobal('window', win)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('in a browser', () => {
  const bound = (binds: object) => store.set(KEY, JSON.stringify(binds))

  it('fires once on the bound key, not again while it repeats', async () => {
    bound({ toggleMute: F8 })
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    expect(key(0x77).defaultPrevented).toBe(true)
    key(0x77, { repeat: true })
    expect(h.toggleMute).toHaveBeenCalledTimes(1)
    expect(h.toggleDeafen).not.toHaveBeenCalled()
    expect(m.keybindView.mode).toBe('tab')
  })

  it('leaves other keys alone', async () => {
    bound({ toggleMute: F8 })
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    expect(key(0x78).defaultPrevented).toBe(false)
    expect(h.toggleMute).not.toHaveBeenCalled()
  })

  it('does nothing while a key is being recorded', async () => {
    bound({ toggleMute: F8 })
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    m.setRecording(true)
    key(0x77)
    m.setRecording(false)
    expect(h.toggleMute).not.toHaveBeenCalled()
  })

  it('fires a side button and keeps the browser from going Back', async () => {
    bound({ toggleDeafen: MOUSE4 })
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    expect(press('mousedown', { button: 3 }).defaultPrevented).toBe(true)
    expect(press('mouseup', { button: 3 }).defaultPrevented).toBe(true)
    expect(press('mouseup', { button: 4 }).defaultPrevented).toBe(false)
    expect(h.toggleDeafen).toHaveBeenCalledTimes(1)
  })

  it('stops listening when stopped', async () => {
    bound({ toggleMute: F8 })
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)()
    key(0x77)
    expect(h.toggleMute).not.toHaveBeenCalled()
  })

  it('saves what is set, and refuses what is not allowed', async () => {
    const m = await load()
    await m.loadKeybinds()
    expect(await m.setKeybind('toggleMute', F8)).toBeNull()
    expect(JSON.parse(store.get(KEY)!)).toEqual({ toggleMute: F8 })
    expect(await m.setKeybind('toggleDeafen', F8)).toBe('in-use')
    expect(await m.setKeybind('toggleDeafen', { ...F8, vk: 0x4d })).toBe('typing-key')
    expect(m.keybindView.binds).toEqual({ toggleMute: F8 })
    expect(await m.setKeybind('toggleMute', null)).toBeNull()
    expect(JSON.parse(store.get(KEY)!)).toEqual({})
  })

  it('reads nothing from a broken stored value', async () => {
    store.set(KEY, '{oops')
    const m = await load()
    await m.loadKeybinds()
    expect(m.keybindView.binds).toEqual({})
  })
})

describe('in the desktop app', () => {
  const state = (status: object = { toggleMute: 'ok' }) => ({ binds: { toggleMute: F8 }, status, mouse: true })

  it('asks the shell to listen and runs what it says fired', async () => {
    const shell = shellBridge(state())
    const m = await load(shell)
    const h = handlers()
    m.startKeybinds(h)
    await settle()
    expect(shell.calls).toEqual([['listen', true]])
    expect(m.keybindView.mode).toBe('shell')
    shell.fire('toggleMute')
    shell.fire('quit')
    expect(h.toggleMute).toHaveBeenCalledTimes(1)
  })

  it('never fires from the page itself: the shell already did', async () => {
    const m = await load(shellBridge(state()))
    const h = handlers()
    m.startKeybinds(h)
    await settle()
    expect(key(0x77).defaultPrevented).toBe(true)
    expect(h.toggleMute).not.toHaveBeenCalled()
  })

  it('tells the shell to stop when stopped, and stops hearing it', async () => {
    const shell = shellBridge(state())
    const m = await load(shell)
    const h = handlers()
    const stop = m.startKeybinds(h)
    await settle()
    stop()
    shell.fire('toggleMute')
    expect(shell.calls).toEqual([['listen', true], ['listen', false]])
    expect(h.toggleMute).not.toHaveBeenCalled()
  })

  it('hands the chord to the shell and reports its refusal', async () => {
    const shell = shellBridge(state())
    shell.keybinds.set.mockResolvedValueOnce({ state: state(), refused: 'reserved' })
    const m = await load(shell)
    expect(await m.setKeybind('toggleDeafen', F9)).toBe('reserved')
    expect(shell.keybinds.set).toHaveBeenCalledWith('toggleDeafen', F9)
  })

  it.each(['taken', 'unsupported', 'unavailable'])('leaves built-in shortcuts working for a %s chord', async status => {
    const m = await load(shellBridge(state({ toggleMute: status })))
    await m.loadKeybinds()
    expect(m.isCustomPress({ keyCode: 0x77, ctrlKey: false, altKey: false, shiftKey: false } as KeyboardEvent)).toBe(false)
  })

  it('claims a press for a working chord, extra modifiers and all', async () => {
    const m = await load(shellBridge(state()))
    await m.loadKeybinds()
    expect(m.isCustomPress({ keyCode: 0x77, ctrlKey: true, altKey: false, shiftKey: true } as KeyboardEvent)).toBe(true)
  })

  it('an app from before keybinds still answers in its own window', async () => {
    store.set(KEY, JSON.stringify({ toggleMute: F8 }))
    const m = await load('old-app')
    const h = handlers()
    m.startKeybinds(h)
    await settle()
    key(0x77)
    expect(m.keybindView.mode).toBe('old-app')
    expect(h.toggleMute).toHaveBeenCalledTimes(1)
  })
})

describe('AltGr is typing', () => {
  const altGr = { ctrlKey: true, altKey: true, getModifierState: (k: string) => k === 'AltGraph' }

  it('leaves an AltGr character alone, though it reads as Ctrl+Alt', async () => {
    store.set(KEY, JSON.stringify({ toggleMute: { vk: 0x51, ctrl: true, alt: false, shift: false } }))
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    expect(key(0x51, altGr).defaultPrevented).toBe(false)
    expect(h.toggleMute).not.toHaveBeenCalled()
  })
})

describe('a bare caret key', () => {
  it('fires and still moves the caret', async () => {
    store.set(KEY, JSON.stringify({ toggleMute: { vk: 0x24, ctrl: false, alt: false, shift: false } }))
    const m = await load()
    const h = handlers()
    m.startKeybinds(h)
    expect(key(0x24).defaultPrevented).toBe(false)
    expect(h.toggleMute).toHaveBeenCalledTimes(1)
  })
})

describe('on Linux, where extra modifiers are not ignored', () => {
  const state = { binds: { toggleMute: { vk: 0x4d, ctrl: true, alt: false, shift: false } }, status: { toggleMute: 'ok' }, mouse: false }
  const ev = (shiftKey: boolean) => ({ keyCode: 0x4d, ctrlKey: true, altKey: false, shiftKey }) as KeyboardEvent

  it('claims only the exact chord, so Ctrl+Shift+M still reaches the built-in', async () => {
    const m = await load(shellBridge(state))
    await m.loadKeybinds()
    expect(m.isCustomPress(ev(false))).toBe(true)
    expect(m.isCustomPress(ev(true))).toBe(false)
  })
})

describe('an app from before keybinds', () => {
  // Its window still goes Back on a side button, whatever the page does.
  it('offers no mouse buttons, and fires none stored', async () => {
    store.set(KEY, JSON.stringify({ toggleMute: MOUSE4 }))
    const m = await load('old-app')
    const h = handlers()
    m.startKeybinds(h)
    await settle()
    expect(press('mousedown', { button: 3 }).defaultPrevented).toBe(false)
    expect(h.toggleMute).not.toHaveBeenCalled()
    expect(m.keybindView.mouse).toBe(false)
    expect(m.keybindView.binds).toEqual({})
  })
})

describe('the app wires them to what the buttons call', () => {
  const app = readFileSync(new URL('../../views/ChatApp.vue', import.meta.url), 'utf8')

  it('mute and deafen run the same functions as the buttons and the tray', () => {
    expect(app).toMatch(/startKeybinds\(\{\s*toggleMute:\s*\(\) => onToggleMute\(\),\s*toggleDeafen:\s*\(\) => onToggleDeafen\(\),?\s*\}\)/)
  })

  it('the built-in shortcuts stand aside for a bound chord', () => {
    expect(app).toMatch(/isCustomBound:\s*isCustomPress,/)
  })
})
