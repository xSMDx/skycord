<script setup lang="ts">
/**
 * The slider (owner's pick on the slider preview, 2026-12-13, building on
 * K-03). At rest the thumb is a circle, as before. Press it, drag it or reach
 * it with the keyboard and it opens into a pill holding the value, on the
 * thumb spring; let go and it closes back into the circle. The pill fits its
 * value and its digits roll. The track stops a small gap short of the thumb on
 * both sides and follows it on the slider spring. A finger covers the thumb,
 * so a touch or pen drag also shows the number above it, as before.
 *
 * A native <input type="range"> stays on top, invisible: the keyboard and
 * screen readers use it, and everything the caller passes that is not a prop
 * (id, aria-*, :value, @input, @change, modifiers like @pointermove.stop)
 * goes to it unchanged; class, style and directives like v-tip go to the
 * wrapper, so each slider keeps its place in its layout. The pointer is
 * handled here, along the circle's travel, so the pill opening under a finger
 * never nudges the value; a drag still reaches the caller as the input's own
 * input and change events.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, useAttrs } from 'vue'
import RollingText from './RollingText.vue'
import { createSpring, PALETTE, motionMode, type SpringHandle } from '@/motion'
import { thumbCentre, trackEnds, grabOffset, valueAt, stepValues } from '@/motion/slider'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  modelValue?: number
  value?: number | string
  min?: number | string
  max?: number | string
  step?: number | string
  disabled?: boolean
  /** The value as the pill shows it, with its unit: "80%", "10 min", "9:59". */
  format?: (v: number) => string
  /** What a screen reader says, when that differs from the text ("9 minutes 59 seconds"). Defaults to format. */
  speak?: (v: number) => string
  /** One pill width for every value (the widest), for a slider with step labels under it. */
  steady?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: number] }>()
const attrs = useAttrs()
const rootAttrs = computed(() => ({ class: attrs.class, style: attrs.style }))
const inputAttrs = computed(() => { const { class: _c, style: _s, ...rest } = attrs; return rest })

const lo = computed(() => Number(props.min ?? 0))
const hi = computed(() => Number(props.max ?? 100))
const stepN = computed(() => Number(props.step ?? 1))
const current = computed(() => Number(props.modelValue ?? props.value ?? lo.value))
const frac = (v: number) => (hi.value > lo.value ? Math.min(1, Math.max(0, (v - lo.value) / (hi.value - lo.value))) : 0)

/** Whole steps show the number; a fractional step (the 0–1 volumes) reads as a percentage. */
const fmt = (v: number) => (props.format ? props.format(v)
  : Number.isInteger(stepN.value) ? String(v) : `${Math.round(frac(v) * 100)}%`)

const live = ref(current.value)
const shown = computed(() => fmt(live.value))
const spoken = computed(() => (props.speak ?? fmt)(live.value))

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const thumb = ref<HTMLElement | null>(null)
const fill = ref<HTMLElement | null>(null)
const rest = ref<HTMLElement | null>(null)
const bubble = ref<HTMLElement | null>(null)
const meas = ref<HTMLElement | null>(null)

const hover = ref(false)
const grab = ref(false)
const kb = ref(false)
const lift = ref(false)
const open = computed(() => !props.disabled && (grab.value || kb.value))

// Playback (a seek bar) must not move the thumb out from under the finger.
watch(current, v => { if (!grab.value) live.value = v })

const onInput = (e: Event) => {
  const v = Number((e.target as HTMLInputElement).value)
  live.value = v
  emit('update:modelValue', v)
}

// ── drawing ─────────────────────────────────────────────────────────────────
/** Today's hover swell on the circle (K-03). The open pill does not swell. */
const SWELL = { rest: 1, hover: 1.12 }
/** Keyboard focus opens the gap this much, so the 2px ring clears the track. */
const RING_GAP = 4

// Sizes come from the tokens (--slider-*), which a touch screen enlarges.
let circle = 16, pill = 22, gap = 3
const readSizes = () => {
  if (!root.value) return
  const cs = getComputedStyle(root.value)
  const px = (name: string, fallback: number) => parseFloat(cs.getPropertyValue(name)) || fallback
  circle = px('--slider-circle', 16); pill = px('--slider-pill', 22); gap = px('--slider-gap', 3)
}

/** The track's layout width (unscaled, so a menu growing in does not skew it). */
let W = 0
let P = frac(live.value), TW = circle, TH = circle, SC = 1, FG = 0
const draw = () => {
  if (!W || !thumb.value || !fill.value || !rest.value || !bubble.value) return
  const centre = thumbCentre(W, P, circle, TW)
  const t = thumb.value.style
  // layout glide: slider thumb (owner's pick, 2026-12-13). The pointer can
  // reverse it at any moment, so it follows a spring that keeps its velocity
  // rather than a tween; the thumb is out of flow, so nothing else moves.
  t.width = `${TW}px`
  t.height = `${TH}px`
  t.translate = `${centre - TW / 2}px -50%`
  t.scale = String(SC)
  const ends = trackEnds(W, centre, (TW * SC) / 2, gap + FG)
  fill.value.style.translate = `${ends.fill}px 0`
  rest.value.style.translate = `${ends.rest}px 0`
  bubble.value.style.translate = `${centre}px 0`
}

