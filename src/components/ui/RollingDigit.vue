<script setup lang="ts">
/**
 * One wheel of a RollingNumber: a 0–9 column that springs to its digit,
 * passing through the digits between. A wheel that appears while the number
 * grows starts at 0 and rolls up; on first render it sits still.
 */
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { createSpring, type SpringHandle } from '@/motion/spring'
import { PALETTE, type Spring } from '@/motion/springs'

const props = defineProps<{ digit: number; spring?: Spring; still?: boolean }>()
const strip = ref<HTMLElement | null>(null)
let sp: SpringHandle | null = null

onMounted(() => {
  sp = createSpring(props.spring ?? PALETTE.digit, v => {
    if (strip.value) strip.value.style.transform = `translateY(${-(v as number) * 10}%)`
  }, props.still ? props.digit : 0, { restDelta: 0.002 })
  // A spring does not draw its starting value: a still wheel must be placed
  // at once, or it shows 0 until the number changes.
  if (props.still) sp.jump(props.digit)
  else void sp.to(props.digit)
})
watch(() => props.digit, d => { void sp?.to(d) })
onBeforeUnmount(() => sp?.stop())
</script>

<template>
  <span class="rd" aria-hidden="true"><span ref="strip" class="rd-strip"><span v-for="n in 10" :key="n">{{ n - 1 }}</span></span></span>
</template>

<style scoped>
.rd { display: inline-block; height: 1em; overflow: hidden; line-height: 1; }
.rd-strip { display: flex; flex-direction: column; will-change: transform; }
.rd-strip > span { display: block; height: 1em; text-align: center; }
</style>
