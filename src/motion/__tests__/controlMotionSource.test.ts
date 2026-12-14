/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 5 of the approved motion (controls). Source reads, like the other waves.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

describe('K-01 press styles', () => {
  it('icon buttons press through v-press, not an eased :active scale', () => {
    const c = read('views/ChatApp.vue')
    expect(c).not.toMatch(/\.(up-btn|icon-btn):active(:not\(:disabled\))?\s*\{\s*transform/)
    expect(c).not.toMatch(/\.up-btn:active:not\(:disabled\) \{ transform/)
    // A bare depth, or a depth with its own release spring (V-01's mute/deafen).
    expect((c.match(/<button v-press="(0\.94|\{ depth: 0\.94[^"]*\})"[^>]*?class="(up-btn|icon-btn)\b/g) || []).length).toBeGreaterThanOrEqual(15)
    const cb = read('components/voice/CallBar.vue')
    expect(cb).not.toMatch(/\.cb-b:active:not\(:disabled\),/)
    expect((cb.match(/v-press="0\.94"/g) || []).length).toBeGreaterThanOrEqual(8)
    const pm = read('components/settings/PermissionsTab.vue')
    expect(pm).not.toMatch(/\.pm-tri-btn:active/)
    expect((pm.match(/v-press="0\.94"/g) || []).length).toBe(3)
  })

  it('one main action per screen gets the liquid button', () => {
    expect(read('views/AuthPage.vue')).toMatch(/<LiquidButton[^>]*class="submit"/)
    expect(read('components/modals/CreateServerModal.vue')).toMatch(/<LiquidButton[^>]*class="csm-create"/)
    const lb = read('components/ui/LiquidButton.vue')
    expect(lb).toMatch(/v-press="0\.97"/)
    expect(lb).toMatch(/LINE_MS = 300/)
    expect(lb).toMatch(/RISE_MS = 300/)
    expect(lb).toMatch(/playbackRate = -1/)
  })

  it('adding a reaction bursts six particles', () => {
    const b = read('directives/vBurst.ts')
    expect(b).toMatch(/COUNT = 6/)
    expect(b).toMatch(/DISTANCE = 30/)
    expect(b).toMatch(/DURATION = 800/)
    expect(b).toMatch(/STAGGER = 50/)
    expect(b).toMatch(/SIZE = 4/)
    expect(b).toMatch(/motionMode\(\)\.snap/)
    expect(read('components/chat/MessageItem.vue')).toMatch(/burst\(/)
  })
})

describe('K-02 switches', () => {
  const files = (dir: string): string[] => {
    const { readdirSync, statSync } = require('fs') as typeof import('fs')
    const { join } = require('path') as typeof import('path')
    return readdirSync(dir).flatMap((n: string) => {
      if (n === '__tests__' || n === 'node_modules') return []
      const p = join(dir, n)
      return statSync(p).isDirectory() ? files(p) : n.endsWith('.vue') ? [p] : []
    })
  }
  it('every switch is the one ToggleSwitch', () => {
    const owners = files(resolve(__dirname, '../..')).filter(f => readFileSync(f, 'utf8').includes('role="switch"'))
    expect(owners.map(f => f.split(/[\\/]/).pop())).toEqual(['ToggleSwitch.vue'])
    expect(read('components/modals/SettingsModal.vue')).not.toMatch(/\.ap-toggle/)
    expect(read('styles/settingsShared.css')).not.toMatch(/\.st-toggle/)
  })
  it('stretches the knob while held and glides on the switch spring', () => {
    const t = read('components/ui/ToggleSwitch.vue')
    expect(t).toMatch(/STRETCH = 21\.4 \/ 18/)
    expect(t).toMatch(/PALETTE\.switch/)
  })
})

