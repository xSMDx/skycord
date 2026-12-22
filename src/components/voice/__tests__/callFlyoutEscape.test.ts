import { describe, it, expect } from 'vitest'
import { createEscapeGate, layerShowing, LAYER_SELECTOR } from '../callFlyoutEscape'
import callFlyout from '../CallFlyout.vue?raw'
import musicFlyout from '../MusicFlyout.vue?raw'
import micFlyout from '../MicFlyout.vue?raw'
import cameraFlyout from '../CameraFlyout.vue?raw'
import moreFlyout from '../MoreFlyout.vue?raw'

/**
 * One key press, played against a fake window: capture listeners run first,
 * then the bubble listeners in the order they were added. A layer that handles
 * Escape on its own listener (a menu, a dialog, the search box) may run before
 * or after the panel's, so each order is tried.
 */
interface Ev { key: string; defaultPrevented: boolean; repeat?: boolean; preventDefault(): void }
const key = (k = 'Escape', repeat = false): Ev => ({ key: k, defaultPrevented: false, repeat, preventDefault() { this.defaultPrevented = true } })
const press = (e: Ev, capture: Array<(e: Ev) => void>, bubble: Array<(e: Ev) => void>): Ev => {
  capture.forEach(f => f(e))
  bubble.forEach(f => f(e))
  return e
}

type Layer = 'none' | 'menu' | 'dialog' | 'search'
const setup = (layer: Layer, layered = true) => {
  const state = { open: layer === 'menu' || layer === 'dialog', closedPanel: 0 }
  const gate = createEscapeGate(() => state.open, () => layered)
  const panel = (e: Ev) => { if (gate.shouldClose(e)) state.closedPanel++ }
  // ContextMenu: preventDefault, and the menu is gone at once in the worst case.
  const menu = (e: Ev) => { if (layer === 'menu' && state.open) { e.preventDefault(); state.open = false } }
  // ModalBase: no preventDefault, closes itself.
  const dialog = (_e: Ev) => { if (layer === 'dialog' && state.open) state.open = false }
  // The search box: prevents default.
  const search = (e: Ev) => { if (layer === 'search') e.preventDefault() }
  return { state, gate, panel, menu, dialog, search }
}

describe('Escape in a layered call flyout: the innermost layer first', () => {
  it('closes the panel when nothing small is open', () => {
    const s = setup('none')
    press(key(), [s.gate.capture], [s.panel, s.menu, s.dialog, s.search])
    expect(s.state.closedPanel).toBe(1)
  })

  for (const layer of ['menu', 'dialog'] as const) {
    it(`a ${layer} closes alone when its listener runs BEFORE the panel's`, () => {
      const s = setup(layer)
      press(key(), [s.gate.capture], [s.menu, s.dialog, s.panel])
      expect(s.state.open).toBe(false)
      expect(s.state.closedPanel).toBe(0)
    })
    it(`a ${layer} closes alone when its listener runs AFTER the panel's`, () => {
      const s = setup(layer)
      press(key(), [s.gate.capture], [s.panel, s.menu, s.dialog])
      expect(s.state.open).toBe(false)
      expect(s.state.closedPanel).toBe(0)
    })
    it(`the next Escape, with the ${layer} gone, closes the panel`, () => {
      const s = setup(layer)
      press(key(), [s.gate.capture], [s.menu, s.dialog, s.panel])
      press(key(), [s.gate.capture], [s.menu, s.dialog, s.panel])
      expect(s.state.closedPanel).toBe(1)
    })
    it(`a held Escape closes the ${layer} and then does not carry on into the panel`, () => {
      const s = setup(layer)
      press(key(), [s.gate.capture], [s.menu, s.dialog, s.panel])
      press(key('Escape', true), [s.gate.capture], [s.menu, s.dialog, s.panel])
      press(key('Escape', true), [s.gate.capture], [s.menu, s.dialog, s.panel])
      expect(s.state.closedPanel).toBe(0)
    })
  }

  it('an Escape the search box already handled (defaultPrevented) does not close the panel', () => {
    const s = setup('search')
    press(key(), [s.gate.capture], [s.search, s.panel])
    expect(s.state.closedPanel).toBe(0)
  })

  it('ignores other keys', () => {
    const s = setup('none')
    const e = key('a')
    s.gate.capture(e)
    expect(s.gate.shouldClose(e)).toBe(false)
  })
})

describe('Escape in the other flyouts (not layered): as it always was', () => {
  it('closes with a menu or dialog showing, with the key already handled, and when held', () => {
    for (const layer of ['menu', 'dialog'] as const) {
      const s = setup(layer, false)
      press(key(), [s.gate.capture], [s.panel])
      expect(s.state.closedPanel, layer).toBe(1)
    }
    const s = setup('search', false)
    press(key(), [s.gate.capture], [s.search, s.panel])
    press(key('Escape', true), [s.gate.capture], [s.panel])
    expect(s.state.closedPanel).toBe(2)
  })
  it('still ignores other keys', () => {
    const s = setup('none', false)
    expect(s.gate.shouldClose(key('a'))).toBe(false)
  })
})

