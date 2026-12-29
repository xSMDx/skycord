/**
 * The keyboard in the Android app. The app pads the page by the keyboard, so
 * the page itself gets lower and visualViewport sees no overlap: it is told
 * from a focused text field and how much lower the window is than it has been
 * at this width. A browser and iOS keep the visualViewport way.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { appKeyboard, isTextField, type AppWindow } from '../useViewport'

type Step = [width: number, height: number, field: boolean, resized?: boolean]
/** The answer after each step, fed in order. */
const run = (...steps: Step[]): boolean[] => {
  let seen: AppWindow | null = null
  return steps.map(([width, height, field, resized = true]) => {
    const next = appKeyboard(seen, { width, height, field, resized })
    seen = next.seen
    return next.open
  })
}

describe('a keyboard in the Android app', () => {
  it('is open when a text field has the focus and the window is more than 120px lower than it was', () => {
    expect(run([390, 844, false], [390, 844, true, false], [390, 510, true])).toEqual([false, false, true])
  })

  it('is closed again when the window comes back, though the field keeps the focus', () => {
    expect(run([390, 844, false], [390, 510, true], [390, 844, true])).toEqual([false, true, false])
  })

  it('takes more than 120px', () => {
    expect(run([390, 844, false], [390, 724, true])).toEqual([false, false])
    expect(run([390, 844, false], [390, 723, true])).toEqual([false, true])
  })

  it('is not a rotation: a new width starts again', () => {
    expect(run([390, 844, true], [844, 390, true])).toEqual([false, false])
    // And turned back, what is tallest is what it is now.
    expect(run([390, 844, false], [844, 390, false], [390, 844, false], [390, 510, true])).toEqual([false, false, false, true])
  })

  it('is not a window made smaller while no field had the focus, even once one gets it', () => {
    expect(run([390, 844, false], [390, 420, false], [390, 420, true, false])).toEqual([false, false, false])
  })

  it('stays counted while the focus moves between fields: a focus change forgets nothing', () => {
    expect(run([390, 844, false], [390, 510, true], [390, 510, false, false], [390, 510, true, false]))
      .toEqual([false, true, false, true])
  })
})

describe('a text field', () => {
  const el = (tagName: string, more: object = {}) => ({ tagName, ...more }) as unknown as Element

  it('is a textarea, an input that takes text, or anything editable', () => {
    expect(isTextField(el('TEXTAREA'))).toBe(true)
    for (const type of ['text', 'search', 'email', 'password', 'number', 'url', 'tel']) expect(isTextField(el('INPUT', { type }))).toBe(true)
    expect(isTextField(el('DIV', { isContentEditable: true }))).toBe(true)
  })

  it('is not a button, a slider, a box or nothing', () => {
    for (const type of ['button', 'checkbox', 'radio', 'range', 'file', 'color', 'submit']) expect(isTextField(el('INPUT', { type }))).toBe(false)
    expect(isTextField(el('BUTTON'))).toBe(false)
    expect(isTextField(el('TEXTAREA', { readOnly: true }))).toBe(false)
    expect(isTextField(null)).toBe(false)
  })
})

describe('the app and the browser', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules() })

  /** A window of 390 x 844 with one focusable field, in the app or in a browser. */
  const start = async (app: boolean) => {
    vi.resetModules()
    vi.useFakeTimers()
    const on: Record<string, (() => void)[]> = {}
    const add = (type: string, fn: () => void) => { (on[type] ??= []).push(fn) }
    const fire = (type: string) => { for (const fn of on[type] ?? []) fn(); vi.runAllTimers() }
    const doc = { activeElement: null as object | null, addEventListener: add, documentElement: { style: { setProperty: () => {} } } }
    const win: Record<string, any> = {
      innerWidth: 390, innerHeight: 844, addEventListener: add,
      matchMedia: () => ({ matches: true, addEventListener: () => {} }),
      ...(app ? { skycordAndroid: { platform: 'android', changeInstance: () => {} } } : {}),
    }
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    vi.stubGlobal('navigator', {})
    // appBridge reads globalThis.
    if (app) vi.stubGlobal('skycordAndroid', win.skycordAndroid)
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
    const { useViewport } = await import('../useViewport')
    const view = useViewport()
    return {
      view,
      type: (height: number) => { doc.activeElement = { tagName: 'TEXTAREA' }; fire('focusin'); win.innerHeight = height; fire('resize') },
      close: () => { win.innerHeight = 844; fire('resize') },
    }
  }

  it('opens the keyboard in the app, covering nothing: --keyboard-h stays 0', async () => {
    const t = await start(true)
    t.type(510)
    expect(t.view.keyboardOpen.value).toBe(true)
    expect(t.view.keyboardHeight.value).toBe(0)
    t.close()
    expect(t.view.keyboardOpen.value).toBe(false)
  })

  it('leaves a browser to visualViewport: a lower window alone is no keyboard', async () => {
    const t = await start(false)
    t.type(510)
    expect(t.view.keyboardOpen.value).toBe(false)
  })
})
