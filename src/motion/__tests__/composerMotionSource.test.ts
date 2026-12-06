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
