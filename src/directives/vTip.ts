/**
 * v-tip — attaches a styled tooltip to any element.
 *
 *   <button v-tip="'Start Voice Call'">          top (default)
 *   <button v-tip:bottom="'User Settings'">      explicit placement
 *   <button v-tip="cond ? 'Unmute' : 'Mute'">    reactive, updates live
 *
 * Also mirrors the text into `aria-label` when the element has no accessible
 * name of its own. Removing `title` would otherwise strip the only label an
 * icon-only button had, which trades a cosmetic win for a screen-reader
 * regression. It only ever keeps updating a label it wrote itself: an author's
 * own `aria-label` is the more specific of the two.
 */
import type { Directive, DirectiveBinding } from 'vue'
import { showTip, hideTip, tip, type TipPlacement } from '@/composables/useTooltip'

interface TipEl extends HTMLElement {
  __tip?: {
    text: string; placement: TipPlacement; cleanup: () => void
    /** The `aria-label` is ours — written because the element had no name. */
    ownsLabel: boolean
  }
}

const textOf = (b: DirectiveBinding) => (b.value == null ? '' : String(b.value))
const placeOf = (b: DirectiveBinding) => ((b.arg as TipPlacement) || 'top')

const bind = (el: TipEl, binding: DirectiveBinding) => {
  const state = { text: textOf(binding), placement: placeOf(binding), cleanup: () => {}, ownsLabel: false }

  const enter = () => showTip(el, state.text, state.placement)
  const leave = () => hideTip()
  /*
   * Pointer events, because they say what is doing the hovering. A finger has
   * no hover, yet after a tap a phone sends `mouseenter` as if a mouse had
   * come to rest there, and never the leave: the tip stayed up over whatever
   * the tap had opened.
   */
  const hover = (e: PointerEvent) => { if (e.pointerType !== 'touch') enter() }
  // A tooltip that survives the click it described just sits there covering
  // whatever the click revealed.
  const press = () => hideTip()
  /*
   * Focus shows the tip for keyboard users, and only for them.
   *
   * A click fires `pointerdown` and then `focus` on the same element, so
   * binding `enter` to focus directly undid `press` a moment after it ran:
   * every mouse click re-raised the tooltip it had just dismissed, over the
   * menu or popover the click had opened. The comment above said that must
   * not happen while the code made it happen, on roughly every button in the
   * app — the voice popover's "Voice Settings" row sat under an "Input
   * device" tip in the audit screenshots.
   *
   * `data-input` is already maintained on <html> by main.ts for the focus
   * ring, and answers exactly the right question: was this focus reached by
   * pointer or by key?
   */
  const focusEnter = () => {
    if (document.documentElement.dataset.input === 'pointer') return
    enter()
  }

  el.addEventListener('pointerenter', hover)
  el.addEventListener('pointerleave', leave)
  el.addEventListener('focus', focusEnter)
  el.addEventListener('blur', leave)
  el.addEventListener('pointerdown', press)

  state.cleanup = () => {
    el.removeEventListener('pointerenter', hover)
    el.removeEventListener('pointerleave', leave)
    el.removeEventListener('focus', focusEnter)
    el.removeEventListener('blur', leave)
    el.removeEventListener('pointerdown', press)
  }
  el.__tip = state

  // Native title must go, or both appear.
  if (el.hasAttribute('title')) el.removeAttribute('title')
  if (!el.getAttribute('aria-label') && !el.textContent?.trim() && state.text) {
    el.setAttribute('aria-label', state.text)
    state.ownsLabel = true
  }
}

export const vTip: Directive = {
  mounted: bind,
  updated(el: TipEl, binding) {
    const s = el.__tip
    if (!s) return bind(el, binding)
    s.text = textOf(binding)
    s.placement = placeOf(binding)
    // Keep a visible tooltip in step with a label that just changed — the
    // mute button relabels itself on click while the pointer is still on it.
    if (tip.open && tip.text && s.text && tip.x === el.getBoundingClientRect().left) tip.text = s.text
    // Only a label this directive wrote. Every channel row's ⋯ is labelled
    // "More options for <name>" beside a tooltip that says "More", and
    // rewriting unconditionally replaced the specific name with the generic
    // one on the first re-render.
    if (s.ownsLabel && s.text) el.setAttribute('aria-label', s.text)
  },
  unmounted(el: TipEl) {
    el.__tip?.cleanup()
    delete el.__tip
    hideTip()
  },
}