describe('layerShowing: what counts as a layer', () => {
  interface Fake { role: string }
  const page = (els: Fake[]) => ({
    // Answers the way a page does: the elements whose role the selector names.
    querySelectorAll: (sel: string) => els.filter(e => sel.includes(`[role="${e.role}"]`)),
  })
  const panelOf = (inside: Fake[]) => ({ contains: (el: unknown) => inside.includes(el as Fake) })

  it('sees a menu and a dialog', () => {
    expect(layerShowing(page([{ role: 'menu' }]), panelOf([]))).toBe(true)
    expect(layerShowing(page([{ role: 'dialog' }]), panelOf([]))).toBe(true)
  })
  it('does not see other roles or an empty page', () => {
    expect(layerShowing(page([{ role: 'listbox' }]), panelOf([]))).toBe(false)
    expect(layerShowing(page([]), panelOf([]))).toBe(false)
  })
  it('does not count a menu inside the panel itself', () => {
    const inner = { role: 'menu' }
    expect(layerShowing(page([inner]), panelOf([inner]))).toBe(false)
    expect(layerShowing(page([inner, { role: 'dialog' }]), panelOf([inner]))).toBe(true)
  })
  it('asks with the shared selector', () => {
    expect(LAYER_SELECTOR).toBe('[role="menu"], [role="dialog"]')
  })
})

describe('wiring', () => {
  const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '')
  const flyout = code(callFlyout)

  it('CallFlyout: captures first, asks layerShowing over the page and the panel, closes only when the gate says so', () => {
    expect(flyout).toMatch(/createEscapeGate\(\(\) => layerShowing\(document, panel\.value\), \(\) => props\.layeredEscape\)/)
    expect(flyout).toMatch(/addEventListener\('keydown', escapeGate\.capture, true\)/)
    expect(flyout).toMatch(/if \(escapeGate\.shouldClose\(e\)\) requestClose\(\)/)
    expect(flyout).toMatch(/removeEventListener\('keydown', escapeGate\.capture, true\)/)
  })
  it('CallFlyout: layeredEscape is a prop, off by default', () => {
    expect(flyout).toMatch(/layeredEscape\?: boolean/)
    expect(flyout).toMatch(/layeredEscape: false/)
  })
  it('only the music panel opts in', () => {
    expect(code(musicFlyout)).toMatch(/<CallFlyout[^>]*\blayered-escape\b/)
    for (const src of [micFlyout, cameraFlyout, moreFlyout]) expect(code(src)).not.toMatch(/layered-?[eE]scape/)
  })
  it('the click-away uses the same selector, written once', () => {
    expect(flyout).toContain('pressInLayer(e.target, props.layeredEscape)')
    expect(flyout).not.toMatch(/\[role="menu"\]/)
  })
  it('takes a width and keeps it inside the 8 px edge', () => {
    expect(flyout).toMatch(/width\?: number/)
    expect(flyout).toMatch(/min\(\$\{props\.width\}px, 100vw - \$\{EDGE \* 2\}px\)/)
  })
})

import { pressInLayer } from '../callFlyoutEscape'

describe('a press that is not a click-away', () => {
  /** An element, by the two questions the rule asks of it. */
  const node = (o: { inside?: boolean; overlay?: boolean }) => ({
    closest: (s: string) => (o.inside && s === LAYER_SELECTOR ? {} : null),
    matches: (s: string) => !!o.overlay && s === '.overlay',
    querySelector: (s: string) => (o.overlay && s === ':scope > [role="dialog"]' ? {} : null),
  })
  it('inside a menu or a dialog', () => expect(pressInLayer(node({ inside: true }), false)).toBe(true))
  it('on a dialog\'s backdrop, which is the dialog\'s parent', () => expect(pressInLayer(node({ overlay: true }), true)).toBe(true))
  it('not on the page', () => expect(pressInLayer(node({}), true)).toBe(false))
  it('a panel that opens no layers of its own treats a backdrop as before', () => expect(pressInLayer(node({ overlay: true }), false)).toBe(false))
  /** The context menu's dimmed backdrop, which closes the menu by itself. */
  const scrim = { closest: () => null, matches: (s: string) => s === '.cm-scrim', querySelector: () => null }
  it('on a menu\'s scrim, which closes the menu only', () => expect(pressInLayer(scrim, true)).toBe(true))
  it('mic, camera and More treat a scrim as before', () => expect(pressInLayer(scrim, false)).toBe(false))
  it('CallFlyout asks it, gated on layeredEscape', () => {
    expect(callFlyout).toContain('pressInLayer(e.target, props.layeredEscape)')
  })
})
