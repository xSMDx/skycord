import { describe, it, expect } from 'vitest'
import bar from '../PhoneTabBar.vue?raw'

/*
 * The bar cannot be mounted here (node, no DOM), so it is read from the source,
 * as the other component tests are. What its badges count and how a tab is
 * named are plain functions, tested in composables/__tests__/phoneTabs.
 */
const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(bar)?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(bar)?.[1].replace(/<!--[\s\S]*?-->/g, '') ?? ''
const style = [...bar.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

const rule = (selector: string): string => {
  const found = new RegExp(`(?:^|\\n)${selector.replace(/[.()[\]"]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style)?.[1]
  expect(found, `${selector} has a rule`).toBeDefined()
  return found!
}
const button = /<button\b[\s\S]*?<\/button>/.exec(template)?.[0] ?? ''

describe('what the bar is', () => {
  it('is the main navigation', () => {
    expect(template.trim()).toMatch(/^<nav\s+ref="nav" class="ptb" aria-label="Main"/)
  })

  it('has four buttons, in the order Chats, Servers, Voice, You', () => {
    const list = /const TABS[^=]*=\s*\[([\s\S]*?)\n\]/.exec(script)?.[1] ?? ''
    expect([...list.matchAll(/id: '(\w+)', label: '(\w+)'/g)].map(m => [m[1], m[2]])).toEqual(
      [['chats', 'Chats'], ['servers', 'Servers'], ['voice', 'Voice'], ['you', 'You']])
    expect(template.match(/<button\b/g)).toHaveLength(1)
    expect(button).toMatch(/v-for="t in TABS" :key="t\.id"/)
    expect(button).toMatch(/type="button"/)
    expect(list).toMatch(/MessageCircle[\s\S]*Hash[\s\S]*Volume2[\s\S]*User\b/)
  })

  it('marks the one showing and asks the parent to change it', () => {
    expect(button).toMatch(/:aria-current="t\.id === props\.tab \? 'page' : undefined"/)
    expect(button).toMatch(/@click="emit\('select', t\.id\)"/)
    expect(script).toMatch(/defineProps<\{ tab: MobileTab; badges: TabBadges \}>/)
    expect(script).toMatch(/defineEmits<\{ select: \[MobileTab\] \}>/)
  })

  it('names each button with its count, and hides the badge from a screen reader', () => {
    expect(button).toMatch(/:aria-label="tabName\(t\.id, count\(t\.id\)\)"/)
    expect(button).toMatch(/<span class="ptb-badge"[^>]*aria-hidden="true"/)
    expect(button).toMatch(/<UnreadBadge :count="count\(t\.id\)" :cap="99" ring="var\(--bg-floor\)"/)
    expect(script).toMatch(/count = \(id: MobileTab\): number => \(id === 'you' \? 0 : props\.badges\[id\]\)/)
  })

  it('presses at .94', () => {
    expect(button).toMatch(/v-press="0\.94"/)
  })
})

describe('the pill', () => {
  it('is the shared highlight on the tabs spring, following the tab and not the pointer', () => {
    expect(script).toMatch(/useSharedHighlight\(nav, '\.ptb-slot', \{ hover: false, spring: PALETTE\.tabs \}\)/)
  })

  it('is in its place at once when the bar draws and when the width changes', () => {
    expect(script).toMatch(/pill\.jump\(/)
    // ...and glides when the tab changes, measured after the new one is marked.
    expect(script).toMatch(/watch\(\(\) => props\.tab, [\s\S]*?pill\.to\(at\)[\s\S]*?flush: 'post'/)
    expect(script).toMatch(/new ResizeObserver/)
    expect(script).toMatch(/onBeforeUnmount\([\s\S]*?disconnect\(\)/)
  })

  it('goes behind a slot that the press does not scale', () => {
    // The press is on the button's content, so a measure taken mid-press is true.
    expect(button).toMatch(/<span class="ptb-slot"[^>]*\/?>[\s\S]*<span v-press="0\.94" class="ptb-press"/)
    expect(rule('.ptb-slot')).toMatch(/width: 56px; height: 28px/)
    expect(rule('.ptb')).toMatch(/--hl-bg: var\(--active-bg\)/)
  })
})

describe('the look', () => {
  it('is 60px and the safe area under it, four equal columns, a line on top', () => {
    const css = rule('.ptb')
    expect(css).toMatch(/grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/)
    expect(css).toMatch(/min-height: calc\(60px \+ env\(safe-area-inset-bottom, 0px\)\)/)
    expect(css).not.toMatch(/(^|[;\s])height:/)
    expect(css).toMatch(/padding-bottom: env\(safe-area-inset-bottom, 0px\)/)
    expect(css).toMatch(/background: var\(--bg-floor\)/)
    expect(css).toMatch(/border-top: 1px solid var\(--divider\)/)
  })

  it('grows with its labels, which the press holds in the flow', () => {
    expect(rule('.ptb-press')).toMatch(/position: relative/)
    expect(rule('.ptb-press')).toMatch(/min-height: 59px/)
  })

  it('says how tall it really is, for what stands on it', () => {
    expect(script).toMatch(/setProperty\('--tabbar-h', `\$\{[^}]*offsetHeight[^}]*\}px`\)|setProperty\('--tabbar-h', `\$\{tall\}px`\)/)
    expect(script).toMatch(/onBeforeUnmount\([\s\S]*?removeProperty\('--tabbar-h'\)/)
  })

  it('notices a change of its padding too, as the safe area is one', () => {
    expect(script).toContain("sizes.observe(nav.value!, { box: 'border-box' })")
  })

  it('keeps each label on one line, clipped', () => {
    const css = rule('.ptb-label')
    // Not squeezed by the column at a large text size.
    expect(css).toMatch(/flex: none/)
    expect(css).toMatch(/white-space: nowrap/)
    expect(css).toMatch(/overflow: hidden/)
    expect(css).toMatch(/font-size: min\(12px, 3\.4vw\)/)
    expect(css).toMatch(/font-weight: 500/)
  })

  it('makes the tab showing strong', () => {
    expect(rule('.ptb-tab[aria-current="page"]')).toMatch(/color: var\(--text-strong\)/)
    expect(rule('.ptb-tab[aria-current="page"] .ptb-label')).toMatch(/font-weight: 600/)
  })

  it('pins the badge at its left edge, so a long count grows away from the icon', () => {
    const css = rule('.ptb-badge')
    expect(css).toMatch(/top: -4px; left: 35px/)
    expect(css).not.toMatch(/right:/)
  })

  it('draws voice green with white digits, from the app\'s own pair', () => {
    const css = rule('.ptb-badge.voice')
    expect(css).toMatch(/--badge-bg: var\(--green-deep\)/)
    expect(css).toMatch(/--badge-ink: var\(--text-on-green-deep\)/)
  })

  it('uses nothing the Android web view does not know', () => {
    expect(style).not.toMatch(/(^|[;{\s])(inset|translate|scale):|:has\(|dvh|light-dark\(/)
  })
})
