/**
 * What may be bound, what a press means, and what the shell accepts from the
 * page. The page shown is a server's own, so these rules are the ones that
 * count: a server that could bind a bare letter could read what is typed in
 * every other program.
 */
import { describe, it, expect } from 'vitest'
import {
  isAction, readChord, refusal, parseKeybinds, sameChord, matchPress, toAccelerator,
  MOUSE4, MOUSE5, type Chord,
} from '../keybinds'

const chord = (vk: number, mods: Partial<Omit<Chord, 'vk'>> = {}): Chord =>
  ({ vk, ctrl: false, alt: false, shift: false, ...mods })

const VK = {
  Back: 0x08, Tab: 0x09, Enter: 0x0d, Shift: 0x10, Ctrl: 0x11, Alt: 0x12, Pause: 0x13,
  Caps: 0x14, Esc: 0x1b, Space: 0x20, PageUp: 0x21, End: 0x23, Home: 0x24, Left: 0x25,
  Up: 0x26, Down: 0x28, Insert: 0x2d, Delete: 0x2e, Digit1: 0x31, A: 0x41, C: 0x43,
  K: 0x4b, M: 0x4d, D: 0x44, LWin: 0x5b, Menu: 0x5d, Num1: 0x61, NumAdd: 0x6b,
  F1: 0x70, F4: 0x73, F8: 0x77, F24: 0x87, NumLock: 0x90, Scroll: 0x91,
  Semicolon: 0xba, Backquote: 0xc0,
}

describe('refusal', () => {
  it.each([
    ['a letter', VK.M], ['a digit', VK.Digit1], ['a numpad digit', VK.Num1],
    ['numpad +', VK.NumAdd], ['space', VK.Space], ['enter', VK.Enter], ['tab', VK.Tab],
    ['backspace', VK.Back], ['delete', VK.Delete], ['an arrow', VK.Left],
    ['a semicolon', VK.Semicolon], ['a backquote', VK.Backquote],
  ])('refuses %s on its own as a typing key', (_name, vk) => {
    expect(refusal(chord(vk))).toBe('typing-key')
  })

  it('does not count Shift: Shift+M still types', () => {
    expect(refusal(chord(VK.M, { shift: true }))).toBe('typing-key')
  })

  it.each([
    ['F1', VK.F1], ['F8', VK.F8], ['F24', VK.F24], ['Pause', VK.Pause], ['Caps Lock', VK.Caps],
    ['Num Lock', VK.NumLock], ['Scroll Lock', VK.Scroll], ['Insert', VK.Insert], ['Home', VK.Home],
    ['End', VK.End], ['Page Up', VK.PageUp], ['the menu key', VK.Menu], ['Mouse 4', MOUSE4], ['Mouse 5', MOUSE5],
  ])('allows %s on its own', (_name, vk) => {
    expect(refusal(chord(vk))).toBeNull()
  })

  it('allows a typing key with Ctrl or Alt', () => {
    expect(refusal(chord(VK.M, { ctrl: true }))).toBeNull()
    expect(refusal(chord(VK.Space, { alt: true }))).toBeNull()
    expect(refusal(chord(VK.M, { ctrl: true, shift: true }))).toBeNull()
  })

  it.each([
    ['Ctrl+A', chord(VK.A, { ctrl: true })],
    ['Ctrl+C', chord(VK.C, { ctrl: true })],
    ['Ctrl+V', chord(0x56, { ctrl: true })],
    ['Ctrl+X', chord(0x58, { ctrl: true })],
    ['Ctrl+Z', chord(0x5a, { ctrl: true })],
    ['Ctrl+K', chord(VK.K, { ctrl: true })],
    ['Alt+Up', chord(VK.Up, { alt: true })],
    ['Alt+Down', chord(VK.Down, { alt: true })],
    ['Alt+Tab', chord(VK.Tab, { alt: true })],
    ['Alt+F4', chord(VK.F4, { alt: true })],
    ['Ctrl+Alt+Delete', chord(VK.Delete, { ctrl: true, alt: true })],
    // The desktop app goes back and forward on these.
    ['Alt+Left', chord(0x25, { alt: true })],
    ['Alt+Right', chord(0x27, { alt: true })],
    // The message box sends on Enter whatever is held, so these would do both.
    ['Ctrl+Enter', chord(0x0d, { ctrl: true })],
    ['Alt+Enter', chord(0x0d, { alt: true })],
  ])('reserves %s', (_name, c) => {
    expect(refusal(c)).toBe('reserved')
  })

  it('reserves only the exact chord: Ctrl+Shift+C and Ctrl+Alt+K are free', () => {
    expect(refusal(chord(VK.C, { ctrl: true, shift: true }))).toBeNull()
    expect(refusal(chord(VK.K, { ctrl: true, alt: true }))).toBeNull()
  })

  it.each([
    ['nothing', 0], ['the left button', 0x01], ['the right button', 0x02], ['the middle button', 0x04],
    ['Escape', VK.Esc], ['Shift', VK.Shift], ['Ctrl', VK.Ctrl], ['Alt', VK.Alt],
    ['the Windows key', VK.LWin], ['left Ctrl', 0xa2], ['an IME key', 229], ['out of range', 300],
  ])('does not know %s', (_name, vk) => {
    expect(refusal(chord(vk, { ctrl: true }))).toBe('unknown-key')
  })
})

