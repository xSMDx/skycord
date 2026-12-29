import { describe, it, expect } from 'vitest'
import banner from '../ConnectionBanner.vue?raw'

const clean = banner.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
const style = clean.slice(clean.indexOf('<style scoped>'))

describe('the strip as a row', () => {
  it('takes no room at the top while it is in a row', () => {
    expect(clean).toMatch(/if \(!v \|\| connInRows\.value\) \{ setOffset\(0\); return \}/)
  })

  it('is one or the other: the fixed strip, or the rows', () => {
    expect(clean).toContain('v-if="row ? connInRows : !connInRows"')
  })

  it('is read out once, by the app’s own and not by each row', () => {
    expect(clean).toContain(':role="row ? undefined : \'status\'"')
    expect(clean).toContain('<span v-if="!row && connInRows" class="sr-only" role="status">')
  })

  it('is in the flow, clipped to its row, with no inset of its own', () => {
    expect(style).toMatch(/\.cb-slot\.row\s*\{[^}]*overflow: hidden/)
    expect(style).toMatch(/\.row \.cb\s*\{[^}]*position: static;[^}]*padding: 6px 12px/)
  })

  it('gives Try again 44px in a row', () => {
    expect(style).toMatch(/\.row \.cb\.bad\s*\{[^}]*min-height: 44px/)
    expect(style).toMatch(/\.row \.cb-retry::after\s*\{[^}]*top: -9px;[^}]*bottom: -9px/)
  })
})
