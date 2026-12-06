/**
 * useAppearance.applyAppearance — the inline accent properties it sets/clears
 * on <html>, and the name-hover regression this covers: an inline
 * --name-hover always outranks tokens.css's html.names-plain rule (inline
 * style beats any non-!important stylesheet selector), so "Display Name
 * Styles: off" silently stopped working the moment a dark-family theme had an
 * explicit accent — see applyAppearance's dark-family branch.
 */
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'
import { onAccentText, accentTintsOnLight, SKY_DARK } from '../onAccent'

// Same reason as themeCode.test.ts: useAppearance pulls in materialScheme →
// @material/material-color-utilities, whose published ESM uses extensionless
// relative imports Vite resolves and bare Node does not. Nothing here
// exercises Material You, so the dependency is stubbed rather than made
// loadable for the sake of this one file.
vi.mock('../materialScheme', () => ({
  SCHEME_TOKEN_KEYS: [],
  buildSchemeTokens: () => ({}),
}))

let setAppearance: (patch: any, persist?: boolean) => void
let accentHex: { value: string }
let applyAppearance: () => void
let styleStore: Map<string, string>
let classSet: Set<string>

beforeAll(async () => {
  const localStore = new Map<string, string>()
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => localStore.get(k) ?? null,
    setItem: (k: string, v: string) => void localStore.set(k, v),
    removeItem: (k: string) => void localStore.delete(k),
  }

  // A real (if minimal) style/classList/dataset, backed by maps this file can
  // assert against — themeCode.test.ts's no-op stubs are enough to import the
  // module but can't tell us WHICH properties applyAppearance touched, which
  // is exactly the question the name-hover regression turns on.
  styleStore = new Map<string, string>()
  classSet = new Set<string>()
  const documentElement = {
    style: {
      setProperty: (k: string, v: string) => void styleStore.set(k, v),
      removeProperty: (k: string) => void styleStore.delete(k),
      getPropertyValue: (k: string) => styleStore.get(k) ?? '',
    },
    classList: {
      add: (c: string) => void classSet.add(c),
      remove: (c: string) => void classSet.delete(c),
      toggle: (c: string, force?: boolean) => {
        const on = force === undefined ? !classSet.has(c) : force
        if (on) classSet.add(c); else classSet.delete(c)
        return on
      },
      contains: (c: string) => classSet.has(c),
    },
    dataset: {} as Record<string, string>,
    setAttribute() {}, removeAttribute() {}, innerHTML: '',
  }
  const inertEl = () => ({
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, innerHTML: '',
  })
  ;(globalThis as any).document = {
    documentElement,
    createElement: inertEl,
    querySelector: () => null,
    head: inertEl(),
  }

  const m = await import('../useAppearance')
  ;({ setAppearance, accentHex, applyAppearance } = m as any)
})

// applyAppearance's own removeProperty/setProperty calls for the DERIVED_KEYS
// and CUSTOM_TOKENS/SCHEME_TOKEN_KEYS groups run on every apply regardless of
// theme — irrelevant to what this file checks, so each test just resets the
// two stores it cares about rather than trying to predict every key touched.
beforeEach(() => {
  styleStore.clear()
  classSet.clear()
})

const ACCENT_INLINE_KEYS = [
  '--accent', '--accent-hover', '--accent-deep', '--accent-rgb', '--text-on-accent',
  '--name-hover', '--mention-fg', '--accent-text', '--time-token-fg',
]

describe('applyAppearance — inline accent properties', () => {
  it("'auto' clears every inline accent property", () => {
    // Seed non-empty state first — otherwise "absent" could just mean
    // "never set", not "cleared", and would pass even if the clearing code
    // were deleted outright.
    setAppearance({ theme: 'default', accent: '#5865f2', displayNameStyles: true }, false)
    expect(styleStore.get('--accent')).toBe('#5865f2')

    setAppearance({ accent: 'auto' }, false)
    for (const key of ACCENT_INLINE_KEYS) expect(styleStore.has(key), key).toBe(false)
  })

  it('an explicit accent sets the inline properties, including --text-on-accent measured for that accent', () => {
    // Yellow: the preset that first exposed --text-on-accent's old #ffffff
    // pin (1.89:1) — a real regression here fails loud, not quiet.
    setAppearance({ theme: 'default', accent: '#f0b232', displayNameStyles: true }, false)
    for (const key of ACCENT_INLINE_KEYS) expect(styleStore.has(key), key).toBe(true)
    expect(styleStore.get('--accent')).toBe('#f0b232')
    expect(styleStore.get('--text-on-accent')).toBe(onAccentText('#f0b232'))
  })

  it('plain names (Display Name Styles: off) are not overridden by an inline --name-hover on a dark theme with an explicit accent', () => {
    setAppearance({ theme: 'default', accent: '#5865f2', displayNameStyles: false }, false)

    // The class side of "plain" was never broken — it's the inline property
    // racing ahead of it that was. Checking both pins down which half a
    // regression would be in.
    expect(classSet.has('names-plain')).toBe(true)
    expect(styleStore.has('--name-hover'), '--name-hover must be left unset so html.names-plain (tokens.css) decides it').toBe(false)

    // --mention-fg carries the SAME computed value as --name-hover (see
    // accentTintsOnDark's comment in onAccent.ts) but answers an unrelated
    // question — inline @mention colour, not the display-name hover tint —
    // and must keep being set even while displayNameStyles is off.
    expect(styleStore.has('--mention-fg')).toBe(true)
  })

  it('an explicit accent still sets --name-hover when Display Name Styles is on', () => {
    setAppearance({ theme: 'default', accent: '#5865f2', displayNameStyles: true }, false)
    expect(classSet.has('names-plain')).toBe(false)
    expect(styleStore.has('--name-hover')).toBe(true)
    expect(styleStore.get('--name-hover')).toBe(styleStore.get('--mention-fg'))
  })

  // Regression: these four used to be CLEARED on a light theme, leaving the
  // stylesheet's var(--accent) / var(--accent-deep) to paint an explicit
  // bright accent directly — correct for 'auto's own deep Sky, wrong (2.30:1)
  // for a colour the user picked.
  it('an explicit accent on a light theme is derived through accentTintsOnLight, not left for the stylesheet to paint raw', () => {
    setAppearance({ theme: 'light', accent: '#38b6f1', displayNameStyles: true }, false)
    const { mentionFg, accentText } = accentTintsOnLight('#38b6f1')
    for (const key of ACCENT_INLINE_KEYS) expect(styleStore.has(key), key).toBe(true)
    expect(styleStore.get('--mention-fg')).toBe(mentionFg)
    expect(styleStore.get('--name-hover')).toBe(mentionFg)
    expect(styleStore.get('--accent-text')).toBe(accentText)
    expect(styleStore.get('--time-token-fg')).toBe(accentText)
  })

  it("'auto' still clears every inline accent property on a light theme", () => {
    setAppearance({ theme: 'light', accent: '#38b6f1', displayNameStyles: true }, false)
    setAppearance({ accent: 'auto' }, false)
    for (const key of ACCENT_INLINE_KEYS) expect(styleStore.has(key), key).toBe(false)
  })
})

