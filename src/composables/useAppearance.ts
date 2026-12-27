/**
 * Appearance settings — theme, accent, density, message sizing, fonts, and a
 * custom-color mode. Applied by flipping CSS custom properties / data-attributes
 * on <html>, persisted to localStorage, restored in main.ts before first paint.
 */
import { motionMode } from '@/motion/mode'
import { reactive, computed } from 'vue'
import { buildSchemeTokens, SCHEME_TOKEN_KEYS, type SchemeName } from './materialScheme'
import { onAccentText, resolveAccentHex, isLightTheme, isAutoAccent, accentTintsOnDark, accentTintsOnLight } from './onAccent'
import { migrateSavedAppearance, APPEARANCE_VERSION } from './appearanceMigration'
import {
  automaticTheme, onSystemChange, pickMode, pickStudio, pickVariant, seedVariants, setAutomatic,
  type DarkVariant, type Family, type LightVariant, type ThemeState,
} from './themeMode'
import { ALL_PRESETS } from './themePresets'

export type Theme =
  | 'default' | 'midnight' | 'amoled' | 'light' | 'light-dim' | 'custom'
  // Studio themes — surfaces defined in tokens.css, accent in THEME_OPTS.
  | 'spotify' | 'apple' | 'linear' | 'vercel' | 'stripe' | 'github' | 'notion'
  | 'stoat' | 'discord'
export type Density = 'cozy' | 'compact' | 'roomy'

export interface Appearance {
  theme:          Theme
  accent:         string
  density:        Density
  msgSize:        number          // px
  groupSpacing:   number          // px
  fontUi:         string          // key into UI_FONTS
  fontMono:       string          // key into MONO_FONTS
  showSendButton: boolean
  custom:         Record<string, string>  // token → value (used when theme === 'custom')
  scheme:         SchemeName       // Material-You palette variant ('off' = use theme presets)
  contrast:       number           // -1 (reduced) .. 1 (high)
  emojiPack:      EmojiPack        // emoji rendering style in messages
  underlineLinks: boolean          // always underline message links
  linkPreviews:   boolean          // cards, pictures and GIFs under links; not part of a theme
  displayNameStyles: boolean       // render custom name colors/effects (off = plain)
  msgLayout:      MsgLayout        // Chat Message Display — 'compact' = single-line
  zoom:           number           // interface zoom, 50–200 (%)
  reduceMotion:   boolean          // stop app animations (see tokens.css [data-motion])
  automatic:      boolean          // follow the OS light/dark preference (themeMode.ts)
  lastLight:      LightVariant     // the light variant Automatic uses
  lastDark:       DarkVariant      // the dark variant Automatic uses
  /**
   * Where the music room takes its colour from.
   *
   * 'artwork' washes the header in the playing record's own colours, which
   * is the whole character of that screen; 'accent' keeps it in the theme
   * you chose, for anyone who finds a surface that changes per track more
   * restless than it is pleasant. Only this one screen is affected either
   * way — nothing else in the app takes colour from content.
   */
  musicColour:    MusicColour
}

export type MusicColour = 'artwork' | 'accent'

export type EmojiPack = 'native' | 'twemoji' | 'noto'
export type MsgLayout = 'cozy' | 'compact'

const KEY = 'sykord_appearance'
const DEFAULTS: Appearance = {
  theme: 'default', accent: 'auto', density: 'cozy', musicColour: 'artwork',
  msgSize: 15, groupSpacing: 17, fontUi: 'Archivo', fontMono: 'Consolas',
  showSendButton: true, custom: {}, scheme: 'off', contrast: 0, emojiPack: 'native',
  underlineLinks: false, linkPreviews: true, displayNameStyles: true, msgLayout: 'cozy', zoom: 100,
  reduceMotion: false, automatic: false, lastLight: 'light', lastDark: 'default',
}

export const ACCENT_PRESETS: { name: string; hex: string }[] = [
  { name: 'Sky', hex: '#38b6f1' },      { name: 'Blurple', hex: '#5865f2' },
  { name: 'Green', hex: '#23a55a' },    { name: 'Teal', hex: '#1abc9c' },
  { name: 'Blue', hex: '#3498db' },     { name: 'Pink', hex: '#eb459e' },
  { name: 'Red', hex: '#ed4245' },      { name: 'Orange', hex: '#e67e22' },
  { name: 'Yellow', hex: '#f0b232' },   { name: 'Purple', hex: '#9b59b6' },
]