let pos: SpringHandle | null = null
let morph: SpringHandle | null = null
let size: SpringHandle | null = null

/** The pill's width for a value: its text, with the pill's padding, in whole pixels. */
const widthOf = (text: string) => {
  if (!meas.value) return pill
  meas.value.textContent = text
  return Math.max(pill, meas.value.offsetWidth)
}
const widest = () => Math.max(...stepValues(lo.value, hi.value, stepN.value).map(v => widthOf(fmt(v))))

const settle = (instant = false) => {
  if (!morph || !size) return
  const shape = open.value ? [props.steady ? widest() : widthOf(shown.value), pill] : [circle, circle]
  const snap = instant || motionMode().snap
  const swell = !open.value && hover.value && !snap ? SWELL.hover : SWELL.rest
  const s = [swell, kb.value ? RING_GAP : 0]
  if (instant) { morph.jump(shape); size.jump(s) } else { void morph.to(shape); void size.to(s) }
}

watch([open, hover, kb, shown, () => props.steady], () => settle())
watch([live, lo, hi], () => { void pos?.to(frac(live.value)) })

let ro: ResizeObserver | null = null
onMounted(() => {
  readSizes()
  TW = TH = circle
  pos = createSpring(PALETTE.slider, v => { P = v as number; draw() }, P, { restDelta: 0.0005 })
  morph = createSpring(PALETTE.thumb, v => { [TW, TH] = v as number[]; draw() }, [TW, TH], { restDelta: 0.05 })
  size = createSpring(PALETTE.thumb, v => { [SC, FG] = v as number[]; draw() }, [1, 0], { restDelta: 0.001 })
  W = root.value?.clientWidth ?? 0
  draw()
  ro = new ResizeObserver(entries => {
    W = entries[entries.length - 1].contentRect.width
    readSizes()
    settle(true)
    draw()
  })
  if (root.value) ro.observe(root.value)
})
onBeforeUnmount(() => { ro?.disconnect(); pos?.stop(); morph?.stop(); size?.stop() })

// ── pointer ─────────────────────────────────────────────────────────────────
let drag: { rect: DOMRect; off: number } | null = null
let startValue = 0
/** A pointer's x in the track's own pixels, whatever scale the surface is drawn at. */
const layoutX = (clientX: number) => (drag ? (clientX - drag.rect.left) * (W / (drag.rect.width || W || 1)) : 0)
const valueUnder = (clientX: number) => valueAt(layoutX(clientX), drag?.off ?? 0, W, circle, lo.value, hi.value, stepN.value)

