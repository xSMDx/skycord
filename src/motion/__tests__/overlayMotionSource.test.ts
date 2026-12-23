/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 4 of the approved motion (pop-ups). Source reads, like the other waves.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const modal = () => read('components/modals/ModalBase.vue')

describe('O-01 / O-02 dialogs and the quick switcher', () => {
  it('offers a dialog pose and a fade, dialog by default', () => {
    const m = modal()
    expect(m).toMatch(/motion\?: 'dialog' \| 'fade'/)
    expect(m).toMatch(/perspective\(500px\) rotateX\(-20deg\) rotateY\(0deg\) scale\(\.8\)/)
    expect(m).toMatch(/transform var\(--spring-dialog-dur\) var\(--spring-dialog\)/)
    expect(m).toMatch(/\.mb-enter-from \.modal\.m-fade,\s*\.mb-leave-to\s+\.modal\.m-fade\s*\{ opacity: 0; filter: blur\(var\(--blur-pop\)\); \}/)
    expect(m).toMatch(/backdrop-filter: blur\(var\(--blur-pop\)\)/)
  })

  it('names the pop-up timings as tokens that Reduced halves and Off removes, and blur obeys the Blur switch', () => {
    const t = read('styles/tokens.css')
    expect(t).toMatch(/--dur-dialog-in:\s*400ms/)
    expect(t).toMatch(/--dur-dialog-out:\s*200ms/)
    expect(t).toMatch(/--ease-dialog-in:\s*cubic-bezier\(\.215, \.61, \.355, 1\)/)
    expect(t).toMatch(/--ease-dialog-out:\s*cubic-bezier\(\.33, \.17, \.67, \.5\)/)
    expect(t).toMatch(/--dur-dialog-in:\s*200ms;\s*\n\s*--dur-dialog-out:\s*100ms/)
    expect(t).toMatch(/:root\[data-blur="off"\] \{ --blur-pop: 0px; \}/)
  })

  it('the quick switcher fades, and the dead keyframes are gone', () => {
    expect(read('components/modals/QuickSwitcherModal.vue')).toMatch(/<ModalBase[^>]*motion="fade"/)
    expect(read('components/modals/QuickSwitcherModal.vue')).not.toMatch(/@keyframes (fade|drop)\b/)
    expect(read('components/modals/ReactionPickerModal.vue')).not.toMatch(/@keyframes (fade|pop)\b/)
    expect(read('components/modals/ReplyTreeModal.vue')).not.toMatch(/@keyframes rt-(fade|pop)\b/)
  })
})

describe('O-03 settings grows out of the gear', () => {
  it('grows from the gear on the grow spring, unfolds its rows, and shrinks back on growBack', () => {
    const s = read('components/modals/SettingsModal.vue')
    expect(s).toMatch(/origin\?: Element \| null/)
    expect(s).toMatch(/import \{[^}]*\bgrowFrom\b[^}]*\bstaggerIn\b[^}]*\} from '@\/motion'/)
    expect(s).toMatch(/growFrom\(panel, props\.origin, \{ spring: PALETTE\.grow, fromRadius: '50%', toRadius \}\)/)
    expect(s).toMatch(/growFrom\(panel, props\.origin, \{ reverse: true, spring: PALETTE\.growBack, fromRadius: '50%', toRadius \}\)/)
    expect(s).toMatch(/delay: 160/)
    expect(s).toMatch(/v-bind="growHooks"/)
  })

  it('adds growBack (400/40, approved on the card) to the palette and its tokens', () => {
    expect(JSON.parse(read('motion/palette.json')).growBack).toEqual({ stiffness: 400, damping: 40 })
    expect(read('styles/tokens.css')).toMatch(/--spring-grow-back:/)
  })

  it('the gear buttons hand Settings the element they are', () => {
    const c = read('views/ChatApp.vue')
    expect((c.match(/@click\.stop="openSettings\('account', \$event\.currentTarget as Element\)"/g) || []).length).toBe(2)
    expect(c).toMatch(/<SettingsModal[^>]*:origin="settingsOrigin"/)
  })
})

describe('O-05 profile card grows from its corner', () => {
  it('springs in from the corner nearest the click and leaves quickly', () => {
    const p = read('components/profile/ProfilePopout.vue')
    expect(p).not.toMatch(/pp-in/)
    expect(p).toMatch(/PALETTE\.expressive/)
    expect(p).toMatch(/transform: 'scale\(\.94\)', opacity: 0/)
    expect(p).toMatch(/nearestCorner\(/)
    expect(p).toMatch(/\.pp-leave-active \{\s*transition: opacity var\(--dur-exit\) var\(--ease-in\), transform var\(--dur-exit\) var\(--ease-in\);\s*\}/)
  })
})

describe('O-04 menus, popovers and flyouts', () => {
  const cm = () => read('components/ui/ContextMenu.vue')
  it('opens menus from .9 over 220ms, unfolds the rows, and leaves back into the origin', () => {
    const c = cm()
    expect(c).not.toMatch(/cm-pop/)
    expect(c).toMatch(/\.cm-enter-active:not\(\.sheet\) \{ transition: opacity var\(--dur-menu\) var\(--ease-dialog-in\), transform var\(--dur-menu\) var\(--ease-dialog-in\); \}/)
    expect(c).toMatch(/\.cm-enter-from:not\(\.sheet\) \{ opacity: 0; transform: scale\(\.9\); \}/)
    expect(c).toMatch(/import \{[^}]*\buseSharedHighlight\b[^}]*\bstaggerIn\b[^}]*\} from '@\/motion'/)
    expect(read('styles/tokens.css')).toMatch(/--dur-menu:\s*220ms/)
  })
  it('moves one accent surface with the pointer and the arrow keys, and draws a tick when it turns on', () => {
    const c = cm()
    expect(c).toMatch(/useSharedHighlight\(el, ROW\)/)
    expect(c).toMatch(/watch\(active, [\s\S]{0,200}hl\.to\(/)
    expect(c).toMatch(/--hl-bg: var\(--accent\)/)
    expect(c).toMatch(/strokeDashoffset/)
  })
  it('AnchoredPanel and CallFlyout open from .9 over 220ms', () => {
    const a = read('components/ui/AnchoredPanel.vue')
    expect(a).toMatch(/\.ap-enter-active \{ transition: opacity var\(--dur-menu\) var\(--ease-dialog-in\), transform var\(--dur-menu\) var\(--ease-dialog-in\); \}/)
    expect(a).toMatch(/\.ap-enter-from \{ opacity: 0; transform: scale\(\.9\); \}/)
    const f = read('components/voice/CallFlyout.vue')
    expect(f).not.toMatch(/fly-pop-/)
    expect(f).toMatch(/\.fly-enter-from \{ opacity: 0; transform: scale\(\.9\); \}/)
  })
})

