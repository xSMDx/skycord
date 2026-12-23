<script setup lang="ts">
/**
 * A value's text that changes as a value (taste rule 6): its digits roll
 * through the ones between on the digit spring (200/20/0.4, as in
 * RollingNumber), and every other character stays where it is: "9:59" →
 * "10:00" keeps the colon still, "150%" → "5%" keeps the sign. A label with
 * no digits at all ("Normal" → "More") swaps letter by letter instead (S-01).
 * The first render sits still.
 *
 * Drawn only: whatever owns it says the value to screen readers (the slider's
 * input does, through aria-valuetext).
 */
import { computed, ref, onMounted } from 'vue'
import RollingDigit from './RollingDigit.vue'
import SwapText from './SwapText.vue'
import { wheelsOf } from '@/motion/slider'

const props = defineProps<{ text: string }>()
const wheels = computed(() => wheelsOf(props.text))
const word = computed(() => !wheels.value.some(w => w.digit !== null))
const settled = ref(false)
onMounted(() => { settled.value = true })
</script>

<template>
  <span class="rt" aria-hidden="true">
    <SwapText v-if="word" :text="text" />
    <template v-else>
      <template v-for="w in wheels" :key="w.key">
        <RollingDigit v-if="w.digit !== null" :digit="w.digit" :still="!settled" />
        <span v-else class="rt-c">{{ w.ch }}</span>
      </template>
    </template>
  </span>
</template>

<style scoped>
.rt { display: inline-flex; align-items: center; line-height: 1; font-variant-numeric: tabular-nums; }
/* A space is a character too ("10 min"); flex would drop it. */
.rt-c { white-space: pre; }
</style>
