<script setup lang="ts">
/**
 * One line of text that fills the width it is given. When it does not fit it
 * ends in an ellipsis, and it moves to show the rest (owner's request: long
 * titles and sub titles "on hover and on mobile the same thing but every 30
 * sec it plays").
 *
 *   Hover-capable pointer   plays and repeats while the pointer is over, or
 *                           keyboard focus is inside, its nearest ancestor with
 *                           `data-pingpong` (itself when there is none). On
 *                           leave it eases back to the start; the ellipsis
 *                           returns.
 *   No hover                one round trip every 30 s, started spread out, only
 *                           while on screen and the page is visible.
 *
 * Only text that really overflows moves. Moving is transform only, so nothing
 * lays out. Reduced motion (Off, or the OS setting) never travels. Many rows
 * share one observer pair and one timer (src/motion/pingPong.ts).
 * Speed, hold and edge fade are CSS custom properties: --pp-speed (px/s),
 * --pp-hold (ms), --pp-fade (px).
 *
 * The default slot is what is drawn (for example <SwapText>); its text is the
 * `text` prop. The full text is in the page for assistive tech, and a tooltip
 * shows it only while it is cut off.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { vTip } from '@/directives/vTip'
import { motionMode } from '@/motion/mode'
import { tweenAnimate } from '@/motion/dom'
import { overflowOf, roundTripFrames, tuningFrom, watchBox, watchMotion, sharedRounds, travelAllowed, distanceChanged, playsOn, edgeFades, easeBackFades, type Fades, EASE_BACK_MS } from '@/motion/pingPong'

const props = defineProps<{ text: string }>()

const root = ref<HTMLElement | null>(null)
const inner = ref<HTMLElement | null>(null)
const overflow = ref(0)
/** A short title keeps the side its row puts text on: dir=auto picks the travel direction, not the alignment (text that overflows starts at its own start whatever this says). */
const align = ref<'left' | 'right'>('left')
const moving = ref(false)

let anim: Animation | null = null
let back: Animation | null = null
let visible = false
let hovered = false
let focused = false
let unmotion: (() => void) | null = null
let fades: Animation | null = null
let anchor: HTMLElement | null = null
let unwatch: (() => void) | null = null
let unround: (() => void) | null = null

const hoverCapable = (): boolean => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches
const canTravel = (): boolean => travelAllowed(motionMode()) && overflow.value > 0
const wantsPlay = (): boolean => playsOn(hovered, focused)

/** The text is being swapped: its width is nobody's yet, so nothing is planned from it. */
const midSwap = (): boolean => !!root.value?.querySelector('.swapping')
/** The text changed and no travel has been planned for the new one yet. */
let stale = false

const stop = (): void => {
  anim?.cancel(); anim = null
  fades?.cancel(); fades = null
  back?.cancel(); back = null
  moving.value = false
}

const fadeFrames = (f: Fades): Keyframe[] => f.offsets.map((offset, i) => ({ offset, '--pp-fl': `${f.left[i]}px`, '--pp-fr': `${f.right[i]}px` }))

/** One round trip from the start; `loop` repeats it until stopped. */
const start = (loop: boolean): void => {
  const el = root.value, text = inner.value
  if (!el || !text || !canTravel() || midSwap()) return
  stop()
  const cs = getComputedStyle(el)
  const t = tuningFrom(n => cs.getPropertyValue(n))
  const { frames, durationMs } = roundTripFrames(overflow.value, cs.direction === 'rtl', t.speed, t.hold)
  moving.value = true
  const a = text.animate(frames, { duration: durationMs, easing: 'linear' })
  // The edge that has hidden text fades; the other is clear (registered --pp-fl / --pp-fr, see style).
  const f = edgeFades(t.fade, cs.direction === 'rtl', frames.map(k => k.offset as number), overflow.value)
  fades = el.animate(fadeFrames(f), { duration: durationMs, easing: 'linear' })
  anim = a
  // One round at a time: each round asks again whether it may go on, so a changed setting ends a loop.
  a.finished.then(() => {
    if (anim !== a) return
    anim = null; fades?.cancel(); fades = null; moving.value = false
    if (loop && wantsPlay() && hoverCapable() && canTravel()) start(true)
  }, () => {})
}

/** The pointer left: ease from wherever the text is back to its start. */
const easeBack = (): void => {
  const text = inner.value
  const el = root.value
  if (!anim || !text || !el) { stop(); return }
  // Read what is showing before the running fade goes.
  const cs = getComputedStyle(el)
  const t = tuningFrom(n => cs.getPropertyValue(n))
  const showing = [parseFloat(cs.getPropertyValue('--pp-fl')) || 0, parseFloat(cs.getPropertyValue('--pp-fr')) || 0]
  fades?.cancel(); fades = null
  const x = new DOMMatrixReadOnly(getComputedStyle(text).transform).m41
  anim.cancel(); anim = null
  if (Math.abs(x) < 0.5) { moving.value = false; return }
  // Both edges still hide text on the way home: no hard clip.
  fades = tweenAnimate(el, fadeFrames(easeBackFades(t.fade, cs.direction === 'rtl', showing[0], showing[1])), { duration: EASE_BACK_MS, fill: 'none' })
  const b = tweenAnimate(text, [{ transform: `translateX(${x}px)` }, { transform: 'translateX(0)' }], { duration: EASE_BACK_MS, fill: 'none' })
  back = b
  const done = (): void => {
    if (back !== b) return
    back = null
    fades?.cancel(); fades = null
    moving.value = false
    // Back inside while it was returning: go again from the start.
    if (wantsPlay() && hoverCapable()) start(true)
  }
  b.finished.then(done, done)
}

