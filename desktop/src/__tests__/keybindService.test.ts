/**
 * The listener: when it runs, what it asks about and what it fires. Windows is
 * asked whether the bound keys are down (poll); elsewhere the chords are
 * registered with the system.
 */
import { describe, it, expect } from 'vitest'
import { createKeybindService, type ServiceDeps } from '../keybindService'
import { MOUSE4, type Chord, type KeybindAction, type Keybinds } from '../keybinds'

const chord = (vk: number, mods: Partial<Omit<Chord, 'vk'>> = {}): Chord =>
  ({ vk, ctrl: false, alt: false, shift: false, ...mods })

const F8 = chord(0x77)
const F9 = chord(0x78)

/** A service over a pretend keyboard. `tick` is one turn of the poll. */
const rig = (opts: { platform?: string; stored?: unknown; addon?: 'ok' | 'none' | 'dead'; taken?: string[] } = {}) => {
  const down = new Set<number>()
  const asked: number[][] = []
  const fired: KeybindAction[] = []
  const saved: Keybinds[] = []
  const registered = new Map<string, () => void>()
  const timers = new Set<() => void>()
  const periods: number[] = []
  const deps: ServiceDeps = {
    platform: opts.platform ?? 'win32',
    keysDown: opts.addon === 'none' ? null : vks => {
      if (opts.addon === 'dead') return null
      asked.push([...vks])
      return vks.map(vk => down.has(vk))
    },
    shortcuts: {
      register: (acc, cb) => { if (opts.taken?.includes(acc)) return false; registered.set(acc, cb); return true },
      unregister: acc => { registered.delete(acc) },
    },
    every: (ms, fn) => { periods.push(ms); timers.add(fn); return () => { timers.delete(fn) } },
    load: () => opts.stored,
    save: b => { saved.push(b) },
    fire: a => { fired.push(a) },
  }
  const service = createKeybindService(deps)
  const tick = () => { for (const t of [...timers]) t() }
  const press = (...vks: number[]) => { vks.forEach(v => down.add(v)); tick(); vks.forEach(v => down.delete(v)); tick() }
  return { service, down, asked, fired, saved, registered, timers, periods, tick, press }
}

describe('on Windows: when it listens', () => {
  it('does not listen with nothing bound, or before the page asks', () => {
    const r = rig()
    r.service.listen(true)
    expect(r.timers.size).toBe(0)
    r.service.listen(false)
    r.service.set('toggleMute', F8)
    expect(r.timers.size).toBe(0)
  })

  it('asks every 10 ms once a chord is stored and the page is listening', () => {
    const r = rig({ stored: { toggleMute: F8 } })
    r.service.listen(true)
    expect(r.timers.size).toBe(1)
    expect(r.periods).toEqual([10])
  })

  it.each([
    ['the page stops listening', (s: ReturnType<typeof rig>['service']) => s.listen(false)],
    ['a key is being recorded', (s: ReturnType<typeof rig>['service']) => s.recording(true)],
    ['the last chord is cleared', (s: ReturnType<typeof rig>['service']) => { s.set('toggleMute', null) }],
  ])('stops when %s', (_name, stop) => {
    const r = rig({ stored: { toggleMute: F8 } })
    r.service.listen(true)
    stop(r.service)
    expect(r.timers.size).toBe(0)
  })

  it('resumes when recording ends', () => {
    const r = rig({ stored: { toggleMute: F8 } })
    r.service.listen(true)
    r.service.recording(true)
    r.service.recording(false)
    expect(r.timers.size).toBe(1)
  })
})

describe('on Windows: AltGr is typing, not a chord', () => {
  const RMENU = 0xa5
  // What Windows reports while AltGr is held: Ctrl, Alt and the right Alt key.
  const altGr = [0x11, 0x12, RMENU]
  const listening = (stored: unknown) => {
    const r = rig({ stored })
    r.service.listen(true)
    r.tick()
    return r
  }

  it.each([
    ['a Ctrl chord', chord(0x51, { ctrl: true })],
    ['an Alt chord', chord(0x51, { alt: true })],
    ['a Ctrl+Alt chord', chord(0x51, { ctrl: true, alt: true })],
  ])('typing with AltGr does not fire %s on a typing key', (_name, c) => {
    const r = listening({ toggleMute: c })
    r.press(...altGr, 0x51)
    expect(r.fired).toEqual([])
  })

  it('a key that types nothing still fires with AltGr held', () => {
    const r = listening({ toggleMute: F8 })
    r.press(...altGr, 0x77)
    expect(r.fired).toEqual(['toggleMute'])
  })

  it('right Alt alone, as on a US keyboard, is still Alt', () => {
    const r = listening({ toggleMute: chord(0x51, { alt: true }) })
    r.press(0x12, RMENU, 0x51)
    expect(r.fired).toEqual(['toggleMute'])
  })
})