export const UI_FONTS: Record<string, string> = {
  'Archivo': "'Archivo','Noto Sans',-apple-system,BlinkMacSystemFont,system-ui,sans-serif",
  'Inter':   "'Inter',-apple-system,system-ui,sans-serif",
  'Roboto':  "'Roboto',-apple-system,system-ui,sans-serif",
  'System':  "system-ui,-apple-system,BlinkMacSystemFont,sans-serif",
}
export const MONO_FONTS: Record<string, string> = {
  'Consolas':       "'Consolas','Menlo',monospace",
  'Fira Code':      "'Fira Code','Consolas',monospace",
  'JetBrains Mono': "'JetBrains Mono','Consolas',monospace",
}

// Surfaces/text the custom editor doesn't expose directly but derives from the
// 4 anchors (so a custom theme covers the whole chrome). Cleared each apply.
const DERIVED_KEYS = [
  '--bg-raised', '--bg-deep', '--bg-input', '--bg-chatbar', '--bg-chatbar-focus',
  '--text-2', '--text-3', '--text-faint',
]

// Tokens the custom editor can override.
export const CUSTOM_TOKENS: { key: string; label: string; fallback: string }[] = [
  { key: '--bg-chat',  label: 'Chat background',   fallback: '#313338' },
  { key: '--bg-panel', label: 'Panels / sidebar',  fallback: '#2b2d31' },
  { key: '--bg-floor', label: 'App chrome',         fallback: '#111214' },
  { key: '--text-1',   label: 'Body text',          fallback: '#dcddde' },
]

// ── What a theme may hold ────────────────────────────────────────────────────
// A theme from a code or a link was made by somebody else, and its values are
// written onto the page as CSS. So each field must be what the settings screen
// itself makes: a colour is #rrggbb, a number sits in its slider's range, a
// name is one the app knows, a switch is a boolean. A field that is anything
// else is dropped on its own, and the rest of the theme still applies. The
// server keeps the same rule for shared links (themesController).
const HEX_COLOUR = /^#[0-9a-f]{6}$/i
export const isHexColour = (v: unknown): v is string => typeof v === 'string' && HEX_COLOUR.test(v)
/** The accent to paint with: 'auto' unless the setting is a real colour. */
const safeAccent = (v: unknown): string => isHexColour(v) ? v : 'auto'
const CUSTOM_KEYS = new Set(CUSTOM_TOKENS.map(t => t.key))
/** The custom editor's own tokens holding colours, and nothing else; null if not an object. */
const customColours = (v: unknown): Record<string, string> | null => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [k, c] of Object.entries(v)) if (CUSTOM_KEYS.has(k) && isHexColour(c)) out[k] = c
  return out
}
const THEME_IDS = new Set<string>(ALL_PRESETS.map(p => p.id))
const SCHEMES: readonly SchemeName[] = ['off', 'tonalSpot', 'monochrome', 'neutral', 'fruitSalad']
const oneOf = (list: readonly string[]) => (v: unknown) => typeof v === 'string' && list.includes(v)
const keyOf = (map: Record<string, string>) => (v: unknown) =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(map, v)
const numberIn = (min: number, max: number) => (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const isBool = (v: unknown) => typeof v === 'boolean'
/** Every theme field but `custom`, which customColours filters entry by entry,
 *  and linkPreviews, which is checked when the saved settings load. */
const FIELD_OK: Partial<Record<keyof Appearance, (v: unknown) => boolean>> = {
  theme:             v => typeof v === 'string' && THEME_IDS.has(v),
  accent:            v => v === 'auto' || isHexColour(v),
  density:           oneOf(['cozy', 'compact', 'roomy']),
  msgSize:           numberIn(10, 30),
  groupSpacing:      numberIn(0, 48),
  fontUi:            keyOf(UI_FONTS),
  fontMono:          keyOf(MONO_FONTS),
  showSendButton:    isBool,
  scheme:            oneOf(SCHEMES),
  contrast:          numberIn(-1, 1),
  emojiPack:         oneOf(['native', 'twemoji', 'noto']),
  underlineLinks:    isBool,
  linkPreviews:      isBool,
  displayNameStyles: isBool,
  msgLayout:         oneOf(['cozy', 'compact']),
  zoom:              numberIn(50, 200),
}

const parseHex = (hex: string) => {
  const h = hex.replace('#', '')
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  return { r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16) }
}
const shade = (hex: string, p: number) => {
  const { r, g, b } = parseHex(hex)
  const f = (c: number) => Math.round(Math.min(255, Math.max(0, c * (1 + p))))
  return '#' + [f(r), f(g), f(b)].map(x => x.toString(16).padStart(2, '0')).join('')
}
const rgbTriple = (hex: string) => { const { r, g, b } = parseHex(hex); return `${r}, ${g}, ${b}` }