const measure = (restart = false): void => {
  const el = root.value
  if (!el) return
  stale ||= restart
  // The old travel eases home; the new one is planned when the swap settles.
  if (midSwap()) { if (restart && anim) easeBack(); return }
  // The text's own width, which a transform in flight does not change (scrollWidth would).
  const d = overflowOf(inner.value?.offsetWidth ?? el.scrollWidth, el.clientWidth)
  const changed = distanceChanged(overflow.value, d)
  if (changed) overflow.value = d
  const again = stale
  stale = false
  if (!overflow.value) { stop(); return }
  // A change in what is cut off while it moves starts over from the beginning.
  if ((changed || again) && (anim || (wantsPlay() && hoverCapable()))) start(wantsPlay() && hoverCapable())
}

const settled = (): void => measure()

/** Something wants it playing: start unless it already is, or is easing back (it starts again when the return lands). */
const begin = (): void => {
  if (!hoverCapable() || !canTravel() || anim || back) return
  start(true)
}
/** Nothing wants it playing any more: ease back to the start. */
const end = (): void => { if (!wantsPlay() && hoverCapable() && anim) easeBack() }
const enterHover = (): void => { hovered = true; begin() }
const leaveHover = (): void => { hovered = false; end() }
// Keyboard focus counts; the focus a mouse click leaves behind does not (the same test as v-tip).
const focusIn = (): void => {
  if (document.documentElement.dataset.input === 'pointer') return
  focused = true; begin()
}
const focusOut = (e: FocusEvent): void => {
  const to = e.relatedTarget
  if (to instanceof Node && anchor?.contains(to)) return
  focused = false; end()
}
// A pen or touch contact is not a hover: only a mouse's pointerenter counts.
const pointerEnter = (e: PointerEvent): void => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') enterHover() }
/** The motion setting changed: a loop that may no longer travel stops and the idle look returns. */
const motionChanged = (): void => { if (!canTravel()) stop() }

/** Without hover: this text takes its turn in the shared rounds while it overflows. */
const syncRounds = (): void => {
  const wants = overflow.value > 0 && !hoverCapable()
  if (wants && !unround) {
    unround = sharedRounds().add({
      eligible: () => visible && overflow.value > 0 && !anim && !hoverCapable() && travelAllowed(motionMode()),
      play: () => start(false),
    })
  } else if (!wants && unround) { unround(); unround = null }
}
watch(overflow, syncRounds)

watch(() => props.text, () => { void nextTick(() => measure(true)) })

onMounted(() => {
  const el = root.value
  if (!el) return
  align.value = el.parentElement && getComputedStyle(el.parentElement).direction === 'rtl' ? 'right' : 'left'
  anchor = el.closest<HTMLElement>('[data-pingpong]') ?? el
  anchor.addEventListener('pointerenter', pointerEnter)
  anchor.addEventListener('pointerleave', leaveHover)
  anchor.addEventListener('focusin', focusIn)
  anchor.addEventListener('focusout', focusOut)
  unmotion = watchMotion(motionChanged)
  unwatch = watchBox(el, { onVisible: v => { visible = v }, onResize: () => measure() })
  measure()
  void document.fonts?.ready.then(() => measure())
})

onBeforeUnmount(() => {
  stop()
  unwatch?.(); unwatch = null
  unmotion?.(); unmotion = null
  unround?.(); unround = null
  if (anchor) {
    anchor.removeEventListener('pointerenter', pointerEnter)
    anchor.removeEventListener('pointerleave', leaveHover)
    anchor.removeEventListener('focusin', focusIn)
    anchor.removeEventListener('focusout', focusOut)
  }
})

const tip = computed(() => (overflow.value > 0 ? props.text : ''))
</script>

<template>
  <span ref="root" v-tip="tip" class="pp" :class="{ moving }" dir="auto" :style="{ textAlign: align }" @swt-settled="settled()">
    <span ref="inner" class="pp-in"><slot>{{ text }}</slot></span>
  </span>
</template>

<style scoped>
/* Tuning, set on the text or any ancestor: --pp-speed (px/s, default 40), --pp-hold (ms, 600), --pp-fade (px, 12px). The defaults live in src/motion/pingPong.ts. */
.pp {
  display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
/* Idle the text is plain inline content, so the ellipsis can cut it. Moving, it is one block that slides. */
.pp-in { display: inline; }
.pp.moving { text-overflow: clip; mask-image: linear-gradient(to right, transparent, currentColor var(--pp-fl), currentColor calc(100% - var(--pp-fr)), transparent); }
.pp.moving .pp-in { display: inline-block; }
</style>

<style>
/* The edge fades, animated beside the transform (one per side, so only the edge with hidden text fades). */
@property --pp-fl { syntax: '<length>'; inherits: false; initial-value: 0px; }
@property --pp-fr { syntax: '<length>'; inherits: false; initial-value: 0px; }
</style>
