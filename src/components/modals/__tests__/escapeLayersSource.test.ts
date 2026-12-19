/// <reference types="node" />
/**
 * Escape closes ONE layer at a time: an open context menu first, and only then
 * whatever sits under it (Server Settings, a modal).
 *
 * The real mechanism, found in a headless browser (the earlier source test only
 * checked that ServerSettingsModal had an `e.defaultPrevented || menu.open`
 * guard, and the browser proved the guard never fired):
 *
 *   - ChatApp registers its Escape handler on `document`. A document listener
 *     runs BEFORE any window listener, so it runs before ContextMenu's and
 *     ServerSettingsModal's.
 *   - That handler called closeCtx() (= closeMenu()) without marking the press
 *     handled (and so also pre-empted ContextMenu's flyout-first Escape). By the time ServerSettingsModal's window listener ran, the menu
 *     was already closed (menu.open false) and the event not default-prevented,
 *     so both of its guards passed and Settings closed under the menu.
 *   - ContextMenu's own Escape handling never saw the press as an open menu,
 *     for the same reason.
 *
 * Components cannot be mounted in the node environment, so this reads source.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const chatApp = readFileSync(resolve(__dirname, '../../../views/ChatApp.vue'), 'utf8')
const modal = readFileSync(resolve(__dirname, '../ServerSettingsModal.vue'), 'utf8')

const chatOnKey = chatApp.slice(
  chatApp.indexOf('const onKey = (e: KeyboardEvent) => {'),
  chatApp.indexOf('const onClick = () =>'),
)

describe('ChatApp Escape handler (document level, runs before every window listener)', () => {
  it('found the handler', () => {
    expect(chatOnKey).toMatch(/e\.key === 'Escape'/)
    expect(chatApp).toMatch(/document\.addEventListener\('keydown', onKey\)/)
  })

  it('leaves the press to an open context menu: does not close it, or anything else, itself', () => {
    // ContextMenu closes its flyout first, then the menu, and marks the press handled.
    expect(chatOnKey).toMatch(/if \(menu\.open\) return\n/)
  })

  it('ContextMenu handles Escape itself: flyout first, then the menu, marking the press handled', () => {
    const cm = readFileSync(resolve(__dirname, '../../ui/ContextMenu.vue'), 'utf8')
    expect(cm).toMatch(/case 'Escape':\n\s*case 'ArrowLeft': e\.preventDefault\(\); closeSub\(\)/)
    expect(cm).toMatch(/case 'Escape':\s+e\.preventDefault\(\); closeMenu\(\)/)
  })

  it('does that BEFORE it closes anything else', () => {
    const guard = chatOnKey.indexOf('if (menu.open)')
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(chatOnKey.indexOf('showSettings.value ='))
    expect(guard).toBeLessThan(chatOnKey.indexOf('confirmState.value = null'))
  })
})

describe('ServerSettingsModal Escape handler', () => {
  const onKey = modal.slice(modal.indexOf('let menuWasOpen'), modal.indexOf('onBeforeUnmount(() => window.removeEventListener'))

  it('records, in the capture phase, whether a menu was open when the press started', () => {
    // Capture on window runs before every document or window bubble listener,
    // so this reads the state before anyone can close the menu.
    expect(onKey).toMatch(/const onKeyCapture = \(e: KeyboardEvent\) => \{[\s\S]*?e\.key === 'Escape'[\s\S]*?menuWasOpen = menu\.open/)
    expect(onKey).toMatch(/window\.addEventListener\('keydown', onKeyCapture, true\)/)
    expect(onKey).toMatch(/window\.removeEventListener\('keydown', onKeyCapture, true\)/)
  })

  it('leaves the press alone when a menu was open at its start, whatever order the listeners ran in', () => {
    expect(onKey).toMatch(/if \(e\.defaultPrevented \|\| menuWasOpen \|\| menu\.open\) return/)
    expect(onKey.indexOf('menuWasOpen || menu.open')).toBeLessThan(onKey.indexOf("emit('close')"))
  })
})
