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