const load = (): Partial<Appearance> => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
    const out = migrateSavedAppearance(saved, Object.keys(UI_FONTS), Object.keys(MONO_FONTS)) as Partial<Appearance>
    // Decides whether pictures load, so anything but a switch is the default.
    if (!FIELD_OK.linkPreviews!(out.linkPreviews)) delete out.linkPreviews
    return out
  } catch { return {} }
}

export const appearance = reactive<Appearance>({ ...DEFAULTS, ...load() })
// A member on Midnight before Automatic existed keeps Midnight under it.
Object.assign(appearance, seedVariants(appearance))

// ── Light, Dark and Automatic ──────────────────────────────────────────────
// `theme` is still the id applied to [data-theme]; these choose it. The rules
// live in themeMode.ts, as pure functions with their own tests.
const DARK_QUERY = '(prefers-color-scheme: dark)'
const osDark = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches

const themeState = (): ThemeState => ({
  theme: appearance.theme, automatic: appearance.automatic,
  lastLight: appearance.lastLight, lastDark: appearance.lastDark,
})
const commitTheme = (next: ThemeState, extra: Partial<Appearance> = {}) =>
  setAppearance({ theme: next.theme, automatic: next.automatic, lastLight: next.lastLight, lastDark: next.lastDark, ...extra })

export const chooseFamily = (family: Family) => commitTheme(pickMode(themeState(), family))
export const chooseVariant = (v: LightVariant | DarkVariant) => commitTheme(pickVariant(themeState(), v, osDark()))
/** A Studio theme or Custom. `extra` carries the accent a Studio theme travels with. */
export const chooseStudio = (id: Theme, extra: Partial<Appearance> = {}) => commitTheme(pickStudio(themeState(), id), extra)
export const setAutomaticTheme = (on: boolean) => commitTheme(setAutomatic(themeState(), on, osDark()))

if (appearance.automatic) appearance.theme = automaticTheme(themeState(), osDark())
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia(DARK_QUERY).addEventListener?.('change', e => {
    const next = onSystemChange(themeState(), e.matches)
    if (next.theme !== appearance.theme) setAppearance({ theme: next.theme })
  })
}

// The phone layout's breakpoint — useViewport's MOBILE_MAX. Not imported from
// there: that module reads matchMedia at import time, and this one is loaded
// in places (tests, the theme-code parser) that have no window to ask.
const PHONE_QUERY = '(max-width: 768px)'
const onPhone = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  // Crossing the breakpoint (rotating a phone, dragging a window) swaps zoom on
  // or off without a reload.
  window.matchMedia(PHONE_QUERY).addEventListener?.('change', () => applyAppearance())
}

/**
 * `appearance.accent` may be the sentinel 'auto', which almost every consumer
 * never notices because it reads the `--accent` CSS custom property instead
 * (kept current by applyAppearance below, and meaningless as raw text). The
 * exception is anything that needs an actual colour rather than a variable —
 * a Lottie animation's baked-in fill is the case that forced this into
 * existence, since a Lottie JSON has no notion of `var(--accent)`. Read this
 * instead of `appearance.accent` wherever a real colour is required, or
 * 'auto' ends up parsed as one.
 */
export const accentHex = computed(() => resolveAccentHex(safeAccent(appearance.accent), appearance.theme))

