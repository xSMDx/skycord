<script setup lang="ts">
/**
 * The slider (owner-approved K-03). Grab the thumb and it swells (1.3, 1.12 on
 * hover, on the thumb spring); a value bubble rises 8px above it with the
 * value on rolling digits; the filled track follows on the slider spring, so
 * it trails a little and settles. Let go and the bubble tucks away.
 *
 * A native <input type="range"> sits on top, invisible, so the keyboard,
 * screen readers and the pointer all work as before. Everything the caller
 * passes that is not a prop (id, aria-*, :value, @input, @change, v-tip,
 * modifiers like @pointermove.stop) goes to that input unchanged; class and
 * style go to the wrapper, so each slider keeps its place in its layout.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, useAttrs } from 'vue'
import RollingNumber from './RollingNumber.vue'
import { createSpring, PALETTE, type SpringHandle } from '@/motion'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  modelValue?: number
  value?: number | string
  min?: number | string
  max?: number | string
  step?: number | string
  disabled?: boolean
  format?: (v: number) => string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: number] }>()
const attrs = useAttrs()
const rootAttrs = computed(() => ({ class: attrs.class, style: attrs.style }))
const inputAttrs = computed(() => { const { class: _c, style: _s, ...rest } = attrs; return rest })

const lo = computed(() => Number(props.min ?? 0))
const hi = computed(() => Number(props.max ?? 100))
const current = computed(() => Number(props.modelValue ?? props.value ?? lo.value))
const frac = (v: number) => (hi.value > lo.value ? Math.min(1, Math.max(0, (v - lo.value) / (hi.value - lo.value))) : 0)

const live = ref(current.value)
const onInput = (e: Event) => {
  const v = Number((e.target as HTMLInputElement).value)
  live.value = v
  emit('update:modelValue', v)
}
watch(current, v => { live.value = v })

const fillEl = ref<HTMLElement | null>(null)
const thumbEl = ref<HTMLElement | null>(null)
let pos: SpringHandle | null = null
let size: SpringHandle | null = null
const hover = ref(false)
const grab = ref(false)

onMounted(() => {
  pos = createSpring(PALETTE.slider, v => {
    const p = v as number
    if (fillEl.value) fillEl.value.style.transform = `scaleX(${p})`
    if (thumbEl.value) thumbEl.value.style.left = `${p * 100}%`
  }, frac(live.value))
  pos.jump(frac(live.value))
  size = createSpring(PALETTE.thumb, v => { if (thumbEl.value) thumbEl.value.style.scale = String(v) }, 1)
})
onBeforeUnmount(() => { pos?.stop(); size?.stop() })
watch([live, lo, hi], () => pos?.to(frac(live.value)))
watch([hover, grab], () => size?.to(grab.value ? 1.3 : hover.value ? 1.12 : 1))

const shown = computed(() => (props.format ? props.format(live.value) : null))
const whole = computed(() => Math.round(Number(props.step ?? 1)) === Number(props.step ?? 1))
</script>

<template>
  <span class="ss" :class="{ grab, disabled }" v-bind="rootAttrs">
    <span class="ss-track" aria-hidden="true"><span ref="fillEl" class="ss-fill" /></span>
    <span ref="thumbEl" class="ss-thumb" aria-hidden="true">
      <span class="ss-bubble">
        <template v-if="shown !== null">{{ shown }}</template>
        <RollingNumber v-else-if="whole" :value="live" />
        <template v-else>{{ Math.round(frac(live) * 100) }}%</template>
      </span>
    </span>
    <input
      class="ss-input" type="range"
      :min="lo" :max="hi" :step="step ?? 1" :value="current" :disabled="disabled"
      v-bind="inputAttrs"
      @input="onInput"
      @pointerenter="hover = true" @pointerleave="hover = false"
      @pointerdown="grab = true" @pointerup="grab = false" @pointercancel="grab = false"
      @blur="grab = false"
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
}
.ss.disabled { opacity: .5; }
.ss-track {
  position: absolute; left: 0; right: 0; top: 50%; height: 6px; margin-top: -3px;
  border-radius: var(--edge-pill); background: var(--bg-input); overflow: hidden;
}
.ss-fill { position: absolute; inset: 0; background: var(--accent); transform-origin: left; transform: scaleX(0); }
.ss-thumb {
  position: absolute; top: 50%; left: 0; width: 16px; height: 16px; margin: -8px 0 0 -8px;
  border-radius: 50%; background: var(--accent); border: 2px solid var(--bg-panel);
  box-shadow: var(--shadow-xs); pointer-events: none;
}
.ss:has(.ss-input:focus-visible) .ss-thumb { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* The value rises 8px above the thumb while it is held, and tucks away. */
.ss-bubble {
  position: absolute; left: 50%; bottom: 22px;
  padding: 3px 7px; border-radius: var(--edge-md);
  background: var(--bg-floor); color: var(--text-1);
  font-size: 12px; font-weight: 600; white-space: nowrap;
  opacity: 0; transform: translate(-50%, 8px);
  transition: opacity var(--dur-2) var(--ease-out), transform var(--spring-slider-dur) var(--spring-slider);
}
.ss.grab .ss-bubble { opacity: 1; transform: translate(-50%, 0); }
.ss-input {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
  opacity: 0; cursor: pointer; touch-action: none;
}
.ss-input:disabled { cursor: not-allowed; }
</style>
