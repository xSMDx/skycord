<script setup lang="ts">
/**
 * The unread count (owner-approved N-04): round, translucent red over a ring
 * in the surface colour, white digits with a hairline dark edge so they stay
 * crisp on any server icon, and the count on rolling digits. It pops in fast
 * and flat (badge spring 520/46, no bounce) and shrinks away quicker. Badges
 * are seen all day, so nothing here bounces.
 *
 * Render it unconditionally: it shows itself when count > 0, which is what
 * lets it animate in and out.
 */
import { computed } from 'vue'
import RollingNumber from './RollingNumber.vue'
import { springAnimate, tweenAnimate } from '@/motion/dom'
import { PALETTE } from '@/motion/springs'

const props = defineProps<{ count: number; muted?: boolean; ring?: string; label?: string; cap?: number }>()
/** Past the cap the badge says "99+" and stops rolling digits. */
const capped = computed(() => props.cap !== undefined && props.count > props.cap)

const onEnter = (el: Element, done: () => void) => {
  springAnimate(el, [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.badge)
    .finished.then(done, done)
}
const onLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.5)', opacity: 0 }],
    { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}
</script>

<template>
  <Transition :css="false" @enter="onEnter" @leave="onLeave">
    <span
      v-if="props.count > 0"
      class="ub blurs"
      :class="{ muted: props.muted, wide: props.count > 9 || capped }"
      :style="props.ring ? { boxShadow: `0 0 0 2px ${props.ring}` } : undefined"
      :aria-label="props.label"
    ><template v-if="capped">{{ props.cap }}+</template><RollingNumber v-else :value="props.count" /></span>
  </Transition>
</template>

<style scoped>
.ub {
  min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
  border-radius: var(--edge-pill);
  background: var(--badge-bg);
  -webkit-backdrop-filter: blur(6px) saturate(1.4);
  backdrop-filter: blur(6px) saturate(1.4);
  color: var(--badge-ink);
  font-size: 10.5px; font-weight: 800;
  -webkit-text-stroke: .35px var(--badge-edge);
  paint-order: stroke fill;
}
.ub.muted { background: var(--text-3); opacity: .6; }
</style>