export const applyAppearance = () => {
  const root = document.documentElement
  const a = appearance

  // Theme attribute (custom + default ride on the :root dark defaults)
  if (a.theme === 'default' || a.theme === 'custom') delete root.dataset.theme
  else root.dataset.theme = a.theme

  // Density
  if (a.density === 'cozy') delete root.dataset.density
  else root.dataset.density = a.density

  // Motion: usePerformance owns `data-motion` now (it also has to fold in the
  // performance level, not just this switch), so applyAppearance no longer
  // writes it — two writers of one attribute means whoever ran last wins.

  // Clear any inline surface/text overrides (custom + scheme), then re-apply
  // whichever mode is active. Inline vars win over the [data-theme] stylesheet.
  CUSTOM_TOKENS.forEach(t => root.style.removeProperty(t.key))
  SCHEME_TOKEN_KEYS.forEach(k => root.style.removeProperty(k))
  DERIVED_KEYS.forEach(k => root.style.removeProperty(k))

  if (a.scheme !== 'off') {
    // Material-You: generate the full surface/text palette from the accent seed.
    // This is a JS call, not a stylesheet, so 'auto' has nothing to resolve
    // against on its own — it needs the same concrete hex the CSS custom
    // properties below would show for this theme.
    const isDark = !isLightTheme(a.theme)
    const tokens = buildSchemeTokens(resolveAccentHex(safeAccent(a.accent), a.theme), a.scheme, isDark, a.contrast)
    for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v)
  } else if (a.theme === 'custom') {
    // Only the editor's own tokens, and only colours. What is applied here can
    // come straight from localStorage, saved from a theme taken in before
    // shared values were checked, so it is checked again at the page.
    const c = customColours(a.custom) ?? {}
    for (const [k, v] of Object.entries(c)) root.style.setProperty(k, v)
    // The editor only exposes 4 anchors; propagate them to the rest of the
    // chrome (sidebars, user panel, composer, secondary text) so the WHOLE app
    // follows a custom theme, not just the chat + main panel.
    const set = (k: string, v: string) => root.style.setProperty(k, v)
    if (c['--bg-panel']) set('--bg-raised', c['--bg-panel'])       // sidebar + settings shell
    if (c['--bg-floor']) set('--bg-deep', c['--bg-floor'])         // user panel
    if (c['--bg-chat']) {
      set('--bg-input',         shade(c['--bg-chat'], -0.45))      // inputs / code
      set('--bg-chatbar',       shade(c['--bg-chat'],  0.12))      // composer box
      set('--bg-chatbar-focus', shade(c['--bg-chat'],  0.20))
    }
    if (c['--text-1']) {
      set('--text-2', c['--text-1'])
      set('--text-3',     shade(c['--text-1'], -0.18))
      set('--text-faint', shade(c['--text-1'], -0.34))
    }
  }

  // 'auto' means "whatever this theme says": clearing the inline values lets
  // tokens.css decide, which is how the light themes get the deeper Sky. An
  // explicit accent is the user's choice and applies in every theme.
  // isAutoAccent, not a bare `=== 'auto'`, so an empty saved accent takes this
  // branch too instead of falling into the one below and asking shade('') for
  // a hex it doesn't have. safeAccent does the same for anything that is not
  // a colour at all: it reads as 'auto' and never reaches the page.
  const accent = safeAccent(a.accent)
  if (isAutoAccent(accent)) {
    for (const p of ['--accent', '--accent-hover', '--accent-deep', '--accent-rgb', '--text-on-accent',
                      '--name-hover', '--mention-fg', '--accent-text', '--time-token-fg']) {
      root.style.removeProperty(p)
    }
  } else {
    root.style.setProperty('--accent', accent)
    root.style.setProperty('--accent-hover', shade(accent, -0.12))
    // -12% is not enough for accent text on a light theme: accent-hover
    // measures 4.02:1 against 14px body text. -28% clears 4.5.
    root.style.setProperty('--accent-deep', shade(accent, -0.28))
    root.style.setProperty('--accent-rgb', rgbTriple(accent))
    root.style.setProperty('--text-on-accent', onAccentText(accent))

    // An explicit accent needs its own tints derived per theme family — dark
    // lightens toward white, light darkens toward black — the same split
    // 'auto' already gets from tokens.css choosing SKY_LIGHT (a deeper blue)
    // over SKY_DARK. The light stylesheet rules (var(--accent) /
    // var(--accent-deep)) are only correct for THAT deep Sky; a bright
    // user-chosen accent measured 2.30:1 for mentions falling back to them.
    // Recomputing on every apply (rather than leaving a stale value) is what
    // makes switching theme family with an explicit accent still correct —
    // without it, the other family's tint would sit in `root.style` and
    // outrank the stylesheet rule, since inline styles always win.
    const { mentionFg, accentText } = isLightTheme(a.theme) ? accentTintsOnLight(accent) : accentTintsOnDark(accent)
    // An inline style always outranks html.names-plain's stylesheet rule
    // (tokens.css), regardless of specificity, so unconditionally setting
    // --name-hover here silently defeated "Display Name Styles: off" for
    // anyone with an explicit accent. Only set it when styled names are on;
    // otherwise leave it unset, the same way the 'auto' branch above already
    // leaves it unset for every accent property. --mention-fg keeps this
    // value regardless — it answers an unrelated question (inline @mention
    // colour), not display-name hover.
    if (a.displayNameStyles) root.style.setProperty('--name-hover', mentionFg)
    else root.style.removeProperty('--name-hover')
    root.style.setProperty('--mention-fg', mentionFg)
    root.style.setProperty('--accent-text', accentText)
    root.style.setProperty('--time-token-fg', accentText)
  }

  // Sizing + fonts
  root.style.setProperty('--msg-font-size', `${a.msgSize}px`)
  root.style.setProperty('--msg-group-gap', `${a.groupSpacing}px`)
  // The fallback names the default rather than a literal key, so renaming a font
  // can never again leave it pointing at nothing.
  root.style.setProperty('--font-ui', UI_FONTS[a.fontUi] || UI_FONTS[DEFAULTS.fontUi])
  root.style.setProperty('--font-mono', MONO_FONTS[a.fontMono] || MONO_FONTS[DEFAULTS.fontMono])

  // Readability + density extras
  // Interface zoom is a desktop setting. On a phone it is ignored, though the
  // saved value is kept (and still travels in a shared theme): 150% turns a
  // 360px screen into a 240px layout, and a theme someone shared from their
  // desktop must not do that to a phone.
  const zoom = onPhone() ? 100 : a.zoom
  if (zoom === 100) {
    root.style.removeProperty('zoom')
    root.style.removeProperty('--zoom-factor')
  } else {
    const zf = zoom / 100
    root.style.setProperty('zoom', String(zf))
    // Exposed so full-viewport containers (.app) can counter-scale and not clip.
    root.style.setProperty('--zoom-factor', String(zf))
  }
  if (a.msgLayout === 'compact') root.dataset.msgLayout = 'compact'
  else delete root.dataset.msgLayout
  root.classList.toggle('underline-links', a.underlineLinks)
  root.classList.toggle('names-plain', !a.displayNameStyles)
}

