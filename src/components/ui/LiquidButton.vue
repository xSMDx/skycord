<script setup lang="ts">
/**
 * The one main action on a screen (owner-approved K-01, animate-ui's Liquid
 * Button; placements are my pick: sign-in/register and Create Server). On
 * hover a 3px line slides in along the bottom (300ms) and then rises to fill
 * the button (300ms); leaving drains it the same way back. Press is the usual
 * dip to .97 that springs back.
 *
 * Everything else passes through to the <button>: classes, disabled, clicks.
 */
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { motionMode } from '@/motion/mode'

const LINE_MS = 300
const RISE_MS = 300

const fill = ref<HTMLElement | null>(null)
let anim: Animation | null = null
onMounted(() => {
  const el = fill.value
  if (!el) return
  const m = motionMode()
  anim = el.animate([
    { clipPath: 'inset(calc(100% - 3px) 100% 0 0)' },
    { clipPath: 'inset(calc(100% - 3px) 0 0 0)', offset: LINE_MS / (LINE_MS + RISE_MS) },
    { clipPath: 'inset(0 0 0 0)' },
  ], { duration: m.snap ? 1 : (LINE_MS + RISE_MS) * m.timeScale, easing: 'ease-in-out', fill: 'both' })
  anim.pause()
  anim.currentTime = 0
})
onBeforeUnmount(() => anim?.cancel())
const pour = () => { if (anim) { anim.playbackRate = 1; anim.play() } }
const drain = () => { if (anim) { anim.playbackRate = -1; anim.play() } }
</script>

<template>
  <button v-press="0.97" class="lb" @pointerenter="pour" @pointerleave="drain" @focus="pour" @blur="drain">
    <span ref="fill" class="lb-fill" aria-hidden="true" />
    <span class="lb-label"><slot /></span>
  </button>
</template>

<style scoped>
.lb { position: relative; overflow: hidden; isolation: isolate; }
.lb-fill {
  position: absolute; inset: 0; z-index: -1;
  background: var(--accent-hover); color: var(--text-on-accent);
  clip-path: inset(calc(100% - 3px) 100% 0 0);
}
.lb-label { display: inline-flex; align-items: center; justify-content: center; gap: inherit; }
</style>
