import { describe, it, expect } from 'vitest'
import pp from '../PingPongText.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(pp)?.[1] ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(pp)?.[1] ?? ''
const style = [...pp.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

describe('PingPongText', () => {
  it('takes text, draws a default slot, and fills one line with an ellipsis when idle', () => {
    expect(script).toMatch(/defineProps<\{ text: string \}>/)
    expect(template).toMatch(/<slot>\{\{ text \}\}<\/slot>/)
    expect(style).toMatch(/text-overflow:\s*ellipsis/)
    expect(style).toMatch(/white-space:\s*nowrap/)
  })
  it('reads speed, hold and fade from custom properties set outside, with the ruled defaults', () => {
    // Not declared on the text itself: that would shadow a value set on a row or :root.
    expect(style).not.toMatch(/--pp-(speed|hold|fade):\s*[^;]*;/)
    expect(script).toMatch(/tuningFrom\(n => cs\.getPropertyValue\(n\)\)/)
  })
  it('measures the text width, not scrollWidth, so a move in flight cannot shrink the distance', () => {
    expect(script).toMatch(/inner\.value\?\.offsetWidth/)
  })
  it('follows its data-pingpong ancestor, by pointer and by keyboard focus', () => {
    expect(script).toMatch(/closest<HTMLElement>\('\[data-pingpong\]'\) \?\? el/)
    for (const ev of ['pointerenter', 'pointerleave', 'focusin', 'focusout']) {
      expect(script).toContain(`addEventListener('${ev}'`)
      expect(script).toContain(`removeEventListener('${ev}'`)
    }
  })
  it('moves by transform only, and never when motion is off', () => {
    expect(script).toMatch(/travelAllowed\(motionMode\(\)\)/)
    expect(script).not.toMatch(/animate\([^)]*(left|width|margin)/)
    expect(script).toMatch(/text\.animate\(frames/)
  })
  it('reads the direction so right-to-left text starts and travels its own way', () => {
    expect(template).toMatch(/dir="auto"/)
    expect(script).toMatch(/cs\.direction === 'rtl'/)
  })
  it('plays by itself only without hover, through the shared rounds', () => {
    expect(script).toMatch(/!hoverCapable\(\)/)
    expect(script).toMatch(/sharedRounds\(\)\.add\(/)
    expect(script).toMatch(/visible && overflow\.value > 0/)
    expect(script).not.toMatch(/setInterval|setTimeout|new IntersectionObserver|new ResizeObserver/)
  })
  it('leaves nothing running when it unmounts', () => {
    const un = /onBeforeUnmount\(\(\) => \{([\s\S]*?)\n\}\)/.exec(script)?.[1] ?? ''
    expect(un).toMatch(/stop\(\)/)
    expect(un).toMatch(/unwatch\?\.\(\)/)
    expect(un).toMatch(/unround\?\.\(\)/)
    expect(un).toMatch(/removeEventListener\('focusout'/)
  })
  it('shows the full text as a tooltip only while it is cut off', () => {
    expect(template).toMatch(/v-tip="tip"/)
    expect(script).toMatch(/overflow\.value > 0 \? props\.text : ''/)
  })
  it('re-measures on resize and on a text change, restarting a running move', () => {
    expect(script).toMatch(/onResize: \(\) => measure\(\)/)
    expect(script).toMatch(/watch\(\(\) => props\.text, \(\) => \{ void nextTick\(\(\) => measure\(true\)\) \}\)/)
  })
  it('fades the edges only while moving, and uses no literal duration', () => {
    expect(style).toMatch(/\.pp\.moving[^{]*\{[^}]*mask-image/)
    expect(style).not.toMatch(/\d(ms|s)\b/)
  })
  it('travels only at full motion, checked when it starts and when the setting changes', () => {
    expect(script).toMatch(/travelAllowed\(motionMode\(\)\)/)
    expect(script).toMatch(/watchMotion\(/)
    expect(script).not.toMatch(/!motionMode\(\)\.snap/)
  })
  it('tracks hover and keyboard focus apart; a mouse click\'s focus does not count', () => {
    expect(script).toMatch(/dataset\.input/)
    expect(script).toMatch(/playsOn\(hovered, focused\)/)
  })
  it('measures again when a swap inside it ends', () => {
    // Restarts only when the distance changed: a settle must not throw a running loop back to 0.
    expect(template).toMatch(/@swt-settled="settled\(\)"/)
  })
  it('fades only the edge that has hidden text, and keeps its alignment in a left-to-right row', () => {
    expect(script).toMatch(/edgeFades\(/)
    expect(style).toMatch(/--pp-fl/)
    expect(style).toMatch(/--pp-fr/)
    expect(template).toMatch(/:style="\{ textAlign: align \}"/)
    expect(script).toMatch(/getComputedStyle\(el\.parentElement\)\.direction === 'rtl'/)
  })
  it('keeps the edges faded while it eases back', () => {
    expect(script).toMatch(/easeBackFades\(/)
  })
  it('never plans a travel from a width that is mid-swap, and starts when the swap settles', () => {
    expect(script).toMatch(/querySelector\('\.swapping'\)/)
    expect(script).toMatch(/distanceChanged\(/)
    expect(template).toMatch(/@swt-settled="settled\(\)"/)
  })
})