/*
 * A change of colour that the person makes cross-fades the whole app
 * (owner-approved S-02) through the View Transitions API where it exists.
 * Only colour (theme, accent, scheme, contrast, custom colours): a text-size
 * or zoom slider fires on every step and must apply as it moves. Never at boot
 * (main.ts calls applyAppearance directly), never under Off motion or the OS
 * setting.
 */
const RECOLOURS: (keyof Appearance)[] = ['theme', 'accent', 'scheme', 'contrast', 'custom', 'automatic']
type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => unknown }
// A colour picker being dragged (accent, custom tokens) and the contrast
// slider call this on every input event: only the first change of a burst of
// the same kind fades; the rest apply as they come (a page-wide fade per event
// would smear and lag).
const BURST_MS = 400
let lastFadeKind = ''
let lastFadeAt = 0
const applyWithFade = (kind: string) => {
  const now = Date.now()
  const burst = kind === lastFadeKind && now - lastFadeAt < BURST_MS
  lastFadeKind = kind
  lastFadeAt = now
  const doc = typeof document === 'undefined' ? null : (document as ViewTransitionDoc)
  if (!burst && doc?.startViewTransition && !motionMode().snap) doc.startViewTransition(() => applyAppearance())
  else applyAppearance()
}

// persist=false applies live without writing localStorage — used by theme preview.
export const setAppearance = (patch: Partial<Appearance>, persist = true) => {
  Object.assign(appearance, patch)
  if (persist) localStorage.setItem(KEY, JSON.stringify({ ...appearance, v: APPEARANCE_VERSION }))
  const kind = RECOLOURS.filter(k => k in patch).join()
  if (kind) applyWithFade(kind)
  else applyAppearance()
}
export const setCustomToken = (key: string, value: string) => {
  setAppearance({ theme: 'custom', automatic: false, custom: { ...appearance.custom, [key]: value } })
}

