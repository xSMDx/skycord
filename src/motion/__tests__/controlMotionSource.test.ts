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
  it('swells the thumb, follows on the slider spring, and raises a value bubble', () => {
    const s = read('components/ui/SpringSlider.vue')
    expect(s).toMatch(/createSpring\(PALETTE\.slider/)
    expect(s).toMatch(/createSpring\(PALETTE\.thumb/)
    expect(s).toMatch(/grab\.value \? 1\.3 : hover\.value \? 1\.12 : 1/)
    expect(s).toMatch(/translate\(-50%, 8px\)/)
    expect(s).toMatch(/<RollingNumber/)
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