/*
 * Only colours reach the page. A theme applied before shared values were
 * checked is still saved in localStorage, and it comes back through
 * setAppearance without ever passing parseTheme, so the check has to happen
 * here as well as at the door.
 */
describe('applyAppearance — only colours reach the page', () => {
  // example.invalid is reserved and never resolves.
  const OUTSIDE = 'url(https://example.invalid/x.png)'

  it('an accent that is not a colour is treated as auto', () => {
    setAppearance({ theme: 'default', accent: '#5865f2' }, false)
    setAppearance({ accent: OUTSIDE }, false)
    for (const key of ACCENT_INLINE_KEYS) expect(styleStore.has(key), key).toBe(false)
    expect(accentHex.value).toBe(SKY_DARK)
  })

  it('a custom value that is not a colour is not written, and neither is anything derived from it', () => {
    setAppearance({ theme: 'custom', scheme: 'off', accent: 'auto', custom: { '--bg-chat': OUTSIDE, '--bg-panel': '#112233' } }, false)
    expect(styleStore.get('--bg-panel')).toBe('#112233')
    expect(styleStore.has('--bg-chat')).toBe(false)
    expect(styleStore.has('--bg-input')).toBe(false)   // derived from --bg-chat
  })

  it('a property the custom editor does not offer is never written', () => {
    setAppearance({ theme: 'custom', scheme: 'off', accent: 'auto', custom: { 'background-image': OUTSIDE, '--bg-floor': '#000000' } }, false)
    expect(styleStore.has('background-image')).toBe(false)
    expect(styleStore.get('--bg-floor')).toBe('#000000')
  })

  it('nothing written to the page carries a url', () => {
    setAppearance({
      theme: 'custom', scheme: 'off', accent: OUTSIDE,
      custom: { '--bg-chat': OUTSIDE, '--text-1': OUTSIDE, background: OUTSIDE },
    }, false)
    for (const [k, v] of styleStore) expect(v, k).not.toMatch(/url\(/i)
  })
})

describe('theme changes cross-fade (owner-approved S-02)', () => {
  const withTransition = () => {
    const calls: number[] = []
    ;(globalThis as any).document.startViewTransition = (cb: () => void) => { calls.push(1); cb(); return { finished: Promise.resolve() } }
    return calls
  }
  it('a user colour change runs inside a view transition when the browser has one', () => {
    const calls = withTransition()
    setAppearance({ theme: 'midnight' }, false)
    expect(calls).toHaveLength(1)
    expect((globalThis as any).document.documentElement.dataset.theme).toBe('midnight')
    delete (globalThis as any).document.startViewTransition
  })
  it('a change that is not a colour (text size) applies plainly', () => {
    const calls = withTransition()
    setAppearance({ msgSize: 16 }, false)
    expect(calls).toHaveLength(0)
    delete (globalThis as any).document.startViewTransition
  })
  it('without the API, or at boot, it applies plainly', () => {
    setAppearance({ theme: 'amoled' }, false)
    expect((globalThis as any).document.documentElement.dataset.theme).toBe('amoled')
    const calls = withTransition()
    applyAppearance()
    expect(calls).toHaveLength(0)
    delete (globalThis as any).document.startViewTransition
  })
})

describe('theme cross-fade review fix: continuous pickers', () => {
  // Found in the final review: the accent and custom colour pickers call
  // setAppearance on every input event; each started a page-wide fade.
  it('fades the first change of a burst and applies the rest plainly', () => {
    const calls: number[] = []
    ;(globalThis as any).document.startViewTransition = (cb: () => void) => { calls.push(1); cb(); return { finished: Promise.resolve() } }
    setAppearance({ accent: '#5865f2' }, false)
    setAppearance({ accent: '#5a66f0' }, false)
    setAppearance({ accent: '#5c67ee' }, false)
    expect(calls).toHaveLength(1)
    delete (globalThis as any).document.startViewTransition
  })
})