// ── Theme sharing — serialize the themeable subset to a portable code ───────
// Deliberately WITHOUT `reduceMotion`. Everything listed here travels inside a
// shared theme code, and motion is a setting about the person and their machine
// — not a look. Importing someone's palette must never switch your animations
// off, or back on.
export const THEME_FIELDS: (keyof Appearance)[] = [
  'theme', 'accent', 'density', 'msgSize', 'groupSpacing', 'fontUi', 'fontMono',
  'showSendButton', 'custom', 'scheme', 'contrast', 'emojiPack',
  'underlineLinks', 'displayNameStyles', 'msgLayout', 'zoom',
]
// The repo directory is misspelled "sykord"; the product is not. That typo
// reached users through the share code, which people paste to each other and
// see in chat. Emit the correct one and keep reading the old one forever —
// codes already sitting in message history have to keep working.
const PREFIX = 'skycord-theme:'
const LEGACY_PREFIX = 'sykord-theme:'
/** Both spellings, written out rather than factored — the two differ by a
 *  transposed letter, and a clever shared-suffix alternation gets it wrong. */
export const THEME_CODE_RE = /(?:skycord|sykord)-theme:[A-Za-z0-9_-]+/

// Keep only known theme fields from an arbitrary object (shared by code + link),
// each holding a value it may hold — see "What a theme may hold" above.
export const sanitizeTheme = (obj: any): Partial<Appearance> => {
  const out: Partial<Appearance> = {}
  if (!obj || typeof obj !== 'object') return out
  for (const k of THEME_FIELDS) {
    if (!(k in obj)) continue
    if (k === 'custom') {
      const c = customColours(obj.custom)
      if (c) out.custom = c
    } else if (FIELD_OK[k]?.(obj[k])) {
      (out as any)[k] = obj[k]
    }
  }
  return out
}

const b64urlEncode = (s: string) =>
  btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64urlDecode = (s: string) =>
  decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))

export const serializeTheme = (): string => {
  const data: any = { v: 1 }
  for (const k of THEME_FIELDS) data[k] = (appearance as any)[k]
  return PREFIX + b64urlEncode(JSON.stringify(data))
}

// Returns the themeable subset, or null if the code is malformed/unsupported.
export const parseTheme = (code: string): Partial<Appearance> | null => {
  try {
    // Anchored, and either spelling. The old code stripped the prefix from
    // ANYWHERE in the string, so a code whose base64 body happened to contain
    // the literal prefix would be silently mangled.
    const trimmed = code.trim()
    const body = trimmed.startsWith(PREFIX) ? trimmed.slice(PREFIX.length)
      : trimmed.startsWith(LEGACY_PREFIX) ? trimmed.slice(LEGACY_PREFIX.length)
      : trimmed
    const obj = JSON.parse(b64urlDecode(body))
    if (obj.v !== 1) return null
    return sanitizeTheme(obj)
  } catch { return null }
}

// ── Live preview / revert — apply a theme without persisting, then keep/undo ─
let _stash: Appearance | null = null
export const themePreview = reactive<{ active: boolean }>({ active: false })

export const previewTheme = (partial: Partial<Appearance>) => {
  if (!themePreview.active) _stash = JSON.parse(JSON.stringify(appearance))
  setAppearance(partial, false)   // apply live, do NOT touch localStorage
  themePreview.active = true
}
export const keepPreview = () => {
  setAppearance({}, true)         // persist whatever is currently applied
  themePreview.active = false; _stash = null
}
export const revertPreview = () => {
  // localStorage was never overwritten during preview, so restoring the reactive
  // state (no persist) is enough to return to the prior look.
  if (_stash) setAppearance(_stash, false)
  themePreview.active = false; _stash = null
}

export const useAppearance = () => ({
  appearance, setAppearance, setCustomToken,
  serializeTheme, parseTheme, sanitizeTheme,
  themePreview, previewTheme, keepPreview, revertPreview,
})
