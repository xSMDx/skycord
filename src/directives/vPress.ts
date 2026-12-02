/**
 * v-press — press feedback that lands on pointer-down and springs back on
 * release (owner-approved: instant down, release on the press spring 550/30).
 *
 *   <button v-press>            .97, ordinary buttons
 *   <button v-press="0.94">     icon buttons
 *   <button v-press="0.85">     the send button
 *
 * It scales through the individual `scale` property, so it composes with any
 * `transform` the element already has. A disabled control never responds:
 * feedback on a control that will not act is a lie (DESIGN.md).
 */
import type { Directive } from 'vue'
import { createSpring, type SpringHandle } from '@/motion/spring'
import { PALETTE } from '@/motion/springs'

interface PressEl extends HTMLElement {
  __press?: { depth: number; sp: SpringHandle; off: () => void }
}

const disabled = (el: HTMLElement) =>
  (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true'

export const vPress: Directive<PressEl, number | undefined> = {
  mounted(el, binding) {
    const sp = createSpring(PALETTE.press, s => { el.style.scale = s === 1 ? '' : String(s) }, 1, { restDelta: 0.0005 })
    const state = { depth: binding.value ?? 0.97, sp, off: () => {} }
    const down = () => { if (!disabled(el)) sp.jump(state.depth) }
    const up = () => { void sp.to(1) }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointerleave', up)
    el.addEventListener('pointercancel', up)
    state.off = () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointerleave', up)
      el.removeEventListener('pointercancel', up)
    }
    el.__press = state
  },
  updated(el, binding) {
    if (el.__press) el.__press.depth = binding.value ?? 0.97
  },
  unmounted(el) {
    el.__press?.off()
    el.__press?.sp.stop()
    delete el.__press
  },
}
