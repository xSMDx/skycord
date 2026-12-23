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

describe('M-04 to M-07 (pass-1 approvals)', () => {
  it('M-04: the jump pill rises 20px on the float-rise spring and drops 8px away', () => {
    const l = list()
    expect(l).toMatch(/\.jump-enter-active\{transition: opacity var\(--dur-2\) var\(--ease-out\), transform var\(--spring-float-rise-dur\) var\(--spring-float-rise\)\}/)
    expect(l).toMatch(/\.ml-jump\.jump-enter-from\{[^}]*translateY\(20px\)/)
    expect(l).toMatch(/\.ml-jump\.jump-leave-to\{[^}]*translateY\(8px\)/)
    // The away bar is anchored left and right; it never takes the pill's -50%.
    expect(l).not.toMatch(/\.ml-away\.jump-[a-z-]+\{[^}]*translateX\(-50%\)/)
  })

  it('M-05: the jump-to-message flash lingers on the token, holding tint and edge first', () => {
    const c = read('views/ChatApp.vue')
    expect(c).toMatch(/:global\(\.msg-flash\) \{\n  animation: msg-flash-anim var\(--dur-linger\) var\(--ease-out\);/)
    expect(c).toMatch(/0%, 30% \{ background: rgba\(var\(--accent-rgb\),\.18\); box-shadow: inset 2px 0 0 var\(--accent\); \}/)
    expect(read('styles/__tests__/durationTokens.test.ts')).not.toMatch(/msg-flash/)
  })

  it('M-06: the reply strip slides up out of the input, clipped, without a fade', () => {
    const m = read('components/chat/MessageInput.vue')
    expect(m).toMatch(/<div class="reply-clip">\s*<Transition name="reply-strip">/)
    expect(m).toMatch(/\.reply-clip \{ overflow: hidden; \}/)
    expect(m).toMatch(/\.reply-strip-enter-active \{ transition: transform var\(--dur-3\) var\(--ease-out\); \}/)
    expect(m).toMatch(/\.reply-strip-leave-active \{ transition: transform var\(--dur-exit\) var\(--ease-in\); \}/)
    expect(m).toMatch(/\.reply-strip-enter-from, \.reply-strip-leave-to \{ transform: translateY\(100%\); \}/)
  })

  it('M-07: the typing dots wave up 3px rather than pulse in size', () => {
    const t = read('components/chat/TypingIndicator.vue')
    expect(t).toMatch(/animation: dot-wave 1\.4s var\(--ease-inout\) infinite/)
    expect(t).toMatch(/30%\s*\{ opacity: \.95; transform: translateY\(-3px\); \}/)
    expect(t).not.toMatch(/scale\(1\.25\)/)
  })
})

describe('M-08 deleting a message', () => {
  it('squeezes the row out and closes the gap on a spring, keeping history loads still', () => {
    const l = list()
    // Rows are keyed <template v-for> fragments, which Vue removes without
    // running a TransitionGroup leave (seen in the browser), so the row leaves
    // as a snapshot taken before the update.
    expect(l).not.toMatch(/@leave="onRowLeave"/)
    expect(l).toMatch(/watch\(\(\) => props\.messages\.map\(m => m\.id\)/)
    expect(l).toMatch(/cloneNode\(true\)/)
    expect(l).toMatch(/msg-ghost/)
    expect(l).toMatch(/transform: 'scale\(\.92\)', opacity: 0, filter: 'blur\(4px\)'/)
    expect(l).toMatch(/duration: 160, easing: 'cubic-bezier\(\.4, 0, 1, 1\)'/)
    expect(l).toMatch(/flipDeltas\(/)
    expect(l).toMatch(/closeUpSpring\(/)
    expect(l).toMatch(/'msg-no-anim'/)
  })
})

describe('M-10 image grows from its thumbnail', () => {
  it('grows the viewer out of the thumbnail and shrinks back into it, hiding the thumbnail meanwhile', () => {
    const v = read('components/chat/MediaViewer.vue')
    expect(v).toMatch(/originOf\?: \(i: number\) => HTMLElement \| null/)
    expect(v).toMatch(/import \{[^}]*\bgrowFrom\b[^}]*\} from '@\/motion'/)
    expect(v).toMatch(/growFrom\(m, t, \{ spring: PALETTE\.viewer, fromRadius: '8px', toRadius: '6px' \}\)/)
    expect(v).toMatch(/growFrom\(m, t, \{ reverse: true, spring: PALETTE\.grow, fromRadius: '8px', toRadius: '6px' \}\)/)
    expect(v).toMatch(/visibility = on \? 'hidden' : ''/)
    expect(read('components/chat/AttachmentList.vue')).toMatch(/<MediaViewer[^>]*:origin-of="thumbAt"/)
  })
})

describe('M-01 review fix: typing reveals, it does not refill', () => {
  // Found in the final review: emptying and refilling the text made the row
  // grow while it typed (lines ran below the fold) and showed emoji images and
  // mention/code pills before the words in front of them.
  it('lays the whole message out first and reveals it unit by unit', () => {
    const d = read('directives/vTypeOut.ts')
    expect(d).not.toMatch(/\.data = ''/)
    expect(d).toMatch(/style\.visibility = 'hidden'/)
    expect(d).toMatch(/units\.push\(/)
    expect(d).toMatch(/cursor\.style\.position = 'absolute'/)
  })
})

describe('M-08 review fix: no fake deletion on a conversation switch', () => {
  // Found in the final review: DM → DM keeps channelName, so 1–3 messages of
  // the old conversation were "squeezed out" over the loading skeleton.
  it('never animates a removal while a conversation loads or when the conversation changes', () => {
    const l = list()
    expect(l).toMatch(/if \(!list \|\| switching \|\| !prev \|\| props\.loadingMsgs\) return/)
    expect(l).toMatch(/const convKey = computed\(/)
    expect(l).toMatch(/watch\(convKey, /)
  })
})
