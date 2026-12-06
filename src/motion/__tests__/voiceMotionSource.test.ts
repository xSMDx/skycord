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