describe('readChord', () => {
  it('reads a well-formed chord and drops anything extra', () => {
    expect(readChord({ vk: VK.F8, ctrl: false, alt: false, shift: true, label: 'x' }))
      .toEqual(chord(VK.F8, { shift: true }))
  })

  it.each([
    null, undefined, 'F8', 119, [], {}, { vk: '119' }, { vk: 1.5, ctrl: false, alt: false, shift: false },
    { vk: VK.F8, ctrl: 'yes', alt: false, shift: false }, { vk: VK.F8, ctrl: false, alt: false },
  ])('refuses %j', value => {
    expect(readChord(value)).toBeNull()
  })
})

describe('isAction', () => {
  it('knows the two actions and nothing else', () => {
    expect(isAction('toggleMute')).toBe(true)
    expect(isAction('toggleDeafen')).toBe(true)
    for (const v of ['quit', 'toString', '__proto__', '', 1, null]) expect(isAction(v)).toBe(false)
  })
})

describe('parseKeybinds', () => {
  it('keeps good entries', () => {
    const stored = { toggleMute: chord(VK.F8), toggleDeafen: chord(MOUSE4) }
    expect(parseKeybinds(stored)).toEqual(stored)
  })

  it('drops unknown actions, unsafe chords, junk and a second use of one chord', () => {
    expect(parseKeybinds({ quit: chord(VK.F8), toggleMute: chord(VK.M) })).toEqual({})
    expect(parseKeybinds({ toggleMute: chord(VK.F8), toggleDeafen: chord(VK.F8) }))
      .toEqual({ toggleMute: chord(VK.F8) })
    for (const v of [null, 'x', 7, [chord(VK.F8)]]) expect(parseKeybinds(v)).toEqual({})
  })
})

describe('sameChord', () => {
  it('compares the key and all three modifiers', () => {
    expect(sameChord(chord(VK.F8), chord(VK.F8))).toBe(true)
    expect(sameChord(chord(VK.F8), chord(VK.F8, { ctrl: true }))).toBe(false)
  })
})

describe('matchPress', () => {
  const none = { ctrl: false, alt: false, shift: false }

  it('fires the chord whose key went down with its modifiers held', () => {
    const binds = { toggleMute: chord(VK.M, { ctrl: true }) }
    expect(matchPress(binds, VK.M, { ...none, ctrl: true })).toBe('toggleMute')
    expect(matchPress(binds, VK.M, none)).toBeNull()
    expect(matchPress(binds, VK.D, { ...none, ctrl: true })).toBeNull()
  })

  it('ignores extra modifiers, so it works while sprinting on Shift', () => {
    expect(matchPress({ toggleMute: chord(VK.F8) }, VK.F8, { ...none, shift: true })).toBe('toggleMute')
  })

  it('gives one press to the chord with more modifiers', () => {
    const binds = { toggleMute: chord(VK.F8), toggleDeafen: chord(VK.F8, { ctrl: true }) }
    expect(matchPress(binds, VK.F8, { ...none, ctrl: true })).toBe('toggleDeafen')
    expect(matchPress(binds, VK.F8, none)).toBe('toggleMute')
  })
})

describe('toAccelerator', () => {
  it.each([
    [chord(VK.M, { ctrl: true, shift: true }), 'Control+Shift+M'],
    [chord(VK.F8), 'F8'],
    [chord(VK.PageUp, { alt: true }), 'Alt+PageUp'],
    [chord(VK.Digit1, { ctrl: true }), 'Control+1'],
    [chord(VK.Num1, { ctrl: true }), 'Control+num1'],
    [chord(VK.Space, { alt: true }), 'Alt+Space'],
    [chord(VK.Semicolon, { ctrl: true }), 'Control+;'],
    [chord(VK.Caps), 'Capslock'],
  ])('writes %j as %s', (c, out) => {
    expect(toAccelerator(c)).toBe(out)
  })

  it('has no way to write a mouse button, Pause or the menu key', () => {
    for (const vk of [MOUSE4, MOUSE5, VK.Pause, VK.Menu]) expect(toAccelerator(chord(vk))).toBeNull()
  })
})
