/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 2 of the approved motion (messages). The node environment cannot mount
// the chat, so these read the source and pin the owner's card decisions
// (review passes 1–3, 2026-12; see DESIGN.md "Motion").
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const item = () => read('components/chat/MessageItem.vue')
const list = () => read('components/chat/MessageList.vue')
/** The body of the first `@media (hover: hover) and (pointer: fine)` block containing `needle`. */
const hoverBlocks = (css: string) => css.split('@media (hover: hover) and (pointer: fine){').slice(1).map(b => b.slice(0, b.indexOf('\n}')))

describe('M-02 shared hover with a riding action bar', () => {
  it('drops the per-row hover tint, keeping the mention row its own', () => {
    const blocks = hoverBlocks(item())
    expect(blocks.some(b => /\.msg:hover\{background/.test(b))).toBe(false)
    expect(blocks.some(b => /\.msg\.mentioned:hover\{background/.test(b))).toBe(true)
  })

  it('moves one surface over the list, with one action bar riding it', () => {
    const l = list()
    expect(l).toMatch(/import \{[^}]*\buseSharedHighlight\b[^}]*\} from '@\/motion'/)
    expect(l).toMatch(/useSharedHighlight\(el, '\.msg', \{ onFrame: placeBar \}\)/)
    expect(l).toMatch(/--hl-bg:\s*var\(--hover\)/)
    expect(l).toMatch(/--hl-radius:\s*0/)
    expect((l.match(/class="ml-bar"/g) || []).length).toBe(1)
  })

  it('re-measures while the surface is up whenever anything in the list changes, not only its length', () => {
    // A reaction added to a row ABOVE the hovered one moves it without resizing
    // it or changing the message count.
    const l = list()
    expect(l).toMatch(/new MutationObserver\(/)
    expect(l).toMatch(/childList: true, subtree: true, characterData: true/)
    expect(l).toMatch(/addEventListener\('load', onMediaLoad, true\)/)
  })

  it('keeps the per-row bar for the keyboard only, so a clicked row never shows two', () => {
    const i = item()
    expect(i).not.toMatch(/\.msg-actions\.shown/)
    expect(i).not.toMatch(/hoveredId/)
    expect(i).toMatch(/\.msg:focus-visible \.msg-actions,\s*\n?\s*\.msg:has\(:focus-visible\) \.msg-actions\{opacity:1/)
  })
})

describe('M-03 reactions', () => {
  it('rolls the count, presses at once, and moves the border with the fill', () => {
    const i = item()
    expect(i).toMatch(/import RollingNumber from '@\/components\/ui\/RollingNumber\.vue'/)
    expect(i).toMatch(/<RollingNumber :value="r\.count"/)
    expect(i).toMatch(/class="rp"[^>]*v-press="0\.96"|v-press="0\.96"[^>]*class="rp"/)
    expect(i).not.toMatch(/\.rp:active\{transform/)
    const rp = /\n\.rp\{([^}]*)\}/.exec(i)?.[1] ?? ''
    expect(rp).toMatch(/border-color var\(--dur-1\)/)
    expect(rp).not.toMatch(/transform var/)
  })

  it('pops a new pill in on the lift spring and hops your own emoji on the house spring', () => {
    const i = item()
    expect(i).toMatch(/scale\(\.6\)[\s\S]{0,120}PALETTE\.lift/)
    expect(i).toMatch(/scale\(1\.3\) translateY\(-2px\)', offset: \.35/)
    expect(i).toMatch(/PALETTE\.house/)
  })
})

describe('M-01 incoming messages type out', () => {
  it('types a message from someone else as it arrives, through one directive', () => {
    const i = item()
    expect(i).toMatch(/import \{ vTypeOut \} from '@\/directives\/vTypeOut'/)
    expect(i).toMatch(/class="msg-text"[^>]*v-type-out="typeIn"/)
    const l = list()
    expect(l).toMatch(/import \{[^}]*\bshouldType\b[^}]*\} from '@\/motion'/)
    expect(l).toMatch(/:typeIn="shouldType\(row\.msg, \{ settledIds, myId, channelVisible: pageVisible \}\)"/)
  })

  it('draws a 1px cursor that blinks once the line is done, and keeps the text for screen readers', () => {
    const css = read('style.css')
    expect(css).toMatch(/\.type-cursor\{[^}]*width:1px[^}]*background:currentColor/)
    expect(css).toMatch(/\.type-cursor\.done\{animation: type-blink var\(--dur-blink\)/)
    expect(css).toMatch(/\.sr-only\{/)
    const d = read('directives/vTypeOut.ts')
    expect(d).toMatch(/aria-hidden/)
    expect(d).toMatch(/sr-only/)
  })

  it('lets the new row rise 10px, as approved', () => {
    expect(list()).toMatch(/\.msg-pop-enter-from\s*\{ opacity: 0; transform: translateY\(10px\); \}/)
  })
})
