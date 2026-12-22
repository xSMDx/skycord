/**
 * Recording a key on the Keybinds page: what is captured, what is refused and
 * said why, and that nothing is left listening afterwards.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Chord, Refusal } from '../keybinds'

const view = vi.hoisted(() => ({
  binds: {} as Record<string, Chord>,
  status: {} as Record<string, string>,
  mouse: true,
  mode: 'tab',
}))
const calls = vi.hoisted(() => [] as unknown[][])
const refused = vi.hoisted(() => ({ next: null as Refusal | null, fail: false }))

const voice = vi.hoisted(() => ({ inputMode: 'voice', pttKey: 'Space' }))
vi.mock('../useVoiceSettings', () => ({ voiceSettings: voice }))

vi.mock('../useKeybinds', () => ({
  keybindView: view,
  loadKeybinds: async () => {},
  setRecording: (on: boolean) => { calls.push(['recording', on]) },
  setKeybind: async (action: string, chord: Chord | null) => {
    calls.push(['set', action, chord])
    if (refused.fail) { refused.fail = false; throw new Error('disk full') }
    const why = refused.next
    refused.next = null
    if (why) return why
    if (chord) view.binds[action] = chord
    else delete view.binds[action]
    return null
  },
}))

import { createKeybindEditor } from '../keybindEditor'

const F8 = { vk: 0x77, ctrl: false, alt: false, shift: false }
let win: EventTarget
let editor: ReturnType<typeof createKeybindEditor>

const send = (type: string, props: Record<string, unknown> = {}) => {
  const e = new Event(type, { cancelable: true })
  const all = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, ...props }
  for (const [k, v] of Object.entries(all)) Object.defineProperty(e, k, { value: v })
  const stopped = vi.spyOn(e, 'stopPropagation')
  win.dispatchEvent(e)
  return { prevented: e.defaultPrevented, stopped: stopped.mock.calls.length > 0 }
}
const down = (keyCode: number, extra: Record<string, unknown> = {}) => send('keydown', { keyCode, ...extra })
const settle = () => new Promise(r => setTimeout(r, 0))
const set = () => calls.filter(c => c[0] === 'set')

beforeEach(() => {
  calls.length = 0
  view.binds = {}
  view.status = {}
  view.mouse = true
  view.mode = 'tab'
  refused.next = null
  refused.fail = false
  voice.inputMode = 'voice'
  voice.pttKey = 'Space'
  win = new EventTarget()
  editor = createKeybindEditor(win)
})
afterEach(() => { editor.dispose(); vi.unstubAllGlobals() })

describe('recording a key', () => {
  it('captures the next key, keeping it from the page, and saves it', async () => {
    editor.begin('toggleMute')
    expect(editor.recording.value).toBe('toggleMute')
    expect(down(0x77)).toEqual({ prevented: true, stopped: true })
    await settle()
    expect(editor.recording.value).toBeNull()
    expect(view.binds.toggleMute).toEqual(F8)
  })

  it('ends recording before saving, so the shell can report on the key', () => {
    editor.begin('toggleMute')
    down(0x77)
    expect(calls.map(c => c[0])).toEqual(['recording', 'recording', 'set'])
    expect(calls[1]).toEqual(['recording', false])
  })

  it('lets everything through again once it has its key', () => {
    editor.begin('toggleMute')
    down(0x77)
    expect(down(0x78)).toEqual({ prevented: false, stopped: false })
  })

  it('swallows the release of the captured key, once', () => {
    editor.begin('toggleMute')
    down(0x77)
    expect(send('keyup', { keyCode: 0x77 }).prevented).toBe(true)
    expect(send('keyup', { keyCode: 0x77 }).prevented).toBe(false)
  })

  it('waits while only modifiers are down, and ignores repeats', () => {
    editor.begin('toggleMute')
    expect(down(17, { ctrlKey: true }).prevented).toBe(true)
    down(13, { repeat: true })
    expect(editor.recording.value).toBe('toggleMute')
    expect(set()).toEqual([])
  })

  it('cancels on Escape without the dialog seeing it', () => {
    editor.begin('toggleMute')
    expect(down(27)).toEqual({ prevented: true, stopped: true })
    expect(editor.recording.value).toBeNull()
    expect(set()).toEqual([])
    expect(calls.at(-1)).toEqual(['recording', false])
  })

  it('cancels on Tab and lets focus move on', () => {
    editor.begin('toggleMute')
    expect(down(9)).toEqual({ prevented: false, stopped: false })
    expect(editor.recording.value).toBeNull()
  })

  it.each(['blur', 'visibilitychange'])('cancels when the window loses attention (%s)', type => {
    editor.begin('toggleMute')
    send(type)
    expect(editor.recording.value).toBeNull()
  })

  it('takes the refusal away with it when cancelled', () => {
    editor.begin('toggleMute')
    down(0x4d)
    down(27)
    expect(editor.errors.toggleMute).toBe('')
  })

  it('starting the other row moves the recording there', () => {
    editor.begin('toggleMute')
    editor.begin('toggleDeafen')
    down(0x77)
    expect(set()).toEqual([['set', 'toggleDeafen', F8]])
  })

  it('leaves nothing listening when the page goes', () => {
    editor.begin('toggleMute')
    editor.dispose()
    expect(down(0x77).prevented).toBe(false)
    expect(calls.at(-1)).toEqual(['recording', false])
  })
})

describe('a key that cannot be used', () => {
  it('says why and keeps listening for another', () => {
    editor.begin('toggleMute')
    down(0x4d)
    expect(editor.errors.toggleMute).toBe('That key is used for typing. Hold Ctrl or Alt with it, or pick an F-key or a mouse side button.')
    expect(editor.recording.value).toBe('toggleMute')
    down(0x77)
    expect(editor.errors.toggleMute).toBe('')
  })

  it('names the action that already has it', () => {
    view.binds = { toggleDeafen: F8 }
    editor.begin('toggleMute')
    down(0x77)
    expect(editor.errors.toggleMute).toBe('Already used for Toggle deafen.')
    expect(set()).toEqual([])
  })

  it('says the Windows key cannot be used', () => {
    editor.begin('toggleMute')
    down(0x77, { metaKey: true })
    expect(editor.errors.toggleMute).toBe("The Windows or Command key can't be used.")
  })

  it('shows what the shell refused', async () => {
    refused.next = 'reserved'
    editor.begin('toggleMute')
    down(0x77)
    await settle()
    expect(editor.errors.toggleMute).toBe('Skycord or your computer already uses that combination.')
  })
})

describe('what else gets in the way', () => {
  it('stops recording when the desktop window is left, which the page cannot see', () => {
    let tell: ((inFront: boolean) => void) | null = null
    vi.stubGlobal('skycordDesktop', {
      changeInstance: () => {},
      notifications: { onWindowFocus: (cb: (v: boolean) => void) => { tell = cb; return () => { tell = null } } },
    })
    editor.begin('toggleMute')
    tell!(true)
    expect(editor.recording.value).toBe('toggleMute')
    tell!(false)
    expect(editor.recording.value).toBeNull()
    expect(tell).toBeNull()
  })

  it('refuses an AltGr character, which types something', () => {
    editor.begin('toggleMute')
    down(0x51, { ctrlKey: true, altKey: true, getModifierState: (k: string) => k === 'AltGraph' })
    expect(editor.errors.toggleMute).toContain('used for typing')
    expect(set()).toEqual([])
  })

  it('refuses the push-to-talk key while push to talk is on', () => {
    voice.inputMode = 'ptt'
    voice.pttKey = 'F8'
    editor.begin('toggleMute')
    down(0x77, { code: 'F8' })
    expect(editor.errors.toggleMute).toBe('That is your push-to-talk key.')
    expect(set()).toEqual([])
  })

  it('allows that key when push to talk is off', () => {
    voice.pttKey = 'F8'
    editor.begin('toggleMute')
    down(0x77, { code: 'F8' })
    expect(set()).toHaveLength(1)
  })

  it.each(['begin and record', 'clear'])('says when saving failed (%s)', async how => {
    refused.fail = true
    if (how === 'clear') await editor.clear('toggleMute')
    else { editor.begin('toggleMute'); down(0x77); await settle() }
    expect(editor.errors.toggleMute).toBe("Couldn't save that keybind.")
  })
})

describe('mouse side buttons', () => {
  it('records on release, with every half kept from the page', async () => {
    editor.begin('toggleMute')
    expect(send('mousedown', { button: 3 }).prevented).toBe(true)
    expect(editor.recording.value).toBe('toggleMute')
    expect(send('mouseup', { button: 3 }).prevented).toBe(true)
    await settle()
    expect(view.binds.toggleMute).toEqual({ vk: 0x05, ctrl: false, alt: false, shift: false })
  })

  it('are refused where the system cannot listen for them, and still do not go Back', () => {
    view.mouse = false
    editor.begin('toggleMute')
    send('mousedown', { button: 4 })
    expect(send('mouseup', { button: 4 }).prevented).toBe(true)
    expect(editor.errors.toggleMute).toBe("Mouse buttons can't be used here.")
    expect(set()).toEqual([])
  })

  it('leaves the other buttons alone', () => {
    editor.begin('toggleMute')
    expect(send('mouseup', { button: 0 }).prevented).toBe(false)
    expect(editor.recording.value).toBe('toggleMute')
  })
})

describe('clearing', () => {
  it('removes the bind and any message', async () => {
    view.binds = { toggleMute: F8 }
    await editor.clear('toggleMute')
    expect(view.binds.toggleMute).toBeUndefined()
    expect(editor.errors.toggleMute).toBe('')
  })
})

describe('a bound key that will not fire', () => {
  it.each([
    ['taken', 'Another program is using this key, so it does nothing. Pick another.'],
    ['unsupported', "This system can't listen for that key, so it does nothing. Pick another."],
    ['unavailable', "The app can't listen for keys on this computer, so this keybind does nothing."],
    ['ok', ''],
  ])('%s', (status, text) => {
    view.binds = { toggleMute: F8 }
    view.status = { toggleMute: status }
    expect(editor.problem('toggleMute')).toBe(text)
  })

  it('says nothing for an action with no key', () => {
    view.status = { toggleMute: 'taken' }
    expect(editor.problem('toggleMute')).toBe('')
  })
})