const push = (v: number) => {
  const el = input.value
  if (!el || el.value === String(v)) return
  el.value = String(v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const onDown = (e: PointerEvent) => {
  if (props.disabled || e.button > 0 || !root.value || !input.value) return
  e.preventDefault()
  input.value.focus({ preventScroll: true })
  kb.value = false
  readSizes()
  drag = { rect: root.value.getBoundingClientRect(), off: 0 }
  const x = layoutX(e.clientX)
  drag.off = grabOffset(x, thumbCentre(W, frac(live.value), circle, circle), circle)
  startValue = live.value
  try { root.value.setPointerCapture(e.pointerId) } catch { /* a pointer that already left */ }
  grab.value = true
  lift.value = e.pointerType !== 'mouse'
  push(valueUnder(e.clientX))
}
const onMove = (e: PointerEvent) => {
  if (!drag) return
  // A sheet under a phone slider follows a finger down it; this drag is ours.
  e.stopPropagation()
  push(valueUnder(e.clientX))
}
const onUp = () => {
  if (!drag) return
  drag = null
  grab.value = false
  lift.value = false
  // A plain press sends no change, like the native slider: a change on the
  // shared song restarts it for everyone.
  if (input.value && input.value.value !== String(startValue)) input.value.dispatchEvent(new Event('change', { bubbles: true }))
}

// ── keyboard ────────────────────────────────────────────────────────────────
const onFocus = () => { kb.value = !!input.value?.matches(':focus-visible') }
const onBlur = () => { kb.value = false; onUp() }
</script>

<template>
  <span
    ref="root" class="ss" :class="{ open, grab, lift, hover, kb, disabled }" v-bind="rootAttrs"
    @pointerdown="onDown" @pointermove="onMove"
    @pointerup="onUp" @pointercancel="onUp" @lostpointercapture="onUp"
    @pointerenter="hover = $event.pointerType === 'mouse'" @pointerleave="hover = false"
  >
    <span class="ss-track" aria-hidden="true"><span ref="fill" class="ss-fill" /><span ref="rest" class="ss-rest" /></span>
    <span ref="thumb" class="ss-thumb" aria-hidden="true"><span class="ss-val"><RollingText :text="shown" /></span></span>
    <span ref="bubble" class="ss-bubble" aria-hidden="true"><span class="ss-bubble-in"><RollingText :text="shown" /></span></span>
    <span ref="meas" class="ss-meas" aria-hidden="true" />
    <input
      ref="input" class="ss-input" type="range"
      :min="lo" :max="hi" :step="step ?? 1" :value="grab ? live : current" :disabled="disabled"
      :aria-valuetext="spoken"
      v-bind="inputAttrs"
      @input="onInput" @focus="onFocus" @blur="onBlur" @keydown="kb = true"
    />
  </span>
</template>

<style scoped>
/* The wrapper takes the caller's class for its place in the layout; what the
   old native-slider styles set on that class must not draw a second slider. */
.ss {
  position: relative; display: block; width: 100%;
  height: 22px !important; padding: 0 !important; border: 0 !important;
  background: none !important; box-shadow: none !important;
  -webkit-appearance: none; appearance: none;
  cursor: pointer; touch-action: pan-y; -webkit-tap-highlight-color: transparent;
}
.ss.disabled { opacity: .5; cursor: not-allowed; }
/* A finger needs 44px to aim at; the row keeps its own height. */
@media (pointer: coarse) {
  .ss::before { content: ''; position: absolute; left: 0; right: 0; top: calc(50% - 22px); height: 44px; }
}

/* Two full-width bars slid along on transforms: round ends, a steady gap. */
.ss-track {
  position: absolute; left: 0; right: 0; top: 50%;
  height: var(--slider-track); margin-top: calc(var(--slider-track) / -2);
  border-radius: var(--edge-pill); overflow: hidden; pointer-events: none;
}
.ss-fill, .ss-rest { position: absolute; inset: 0; border-radius: var(--edge-pill); }
.ss-fill { background: var(--accent); translate: -100% 0; }
.ss-rest { background: var(--track); }

/* The circle at rest, the pill while held. Its size is drawn from script. */
.ss-thumb {
  position: absolute; left: 0; top: 50%; translate: 0 -50%;
  width: var(--slider-circle); height: var(--slider-circle);
  display: grid; place-items: center; overflow: hidden;
  border-radius: var(--edge-pill);
  background: var(--accent); color: var(--text-on-accent);
  box-shadow: var(--shadow-xs); pointer-events: none;
  font-size: calc(var(--slider-pill) * .5 + 1px); font-weight: 600; line-height: 1;
  font-variant-numeric: tabular-nums; white-space: pre;
  transition: background-color var(--dur-1) var(--ease-out);
}
.ss.hover:not(.open) .ss-thumb { background: var(--accent-hover); }
.ss.kb .ss-thumb { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* The value comes into focus as the pill opens and drops out as it closes;
   with Blur off (--blur-pop: 0) it only fades. */
.ss-val {
  display: inline-flex; opacity: 0; filter: blur(var(--blur-pop));
  transition: opacity var(--dur-1) var(--ease-out), filter var(--dur-1) var(--ease-out);
}
.ss.open .ss-val { opacity: 1; filter: blur(0); transition-duration: var(--dur-2); }

/* What the pill measures itself by: the same text, padding and floor. */
.ss-meas {
  position: absolute; left: 0; top: 0; visibility: hidden; pointer-events: none;
  padding: 0 calc(var(--slider-pill) * .4); min-width: calc(var(--slider-pill) * 1.5);
  font-size: calc(var(--slider-pill) * .5 + 1px); font-weight: 600; line-height: 1;
  font-variant-numeric: tabular-nums; white-space: pre;
}

/* A finger covers the thumb: while a touch or pen drags, the value also
   rises 8px above it, and tucks away on release. */
.ss-bubble { position: absolute; left: 0; bottom: calc(50% + var(--slider-pill) / 2 + 10px); pointer-events: none; z-index: 1; }
.ss-bubble-in {
  display: block; padding: 5px 10px; border-radius: var(--edge-pill);
  background: var(--bg-floor); color: var(--text-1); box-shadow: var(--shadow-md);
  font-size: 13px; font-weight: 600; line-height: 1;
  font-variant-numeric: tabular-nums; white-space: pre;
  opacity: 0; transform: translate(-50%, 8px);
  transition: opacity var(--dur-2) var(--ease-out), transform var(--spring-slider-dur) var(--spring-slider);
}
.ss.lift .ss-bubble-in { opacity: 1; transform: translate(-50%, 0); }

.ss-input {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
  opacity: 0; pointer-events: none;
}
</style>
