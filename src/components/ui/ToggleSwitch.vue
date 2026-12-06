<script setup lang="ts">
/**
 * The switch (owner-approved K-02, react-aria's Switch). While you hold it the
 * knob stretches toward the middle (its far edge stays put and it grows by
 * 3/16, 18 → 21.4px); let go and it glides across on the switch spring while
 * it shrinks back. Toggling again mid-glide reverses from wherever it is. The
 * track colour changes at once.
 *
 * `v-model` the value; `label` names it for assistive tech. Anything in the
 * default slot is drawn before the track and is part of the button, so a whole
 * row can be the switch (the phone person sheet).
 */
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { createSpring, PALETTE, type SpringHandle } from '@/motion'

const props = defineProps<{ modelValue: boolean; label?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const PAD = 3
const STRETCH = 21.4 / 18

const track = ref<HTMLElement | null>(null)
const knob = ref<HTMLElement | null>(null)
const pressed = ref(false)
let spring: SpringHandle | null = null

/** [left, width] of the knob for a value, pressed or not. */
const target = (on: boolean, held: boolean): number[] => {
  const t = track.value
  if (!t) return [PAD, 18]
  const k = t.clientHeight - PAD * 2
  const w = held ? k * STRETCH : k
  return [on ? t.clientWidth - PAD - w : PAD, w]
}
const apply = (v: number | number[]) => {
  const [x, w] = v as number[]
  if (!knob.value) return
  knob.value.style.transform = `translateX(${x}px)`
  knob.value.style.width = `${w}px`
}
const settle = () => spring?.to(target(props.modelValue, pressed.value))

let ro: ResizeObserver | null = null
onMounted(() => {
  spring = createSpring(PALETTE.switch, apply, target(props.modelValue, false))
  apply(target(props.modelValue, false))
  // The phone size is set in CSS; follow the track if it changes size.
  if (typeof ResizeObserver !== 'undefined' && track.value) {
    ro = new ResizeObserver(() => spring?.jump(target(props.modelValue, pressed.value)))
    ro.observe(track.value)
  }
})
onBeforeUnmount(() => { ro?.disconnect(); spring?.stop() })
watch(() => props.modelValue, settle)

const press = () => { if (props.disabled) return; pressed.value = true; settle() }
const release = () => { if (!pressed.value) return; pressed.value = false; settle() }
const toggle = () => { if (!props.disabled) emit('update:modelValue', !props.modelValue) }
const onKeydown = (e: KeyboardEvent) => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) press() }
</script>

<template>
  <button
    type="button" role="switch" class="tsw" :class="{ on: modelValue }"
    :aria-checked="modelValue" :aria-label="label" :disabled="disabled"
    @click="toggle"
    @pointerdown="press" @pointerup="release" @pointerleave="release" @pointercancel="release"
    @keydown="onKeydown" @keyup="release" @blur="release"
  >
    <slot />
    <span ref="track" class="tsw-track" aria-hidden="true"><span ref="knob" class="tsw-knob" /></span>
  </button>
</template>

<style scoped>
/* :where keeps these resets weaker than a class the parent puts on the switch. */
:where(.tsw) {
  display: inline-flex; align-items: center; flex-shrink: 0;
  padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer;
}
.tsw:disabled { opacity: .5; cursor: not-allowed; }
.tsw:focus { outline: none; }
.tsw:focus-visible .tsw-track { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* The track and knob colours change at once (owner-approved K-02). */
.tsw-track {
  position: relative; flex-shrink: 0;
  width: 42px; height: 24px; border-radius: var(--edge-pill);
  background: var(--toggle-off);
}
.tsw.on .tsw-track { background: var(--accent); }
.tsw-knob {
  position: absolute; top: 3px; left: 0; width: 18px; height: calc(100% - 6px);
  border-radius: var(--edge-pill); background: var(--toggle-knob);
}
.tsw.on .tsw-knob { background: var(--text-on-accent); }
@media (max-width: 768px) {
  .tsw-track { width: 48px; height: 28px; }
  /* The switch keeps its look; the part you can press grows to 44px tall. */
  .tsw-track::after { content: ''; position: absolute; inset: -8px -4px; }
}
</style>
