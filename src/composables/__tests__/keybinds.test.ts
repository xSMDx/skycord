/**
 * The page's side of the keybind rules: reading a press while one is being
 * recorded, naming a chord, and agreeing with the desktop shell about what is
 * allowed. The shell's copy is the one that counts; if the two ever differ, the
 * page offers a key the shell then refuses, or explains a refusal wrongly.
 */
import { describe, it, expect } from 'vitest'
import * as page from '../keybinds'
import * as shell from '../../../desktop/src/keybinds'

const keyEvent = (keyCode: number, extra: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; code: string; key: string }> = {}) =>
  ({ keyCode, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...extra }) as unknown as KeyboardEvent
const mouseEvent = (button: number, extra: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ button, ctrlKey: false, altKey: false, shiftKey: false, ...extra }) as unknown as MouseEvent

describe('readPress', () => {
  it('reads a key with the modifiers held', () => {
    expect(page.readPress(keyEvent(0x4d, { ctrlKey: true, shiftKey: true })))
      .toEqual({ kind: 'chord', chord: { vk: 0x4d, ctrl: true, alt: false, shift: true } })
  })

  it("takes the layout's key, not the physical one: an AZERTY keyboard's Q position is A", () => {
    const press = page.readPress(keyEvent(65, { code: 'KeyQ', key: 'a', altKey: true }))
    expect(press).toEqual({ kind: 'chord', chord: { vk: 65, ctrl: false, alt: true, shift: false } })
    if (press.kind === 'chord') expect(page.chordLabels(press.chord)).toEqual(['Alt', 'A'])
  })

  it.each([16, 17, 18, 91, 92, 224, 225])('waits for a real key after modifier %i', keyCode => {
    expect(page.readPress(keyEvent(keyCode, { ctrlKey: true }))).toEqual({ kind: 'waiting' })
  })

  it('Escape on its own cancels; with a modifier it is just a key that cannot be bound', () => {
    expect(page.readPress(keyEvent(27))).toEqual({ kind: 'cancel' })
    const press = page.readPress(keyEvent(27, { ctrlKey: true }))
    expect(press.kind).toBe('chord')
  })

  it('refuses a Windows-key combination', () => {
    expect(page.readPress(keyEvent(0x77, { metaKey: true }))).toEqual({ kind: 'windows-key' })
  })

  it.each([[59, 0xba], [61, 0xbb], [173, 0xbd]])("reads Firefox's code %i as Windows' %i", (firefox, windows) => {
    const press = page.readPress(keyEvent(firefox, { ctrlKey: true }))
    expect(press.kind === 'chord' && press.chord.vk).toBe(windows)
  })
})

describe('readMouse', () => {
  it('reads the two side buttons, with modifiers', () => {
    expect(page.readMouse(mouseEvent(3))).toEqual({ vk: page.MOUSE4, ctrl: false, alt: false, shift: false })
    expect(page.readMouse(mouseEvent(4, { ctrlKey: true }))).toEqual({ vk: page.MOUSE5, ctrl: true, alt: false, shift: false })
  })

  it.each([0, 1, 2])('ignores button %i', button => {
    expect(page.readMouse(mouseEvent(button))).toBeNull()
  })
})

describe('chordLabels', () => {
  const c = (vk: number) => ({ vk, ctrl: false, alt: false, shift: false })
  it.each([
    [c(page.MOUSE4), ['Mouse 4']], [c(page.MOUSE5), ['Mouse 5']], [c(0x77), ['F8']], [c(0x87), ['F24']],
    [c(0x61), ['Num 1']], [c(0x21), ['Page Up']], [c(0x14), ['Caps Lock']],
    [{ vk: 0x4d, ctrl: true, alt: true, shift: true }, ['Ctrl', 'Alt', 'Shift', 'M']],
    [c(0xe9), ['Key 233']],
  ])('names %j', (chord, names) => {
    expect(page.chordLabels(chord)).toEqual(names)
  })
})

describe('refusalText', () => {
  it('says why, in words', () => {
    expect(page.refusalText('typing-key')).toBe('That key is used for typing. Hold Ctrl or Alt with it, or pick an F-key or a mouse side button.')
    expect(page.refusalText('reserved')).toBe('Skycord or your computer already uses that combination.')
    expect(page.refusalText('unknown-key')).toBe("That key can't be used.")
    expect(page.refusalText('in-use', 'Toggle mute')).toBe('Already used for Toggle mute.')
  })
})

describe('the page and the desktop shell agree', () => {
  const mods = [0, 1, 2, 3, 4, 5, 6, 7].map(n => ({ ctrl: !!(n & 4), alt: !!(n & 2), shift: !!(n & 1) }))
  const all = Array.from({ length: 256 }, (_, vk) => mods.map(m => ({ vk, ...m }))).flat()

  it('on the actions', () => {
    expect(page.KEYBIND_ACTIONS.map(a => a.id)).toEqual([...shell.KEYBIND_ACTIONS])
  })

  it('on what may be bound, for every key and modifier', () => {
    const differ = all.filter(c => page.refusal(c) !== shell.refusal(c))
    expect(differ).toEqual([])
  })

  it('on which keys type something', () => {
    for (let vk = 0; vk < 256; vk++) expect(page.isTypingKey(vk)).toBe(shell.isTypingKey(vk))
  })

  it('on what a press fires', () => {
    const binds = {
      toggleMute: { vk: 0x77, ctrl: false, alt: false, shift: false },
      toggleDeafen: { vk: 0x77, ctrl: true, alt: false, shift: false },
    }
    for (const c of all) expect(page.matchPress(binds, c.vk, c)).toBe(shell.matchPress(binds, c.vk, c))
  })

  it('on what a stored value holds', () => {
    const samples: unknown[] = [
      null, 'x', [], { toggleMute: { vk: 0x4d, ctrl: false, alt: false, shift: false } },
      { toggleMute: { vk: 0x77, ctrl: false, alt: false, shift: false }, toggleDeafen: { vk: 0x77, ctrl: false, alt: false, shift: false } },
      { quit: 1, toggleDeafen: { vk: 5, ctrl: false, alt: false, shift: false } },
    ]
    for (const s of samples) expect(page.parseKeybinds(s)).toEqual(shell.parseKeybinds(s))
  })
})