describe('O-06 tooltips', () => {
  it('the first tip springs in from .7 toward its trigger and leaves the same way; warm swaps show at once', () => {
    const t = read('components/ui/TooltipLayer.vue')
    expect(t).toMatch(/\.tip-enter-from\s*\{ opacity: 0; transform: scale\(\.7\); \}/)
    expect(t).toMatch(/transform var\(--spring-tooltip-dur\) var\(--spring-tooltip\)/)
    expect(t).toMatch(/\.tip-leave-to\s*\{ opacity: 0; transform: scale\(\.7\); \}/)
    expect(t).toMatch(/\.tip\.tip-warm\.tip-enter-active \{ transition: none; \}/)
    expect(t).toMatch(/\.tip-top\s*\{ transform-origin: 50% 100%; \}/)
    const u = read('composables/useTooltip.ts')
    expect(u).toMatch(/export const OPEN_DELAY = 400/)
    expect(u).toMatch(/tip\.warm = warm/)
  })
})

describe('O-07 toast stack', () => {
  it('rises on the toast spring, stacks and unfolds, and leaves through the edge', () => {
    const s = read('components/ui/ToastStack.vue')
    expect(s).toMatch(/transform var\(--spring-toast-dur\) var\(--spring-toast\)/)
    expect(s).toMatch(/\.ts-item\.ts-enter-from \{[^}]*translateY\(100%\) scale\(\.96\)[^}]*filter: blur\(var\(--blur-pop\)\)/)
    expect(s).toMatch(/\.ts-item\.ts-leave-active \{ transition: transform var\(--dur-dialog-out\) var\(--ease-dialog-out\)/)
    expect(s).toMatch(/Math\.max\(\.9, 1 - \.05 \* i\)/)
    expect(s).toMatch(/PEEK = 12/)
    expect(s).toMatch(/GAP = 12/)
    expect(s).toMatch(/i \* 30/)
    expect(s).toMatch(/SWIPE = 40/)
  })

  it('every toast, and the update notice, goes through the one stack', () => {
    const c = read('views/ChatApp.vue')
    expect(c).toMatch(/const showToast = \(msg: string\) => \{ pushToast\(msg\) \}/)
    expect(c).toMatch(/<ToastStack \/>/)
    expect(c).not.toMatch(/class="app-toast"/)
    expect(c).not.toMatch(/class="app-update"/)
    expect(c).toMatch(/pushToast\(`Skycord \$\{s\.version\} is ready to install\.`, \{ sticky: true,/)
  })
})

describe('O-08 phone sheet release', () => {
  it('settles a released sheet on the sheet spring, with no literal timing left', () => {
    const m = read('components/modals/ModalBase.vue')
    const c = read('components/ui/ContextMenu.vue')
    for (const src of [m, c]) {
      expect(src).toMatch(/transition: transform var\(--spring-sheet-dur\) var\(--spring-sheet\);/)
      expect(src).not.toMatch(/transition:transform \.2\ds/)
    }
    const d = read('styles/__tests__/durationTokens.test.ts')
    expect(d).not.toMatch(/selector: '\.modal\.sheet'/)
    expect(d).not.toMatch(/selector: '\.cm\.sheet'/)
  })
})

describe('O-04 review fix: menu labels follow the surface', () => {
  // Found in the final review: the label turned the on-accent colour on
  // :hover / .active even when the surface was not under it (a submenu open,
  // the pointer gone, a phone sheet's sticky :hover), invisible on the panel.
  it('colours a label only on the row the surface is on', () => {
    const c = read('components/ui/ContextMenu.vue')
    expect(c).not.toMatch(/\.cm-row:hover, \.cm-row\.active\s*\{ color: var\(--text-on-accent\)/)
    expect(c).toMatch(/\.cm-row\.lit\s*\{ color: var\(--text-on-accent\); \}/)
    expect(c).toMatch(/lit: i === litMain/)
    expect(c).toMatch(/lit: j === litSub/)
    expect(c).toMatch(/hl\.current\.value\?\.getAttribute\('data-i'\)/)
  })
  it('gives the row whose submenu is open a neutral fill, readable without the surface', () => {
    expect(read('components/ui/ContextMenu.vue')).toMatch(/\.cm-row\[aria-expanded="true"\]:not\(\.lit\)\s*\{ background: var\(--hover-strong\); \}/)
  })
})