describe('a save that fails', () => {
  it('still applies the change, and says so by throwing', () => {
    const r = rig()
    const service = createKeybindService({
      platform: 'win32', keysDown: vks => vks.map(() => false),
      shortcuts: { register: () => true, unregister() {} },
      every: (_ms, fn) => { r.timers.add(fn); return () => { r.timers.delete(fn) } },
      load: () => undefined, save: () => { throw new Error('disk full') }, fire: () => {},
    })
    service.listen(true)
    expect(() => service.set('toggleMute', F8)).toThrow('disk full')
    expect(service.state().binds).toEqual({ toggleMute: F8 })
    expect(r.timers.size).toBe(1)
  })
})

describe('a side button that cannot fire is not held back', () => {
  it('leaves Back alone when the addon cannot be asked', () => {
    const r = rig({ stored: { toggleMute: chord(MOUSE4) }, addon: 'none' })
    r.service.listen(true)
    expect(r.service.usesSideButton('back')).toBe(false)
  })

  it('is refused outside Windows, where there is nothing to hear it with', () => {
    const r = rig({ platform: 'linux' })
    r.service.listen(true)
    expect(r.service.set('toggleMute', chord(MOUSE4)).refused).toBe('unknown-key')
    r.service.recording(true)
    expect(r.service.usesSideButton('back')).toBe(false)
  })
})

describe('on Windows: what fires', () => {
  const ready = (stored: unknown = { toggleMute: F8, toggleDeafen: chord(MOUSE4) }) => {
    const r = rig({ stored })
    r.service.listen(true)
    r.tick()
    return r
  }

  it('fires once per press, however long the key is held', () => {
    const r = ready()
    r.down.add(0x77)
    r.tick(); r.tick(); r.tick()
    expect(r.fired).toEqual(['toggleMute'])
    r.down.delete(0x77); r.tick()
    r.press(0x77)
    expect(r.fired).toEqual(['toggleMute', 'toggleMute'])
  })

  it('fires a mouse side button', () => {
    const r = ready()
    r.press(MOUSE4)
    expect(r.fired).toEqual(['toggleDeafen'])
  })

  it('ignores a key already held when listening starts, until it is released', () => {
    const r = rig({ stored: { toggleMute: F8 } })
    r.down.add(0x77)
    r.service.listen(true)
    r.tick(); r.tick()
    expect(r.fired).toEqual([])
    r.down.delete(0x77); r.tick()
    r.press(0x77)
    expect(r.fired).toEqual(['toggleMute'])
  })

  it('ignores a key still held when recording ends: the one just recorded', () => {
    const r = ready()
    r.service.recording(true)
    r.down.add(0x78)
    r.service.set('toggleMute', F9)
    r.service.recording(false)
    r.tick(); r.tick()
    expect(r.fired).toEqual([])
  })

  it('wants the modifiers down, and tolerates extra ones', () => {
    const r = ready({ toggleMute: chord(0x4d, { ctrl: true }) })
    r.press(0x4d)
    expect(r.fired).toEqual([])
    r.press(0x11, 0x10, 0x4d)
    expect(r.fired).toEqual(['toggleMute'])
  })

  it('asks only about the bound keys and the modifiers, right Alt among them', () => {
    const r = ready()
    r.tick()
    expect([...r.asked.at(-1)!].sort((a, b) => a - b)).toEqual([MOUSE4, 0x10, 0x11, 0x12, 0x77, 0xa5])
  })
})

