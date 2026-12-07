/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Settings is a card again (owner, 2026-12-07): a centred card over the dimmed
// app on desktop and tablet, the full screen kept on phones, Server Settings
// left as it is. Source reads, like the motion waves.
const src = () => readFileSync(resolve(__dirname, '../SettingsModal.vue'), 'utf8')
const css = () => src().split(/<style[^>]*>/).slice(1).join('\n')
// The body of the first rule whose selector is exactly `sel`.
const rule = (sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css().match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`))
  return m ? m[1] : ''
}

describe('Settings is a card again (owner, 2026-12-07)', () => {
  it('desktop Settings is a centred card', () => {
    const m = rule('.sm-modal')
    expect(m).toMatch(/width: min\(1240px, 92vw\); height: min\(860px, 92vh\);/)
    expect(m).toMatch(/border-radius: var\(--edge-xl\)/)
    expect(m).toMatch(/box-shadow: var\(--shadow-lg\)/)
    expect(m).toMatch(/background: var\(--bg-raised\)/)
  })

  it('the app behind dims and softens like every dialog', () => {
    const o = rule('.sm-overlay')
    expect(o).toMatch(/background: var\(--scrim\)/)
    expect(o).toMatch(/-webkit-backdrop-filter: blur\(var\(--blur-pop\)\)/)
    expect(o).toMatch(/(^|[^-])backdrop-filter: blur\(var\(--blur-pop\)\)/)
    expect(o).toMatch(/align-items: center/)
    expect(o).toMatch(/justify-content: center/)
    expect(o).not.toMatch(/background: var\(--bg-raised\)/)
  })

  it('phones keep the full screen', () => {
    const o = rule('.sm-overlay:has(.sm-modal.mobile)')
    expect(o).toMatch(/background: var\(--bg-raised\)/)
    expect(o).toMatch(/-webkit-backdrop-filter: none/)
    expect(o).toMatch(/(^|[^-])backdrop-filter: none/)
    expect(rule('.sm-modal.mobile')).toMatch(/width: 100%; height: 100%; border-radius: 0; box-shadow: none/)
  })

  it('pressing on the dim closes, a drag out of the card does not', () => {
    const overlay = src().match(/<div v-if="shown" class="sm-overlay"[^>]*>/)?.[0] ?? ''
    expect(overlay).toMatch(/@mousedown\.self="requestClose"/)
    expect(overlay).not.toMatch(/@click\.self/)
  })

  it('Profile and Appearance stack when the card is too narrow for two columns', () => {
    const block = css().match(/@media \(max-width: 1260px\) \{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(block).toMatch(/\.pf-stage, \.ap-stage \{ flex-direction: column-reverse/)
    expect(css()).not.toMatch(/@media \(max-width: 1180px\)/)
  })

  it('spacing fits a card', () => {
    expect(rule('.sm-close')).toMatch(/top: 32px; right: 24px;/)
    expect(rule('.sm-content')).toMatch(/padding: 36px 84px 48px 40px;/)
    expect(rule('.sm-nav')).toMatch(/padding: 36px 12px 24px 16px;/)
  })
})
