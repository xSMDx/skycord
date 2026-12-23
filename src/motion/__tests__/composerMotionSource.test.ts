/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 3 of the approved motion (composer). Source reads, like the other waves.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const input = () => read('components/chat/MessageInput.vue')

describe('C-02 send button', () => {
  it('dips to .85 at once and springs back, with no tilt on hover', () => {
    const m = input()
    expect(m).toMatch(/class="send-btn"[\s\S]{0,80}v-press="0\.85"/)
    expect(m).not.toMatch(/rotate\(8deg\)/)
    expect(m).not.toMatch(/\.send-btn(\.ready)?:active \{ transform/)
    const base = /\n\.send-btn \{([^}]*)\}/.exec(m)?.[1] ?? ''
    expect(base).not.toMatch(/transform/)
  })
})

// Pass 3: "use the old one with smoother animations" — today's tiles, no drag.
describe('C-03 attachment tiles', () => {
  const tray = () => read('components/chat/AttachmentTray.vue')

  it('keeps the plain tiles: no dragging, no coil', () => {
    expect(tray()).not.toMatch(/pointerdown|pointermove|coil/i)
  })

  it('brings a new tile into focus as it grows to size, on the tile spring', () => {
    const t = tray()
    expect(t).toMatch(/<TransitionGroup tag="ul" class="tray"[^>]*:css="false"[^>]*:appear="animate"[^>]*@enter="onEnter"[^>]*@leave="onLeave"/)
    expect(t).toMatch(/springAnimate\(el, \[\{ transform: 'scale\(\.9\)', opacity: 0, filter: 'blur\(4px\)' \}, \{ transform: 'none', opacity: 1, filter: 'blur\(0px\)' \}\], PALETTE\.tile\)/)
  })

  it('takes a removed tile out of the row at once and shrinks it into a blur in 160ms', () => {
    const t = tray()
    expect(t).toMatch(/tile\.style\.position = 'absolute'[\s\S]{0,400}tweenAnimate\(tile, \[\{ transform: 'none', opacity: 1, filter: 'blur\(0px\)' \}, \{ transform: 'scale\(\.9\)', opacity: 0, filter: 'blur\(4px\)' \}\], \{ duration: 160, easing: 'cubic-bezier\(\.4, 0, 1, 1\)'/)
    expect(t).toMatch(/\n\.tray \{[^}]*position: relative;/)
  })

  it('slides the neighbours over on the same spring, all starting together', () => {
    expect(tray()).toMatch(/springAnimate\(s, \[\{ transform: `translateX\(\$\{dx\}px\)` \}, \{ transform: 'none' \}\], PALETTE\.tile\)/)
  })

  it('stays still when you switch conversations', () => {
    const t = tray()
    expect(t).toMatch(/const onEnter = \(el: Element, done: \(\) => void\) => \{\s*\n\s*if \(!props\.animate\) return done\(\)/)
    expect(t).toMatch(/const onLeave = \(el: Element, done: \(\) => void\) => \{\s*\n\s*if \(!props\.animate\) return done\(\)/)
    const m = input()
    expect(m).toMatch(/watch\(\(\) => props\.convKey, \(\) => \{\s*convSwitching\.value = true; nextTick\(\(\) => \{ convSwitching\.value = false \}\) \}, \{ flush: 'pre' \}\)/)
    expect(m).toMatch(/<AttachmentTray v-if="trayItems\.length" :items="trayItems" :animate="!convSwitching"/)
  })

  it('uses the pass-3 card spring, 260/28', () => {
    expect(JSON.parse(read('motion/palette.json')).tile).toEqual({ stiffness: 260, damping: 28 })
  })
})