describe('setting a chord', () => {
  it('saves it and reports it', () => {
    const r = rig()
    const { state, refused } = r.service.set('toggleMute', F8)
    expect(refused).toBeNull()
    expect(state.binds).toEqual({ toggleMute: F8 })
    expect(state.status).toEqual({ toggleMute: 'ok' })
    expect(state.mouse).toBe(true)
    expect(r.saved.at(-1)).toEqual({ toggleMute: F8 })
  })

  it.each([
    ['a bare letter', 'toggleMute', chord(0x4d), 'typing-key'],
    ['a reserved chord', 'toggleMute', chord(0x43, { ctrl: true }), 'reserved'],
    ['junk', 'toggleMute', 'F8', 'unknown-key'],
    ['an unknown action', 'quit', F9, 'unknown-key'],
    ["another action's chord", 'toggleDeafen', F8, 'in-use'],
  ])('refuses %s and keeps what was there', (_name, action, value, why) => {
    const r = rig({ stored: { toggleMute: F8 } })
    const { refused, state } = r.service.set(action, value)
    expect(refused).toBe(why)
    expect(state.binds).toEqual({ toggleMute: F8 })
    expect(r.saved).toEqual([])
  })

  it('accepts an action setting the chord it already has', () => {
    const r = rig({ stored: { toggleMute: F8 } })
    expect(r.service.set('toggleMute', F8).refused).toBeNull()
  })

  it('clears with null', () => {
    const r = rig({ stored: { toggleMute: F8 } })
    expect(r.service.set('toggleMute', null).state.binds).toEqual({})
    expect(r.saved.at(-1)).toEqual({})
  })

  it('never polls a stored chord that is not allowed', () => {
    const r = rig({ stored: { toggleMute: chord(0x4d) } })
    r.service.listen(true)
    expect(r.timers.size).toBe(0)
    expect(r.service.state().binds).toEqual({})
  })
})

describe('when the addon is not there', () => {
  it('says the keys cannot work, and runs no timer, when it did not load', () => {
    const r = rig({ addon: 'none', stored: { toggleMute: F8 } })
    r.service.listen(true)
    expect(r.timers.size).toBe(0)
    expect(r.service.state().status).toEqual({ toggleMute: 'unavailable' })
  })

  it('stops and says so when the call answers nothing', () => {
    const r = rig({ addon: 'dead', stored: { toggleMute: F8 } })
    r.service.listen(true)
    r.tick()
    expect(r.timers.size).toBe(0)
    expect(r.service.state().status).toEqual({ toggleMute: 'unavailable' })
  })
})

describe('on Linux', () => {
  const linux = (stored: unknown, taken?: string[]) => {
    const r = rig({ platform: 'linux', stored, taken, addon: 'none' })
    r.service.listen(true)
    return r
  }

  it('registers the accelerator and fires from it, with no timer', () => {
    const r = linux({ toggleMute: chord(0x4d, { ctrl: true, shift: true }) })
    expect([...r.registered.keys()]).toEqual(['Control+Shift+M'])
    r.registered.get('Control+Shift+M')!()
    expect(r.fired).toEqual(['toggleMute'])
    expect(r.timers.size).toBe(0)
  })

  it('says so when another program has the chord', () => {
    const r = linux({ toggleMute: F8 }, ['F8'])
    expect(r.service.state().status).toEqual({ toggleMute: 'taken' })
  })

  it('cannot listen for a mouse button, and says mouse is not offered', () => {
    const r = linux({ toggleMute: chord(MOUSE4) })
    expect(r.service.state().status).toEqual({ toggleMute: 'unsupported' })
    expect(r.service.state().mouse).toBe(false)
  })

  it('takes back the old chord when it changes, and all of them when recording', () => {
    const r = linux({ toggleMute: F8 })
    r.service.set('toggleMute', F9)
    expect([...r.registered.keys()]).toEqual(['F9'])
    r.service.recording(true)
    expect(r.registered.size).toBe(0)
  })
})

describe('the side buttons and Back/Forward', () => {
  it('claims a side button only while listening with it bound', () => {
    const r = rig({ stored: { toggleMute: chord(MOUSE4) } })
    expect(r.service.usesSideButton('back')).toBe(false)
    r.service.listen(true)
    expect(r.service.usesSideButton('back')).toBe(true)
    expect(r.service.usesSideButton('forward')).toBe(false)
  })

  it('still claims it while recording, so a press being recorded does not navigate', () => {
    const r = rig({ stored: {} })
    r.service.listen(true)
    r.service.recording(true)
    expect(r.service.usesSideButton('back')).toBe(true)
    expect(r.service.usesSideButton('forward')).toBe(true)
  })
})
