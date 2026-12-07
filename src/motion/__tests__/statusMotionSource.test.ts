/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { PALETTE, zeta } from '../springs'

// S-01 (pass 3): changing your status. Source reads, like the other waves.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

describe('S-01 status dot', () => {
  const dot = () => read('components/ui/StatusDot.vue')

  it('keeps all three cut-outs, so the new shape can grow while the old one shrinks', () => {
    const d = dot()
    expect(d).not.toMatch(/v-if="shape === '(crescent|bar|ring)'"/)
    for (const s of ['crescent', 'bar', 'ring']) {
      expect(d).toMatch(new RegExp(`class="cut ${s}" :class="\\{ on: shape === '${s}' \\}"`))
    }
    expect(d).toMatch(/:mask="`url\(#\$\{maskId\}\)`"/)
  })

  it('scales a cut-out on the status-dot spring; the crescent grows from its corner', () => {
    const d = dot()
    expect(d).toMatch(/\.cut \{[^}]*transform: scale\(0\);[^}]*transition: transform var\(--spring-status-dot-dur\) var\(--spring-status-dot\)/)
    expect(d).toMatch(/\.cut\.on \{ transform: scale\(1\); \}/)
    expect(d).toMatch(/\.crescent \{ transform-origin: 0% 0%; \}/)
  })

  it('fades its colour over --dur-status', () => {
    expect(dot()).toMatch(/\.sd \{[^}]*transition: color var\(--dur-status\) var\(--ease-out\)/)
  })

  it("is the card's 300/25 spring slowed to the owner's ×1.45", () => {
    const s = PALETTE.statusDot
    expect(zeta(s)).toBeCloseTo(zeta({ stiffness: 300, damping: 25 }), 2)
    expect(Math.sqrt(300 / s.stiffness)).toBeCloseTo(1.45, 2)
  })

  it('has a colour time of 180ms × 1.45 that obeys the motion setting', () => {
    const t = read('styles/tokens.css')
    expect(t).toMatch(/--dur-status: 261ms;/)
    expect(t).toMatch(/--dur-status: 131ms;/)
    expect(t.match(/--dur-status: 1ms;/g)?.length).toBe(2)
  })
})

describe('S-01 status label', () => {
  const swap = () => read('components/ui/SwapText.vue')

  it('swaps your status on the profile popout row', () => {
    expect(read('components/profile/ProfilePopout.vue'))
      .toMatch(/togglePresence\(\$event\)"[\s\S]{0,200}<SwapText :text="currentPresence\.label" \/>/)
  })

  it('reads the text to screen readers and hides the moving copy', () => {
    const s = swap()
    expect(s).toMatch(/<span class="sr-only">\{\{ text \}\}<\/span>/)
    expect(s).toMatch(/ref="vis" class="swt-vis" aria-hidden="true"/)
  })

  it('moves only the changed letters: old up into a blur, new up out of one', () => {
    const s = swap()
    expect(s).toMatch(/swapSlots\(from, to\)/)
    expect(s).toMatch(/\{ transform: 'none', opacity: 1, filter: 'blur\(0px\)' \}, \{ transform: 'translateY\(-50%\)', opacity: 0, filter: `blur\(\$\{SWAP\.blur\}px\)` \}/)
    expect(s).toMatch(/\{ transform: 'translateY\(50%\)', opacity: 0, filter: `blur\(\$\{SWAP\.blur\}px\)` \}, \{ transform: 'none', opacity: 1, filter: 'blur\(0px\)' \}/)
  })

  it("glides each changed letter's width, and says why", () => {
    expect(swap()).toMatch(/layout glide: S-01[^\n]*\n\s*const g = glideWidth\(slot, wa, wb, at\)/)
  })

  it('changes the word at once under Motion Off or the OS preference', () => {
    expect(swap()).toMatch(/motionMode\(\)\.snap\) \{ settle\(to\); return \}/)
  })

  it('jumps an interrupted swap to its target before starting the next', () => {
    expect(swap()).toMatch(/const from = shown\s*\n\s*settle\(from\)/)
  })
})