describe('K-03 sliders', () => {
  it('every slider is the one SpringSlider, with the thumb spring in the palette', () => {
    const { readdirSync, statSync } = require('fs') as typeof import('fs')
    const { join } = require('path') as typeof import('path')
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n: string) => {
      if (n === '__tests__') return []
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : n.endsWith('.vue') ? [p] : []
    })
    const owners = walk(resolve(__dirname, '../..')).filter(f => readFileSync(f, 'utf8').includes('type="range"'))
    expect(owners.map(f => f.split(/[\\/]/).pop())).toEqual(['SpringSlider.vue'])
    expect(JSON.parse(read('motion/palette.json')).thumb).toEqual({ stiffness: 500, damping: 26 })
    expect(read('styles/tokens.css')).toMatch(/--spring-thumb:/)
  })
  // 2026-12-13, owner's pick on the slider preview ("Yes, defaults"): the
  // thumb rests as a circle and opens into a pill holding the value while it
  // is held or keyboard-focused; the track stops a gap short of it.
  it('rests as a circle and opens into a pill holding the value', () => {
    const s = read('components/ui/SpringSlider.vue')
    expect(s).toMatch(/createSpring\(PALETTE\.slider/)
    expect(s).toMatch(/createSpring\(PALETTE\.thumb/)
    expect(s).toMatch(/const open = computed\(\(\) => !props\.disabled && \(grab\.value \|\| kb\.value\)\)/)
    expect(s).not.toMatch(/\b1\.3\b/)
    expect(s).toMatch(/hover: 1\.12/)
    expect(s).toMatch(/<RollingText/)
    expect(s).toMatch(/var\(--blur-pop\)/)
    const tokens = read('styles/tokens.css')
    expect(tokens).toMatch(/--slider-circle: 16px/)
    expect(tokens).toMatch(/--slider-pill: 22px/)
    expect(tokens).toMatch(/--slider-gap: 3px/)
    expect(tokens).toMatch(/--slider-track: 4px/)
  })
  it('keeps the number above the finger for touch and pen only, as today', () => {
    const s = read('components/ui/SpringSlider.vue')
    expect(s).toMatch(/lift\.value = e\.pointerType !== 'mouse'/)
    expect(s).toMatch(/translate\(-50%, 8px\)/)
    expect(read('styles/tokens.css')).toMatch(/@media \(pointer: coarse\)[^}]*--slider-circle: 22px[^}]*--slider-pill: 28px/)
  })
  it('handles the pointer itself and still talks through the native input', () => {
    const s = read('components/ui/SpringSlider.vue')
    // Keys and screen readers stay on the input; the value says its unit.
    expect(s).toMatch(/:aria-valuetext="spoken"/)
    // A plain press must not send a change (the shared song would restart).
    expect(s).toMatch(/input\.value\.value !== String\(startValue\)\) input\.value\.dispatchEvent\(new Event\('change'/)
    // The sheet under a phone slider must not follow the finger.
    expect(s).toMatch(/e\.stopPropagation\(\)/)
    // Playback must not move the thumb out from under the finger.
    expect(s).toMatch(/watch\(current, v => \{ if \(!grab\.value\) live\.value = v \}\)/)
    // A menu that scales in must not leave the thumb mis-measured.
    expect(s).toMatch(/contentRect\.width/)
    // A vertical swipe that starts on a slider still scrolls the page, like a
    // native range; only a horizontal drag belongs to the thumb.
    expect(s).toMatch(/\.ss \{[^}]*touch-action: pan-y/)
    expect(s).not.toMatch(/touch-action: none/)
  })
  it('puts each step label where its stop rests, so the pill sits on its label', () => {
    const m = read('components/modals/SettingsModal.vue')
    // One label per stop, placed on the circle's travel rather than spread by
    // their own widths (space-between drifts up to 6px off the pill).
    expect((m.match(/class="ap-ticks[^"]*" :style="\{ '--n':/g) || []).length).toBe(2)
    expect((m.match(/<span v-for="\(\w+, i\) in (GAP|ZOOM)_STEPS" :key="\w+" :style="\{ '--i': i \}"/g) || []).length).toBe(2)
    expect(m).toMatch(/\.ap-ticks span \{[^}]*left: calc\(var\(--slider-circle\) \/ 2 \+ var\(--i\) \* \(100% - var\(--slider-circle\)\) \/ var\(--n\)\)/)
  })
  it('gives every slider a value with its unit', () => {
    const { readdirSync, statSync } = require('fs') as typeof import('fs')
    const { join } = require('path') as typeof import('path')
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n: string) => {
      if (n === '__tests__') return []
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : n.endsWith('.vue') ? [p] : []
    })
    const missing: string[] = []
    for (const file of walk(resolve(__dirname, '../..'))) {
      const text = readFileSync(file, 'utf8')
      const opens = (text.match(/<SpringSlider\b/g) || []).length
      const tags = text.match(/<SpringSlider\b[\s\S]*?\/>/g) || []
      expect(tags.length, file).toBe(opens)
      for (const tag of tags) {
        // A fractional step (the music volumes, 0–1) reads as a percentage by default.
        const fractional = /\bstep="0?\.\d+"/.test(tag)
        if (!/:format=/.test(tag) && !fractional) missing.push(`${file.split(/[\\/]/).slice(-2).join('/')}: ${tag.slice(0, 80)}`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe('K-04 tabs', () => {
  it('both tab lists are AnimatedTabs, without the per-tab underline', () => {
    const cd = read('components/chat/ConversationDetails.vue')
    expect(cd).toMatch(/<AnimatedTabs\b/)
    expect(cd).not.toMatch(/\.cd-tab\.on::after/)
    expect(read('components/profile/UserProfileModal.vue')).toMatch(/<AnimatedTabs\b/)
  })
  it('glides a pill on the tabs spring, swaps panels softly, and glides the height', () => {
    const t = read('components/ui/AnimatedTabs.vue')
    expect(t).toMatch(/spring: PALETTE\.tabs/)
    expect(t).toMatch(/\/\/ layout glide: tab panels \(owner-approved K-04\)/)
    expect(t).toMatch(/duration: 450, easing: 'cubic-bezier\(\.4, 0, \.1, 1\)'/)
    expect(t).toMatch(/pageOut\(/)
    expect(t).toMatch(/pageIn\(/)
    expect(t).toMatch(/role="tablist"/)
    expect(t).toMatch(/role="tabpanel"/)
    expect(t).toMatch(/'ArrowRight'/)
  })
})
