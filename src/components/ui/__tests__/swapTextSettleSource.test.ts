import { describe, it, expect } from 'vitest'
import swap from '../SwapText.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(swap)?.[1] ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(swap)?.[1] ?? ''
const style = [...swap.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

describe('SwapText settles back to plain inline text', () => {
  it('is inline-block only while a swap runs, plain inline at rest, so an ellipsis can cut it', () => {
    expect(template).toMatch(/:class="\{ swapping \}"/)
    expect(/\.swt\s*\{[^}]*\}/.exec(style)?.[0] ?? '').toMatch(/display:\s*inline;/)
    expect(style).toMatch(/\.swt\.swapping[^{]*\{[^}]*display:\s*inline-block/)
    expect(style).toMatch(/\.swt-vis\s*\{[^}]*display:\s*inline;/)
  })
  it('tells whoever wraps it when the swap has ended', () => {
    expect(script).toMatch(/new CustomEvent\('swt-settled', \{ bubbles: true \}\)/)
    expect(script).toMatch(/swapping\.value = false/)
  })
})
