/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 6 of the approved motion (voice). Source reads, like the other waves.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

describe('V-01 mute and deafen', () => {
  it('draws a slash through one icon instead of swapping icons', () => {
    const c = read('views/ChatApp.vue')
    expect(c).not.toMatch(/<MicOff v-if=/)
    expect(c).not.toMatch(/<Mic v-else/)
    expect((c.match(/<SlashIcon :icon="Mic" :off="micOff"/g) || []).length).toBe(2)
    expect((c.match(/<SlashIcon :icon="Headphones" :off="deafOff"/g) || []).length).toBe(2)
    const cb = read('components/voice/CallBar.vue')
    expect(cb).toMatch(/<SlashIcon :icon="Mic" :off="voice\.localMuted"/)
    expect(cb).toMatch(/<SlashIcon :icon="Video" :off="!media\.localCamOn"/)
    const s = read('components/ui/SlashIcon.vue')
    expect(s).toMatch(/stroke-dasharray: 26/)
    expect(s).toMatch(/stroke-dashoffset var\(--dur-2\) var\(--ease-out\)/)
    expect(s).toMatch(/stroke-dashoffset var\(--dur-exit\) var\(--ease-in\)/)
  })
  it('releases the user-panel mute and deafen on the expressive spring', () => {
    const c = read('views/ChatApp.vue')
    expect((c.match(/v-press="\{ depth: 0\.94, spring: PALETTE\.expressive \}" class="up-btn btn-(mic|headphones)"/g) || []).length).toBe(4)
  })
})

describe('V-02 speaking ring', () => {
  // The one named exception to "exits are shorter than entrances": the ring
  // comes on fast and lets go slowly, so a sentence with pauses reads as one ring.
  const ON = /box-shadow var\(--dur-1\) var\(--ease-out\)/
  const OFF = /box-shadow var\(--dur-3\) var\(--ease-out\) var\(--dur-2\)/
  it('comes on fast and lets go slowly, in the call stage, the header faces and the avatar ring', () => {
    const stage = read('components/voice/CallStage.vue')
    expect(/\n\.s-av \{[^}]*\}/.exec(stage)?.[0]).toMatch(OFF)
    expect(/\n\.s-av\.speaking \{[^}]*\}/.exec(stage)?.[0]).toMatch(ON)
    const c = read('views/ChatApp.vue')
    expect(/\n\.sb-hvoice-av\{[^}]*\}/.exec(c)?.[0]).toMatch(OFF)
    expect(/\n\.sb-hvoice-av\.speaking\{[^}]*\}/.exec(c)?.[0]).toMatch(ON)
    const av = read('components/ui/Avatar.vue')
    expect(av).toMatch(/transition: props\.ring \? 'box-shadow var\(--dur-1\) var\(--ease-out\)' : 'box-shadow var\(--dur-3\) var\(--ease-out\) var\(--dur-2\)'/)
    expect(read('../DESIGN.md')).toMatch(/speaking ring/)
  })
})

describe('V-03 voice connected panel', () => {
  it('raises its signal bars on the expressive spring, with no literal overshoot curve left', () => {
    const v = read('components/voice/VoiceConnectedPanel.vue')
    expect(v).not.toMatch(/cubic-bezier\(\.34,\s*1\.56,\s*\.64,\s*1\)/)
    expect(v).toMatch(/animation: vcp-bar var\(--spring-expressive-dur\) var\(--spring-expressive\) backwards/)
  })
})

describe('V-05 call tiles', () => {
  it('springs tiles in and out, and slides the others on the grow spring only when people come or go', () => {
    const s = read('components/voice/CallStage.vue')
    expect((s.match(/<TransitionGroup\b/g) || []).length).toBe(2)
    expect(s).toMatch(/PALETTE\.callTile/)
    expect(s).toMatch(/transform: 'scale\(\.8\)', opacity: 0/)
    expect(s).toMatch(/transform: 'scale\(\.9\)', opacity: 0/)
    expect(s).toMatch(/\.tile-move \{ transition: transform var\(--spring-grow-dur\) var\(--spring-grow\); \}/)
    expect(s).toMatch(/:move-class="tilesMoving \? 'tile-move' : 'tile-still'"/)
  })
})
