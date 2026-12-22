<script setup lang="ts">
/**
 * A heart for liking a song. The fill switches at once; turning it on also
 * bursts the icon-button particles (vBurst's recipe: 6 dots, 30 px, 0.8 s).
 * The default slot sits beside the heart, for a host that draws it as a
 * labelled button. Turning it off is silent. The press lands instantly and springs back
 * (v-press .94, the icon-button depth). Under the Reduced or Off setting (or
 * the OS preference) there is only the fill, no burst.
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Heart } from 'lucide-vue-next'
import { burst } from '@/directives/vBurst'
import { vPress } from '@/directives/vPress'
import { motionMode } from '@/motion/mode'
import { travelAllowed } from '@/motion/pingPong'

const props = defineProps<{ liked: boolean; label: string; disabled?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()

const el = ref<HTMLButtonElement | null>(null)
/** A press waits this long for the prop to confirm it (my pick: the app's longest wait for an answer, 6 s). */
const CONFIRM_MS = 6000
let pressed = false
let expiry: ReturnType<typeof setTimeout> | null = null
const forget = (): void => { pressed = false; if (expiry) { clearTimeout(expiry); expiry = null } }

const click = (): void => {
  if (props.disabled) return
  forget()
  pressed = !props.liked
  if (pressed) expiry = setTimeout(forget, CONFIRM_MS)
  emit('toggle')
}
// The burst needs both: this button was pressed, and `liked` then turns true. A prop change alone (another
// song, the library arriving) never bursts. Fill only under Reduced or Off (the spec row).
watch(() => props.liked, (now, was) => {
  if (now && !was && pressed) void nextTick(() => { if (el.value && travelAllowed(motionMode())) burst(el.value.querySelector('svg') ?? el.value) })
  if (now !== was) forget()
})
onBeforeUnmount(forget)
</script>

<template>
  <button
    ref="el" v-press="0.94" class="hb" :class="{ liked }" type="button"
    :aria-pressed="liked" :aria-label="label" :disabled="disabled" @click="click"
  ><Heart :size="16" :stroke-width="2.25" aria-hidden="true" /><slot /></button>
</template>

<style scoped>
.hb {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; padding: 0;
  border-radius: var(--edge-md); background: none; color: var(--text-2); cursor: pointer;
}
.hb:hover { color: var(--text-strong); }
.hb.liked { color: var(--accent-text); }
.hb.liked :deep(svg) { fill: currentColor; }
.hb:disabled { opacity: .4; cursor: default; }
@media (pointer: coarse) { .hb { width: 44px; height: 44px; } }
.hb:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
</style>
