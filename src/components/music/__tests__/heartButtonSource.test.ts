import { describe, it, expect } from 'vitest'
import heart from '../HeartButton.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(heart)?.[1] ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(heart)?.[1] ?? ''
const style = [...heart.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')

describe('HeartButton', () => {
  it('takes liked, label and optional disabled, and emits toggle', () => {
    expect(script).toMatch(/liked: boolean/)
    expect(script).toMatch(/label: string/)
    expect(script).toMatch(/disabled\?: boolean/)
    expect(script).toMatch(/toggle: \[\]/)
  })
  it('is a pressed button named by its label', () => {
    expect(template).toMatch(/<button/)
    expect(template).toMatch(/type="button"/)
    expect(template).toMatch(/:aria-pressed="liked"/)
    expect(template).toMatch(/:aria-label="label"/)
    expect(template).toMatch(/:disabled="disabled"/)
  })
  it('draws a 16px Lucide heart at stroke 2.25, filled when liked', () => {
    expect(script).toMatch(/import \{ Heart \} from 'lucide-vue-next'/)
    expect(template).toMatch(/<Heart[^>]*:size="16"/)
    expect(template).toMatch(/:stroke-width="2\.25"/)
    expect(style).toMatch(/\.hb\.liked[^{]*\{[^}]*fill:\s*currentColor/)
  })
  it('presses on pointer down (icon-button depth) and bursts only when turning on', () => {
    expect(script).toMatch(/import \{ burst \} from '@\/directives\/vBurst'/)
    expect(template).toMatch(/v-press="0\.94"/)
  })
  it('switches the fill at once: no transition on fill', () => {
    expect(style).not.toMatch(/transition[^;]*fill/)
  })
  it('uses no literal durations', () => {
    expect(style).not.toMatch(/\d(ms|s)\b/)
  })
  it('bursts when liked actually turns true, and only at full motion', () => {
    expect(script).toMatch(/watch\(\(\) => props\.liked, \(now, was\) =>/)
    expect(script).toMatch(/travelAllowed\(motionMode\(\)\)/)
    expect(script).not.toMatch(/const turningOn/)
  })
  it('is 44px to a finger', () => {
    expect(style).toMatch(/@media \(pointer: coarse\)[\s\S]*?44px/)
  })
  it('bursts only after its own press: a change of the prop alone does not', () => {
    expect(script).toMatch(/pressed = !props\.liked/)
    expect(script).toMatch(/now && !was && pressed/)
  })
})

describe('HeartButton as a labelled button', () => {
  it('draws whatever its host says beside the heart', () => {
    expect(template).toMatch(/<Heart[^>]*\/><slot \/><\/button>/)
  })
  it('bursts from the heart, not from the middle of a wide button', () => {
    expect(script).toMatch(/burst\(el\.value\.querySelector\('svg'\) \?\? el\.value\)/)
  })
})
