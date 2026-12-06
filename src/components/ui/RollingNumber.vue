<script setup lang="ts">
/**
 * A number whose digits roll to a new value (owner-approved on reactions,
 * the unread badge and slider values: spring 200/20, mass 0.4 per digit).
 * Wheels are keyed by place value from the right, so 9 → 10 adds a tens
 * wheel that rolls up from 0 while the units wheel rolls 9 → 0.
 */
import { computed, ref, onMounted } from 'vue'
import RollingDigit from './RollingDigit.vue'
import { digitTargets } from '@/motion/lists'
import type { Spring } from '@/motion/springs'

const props = defineProps<{ value: number; spring?: Spring }>()
const digits = computed(() => digitTargets(props.value))
const label = computed(() => digits.value.join(''))
// The first render sits still; only later changes roll.
const settled = ref(false)
onMounted(() => { settled.value = true })
</script>

<template>
  <!-- Screen readers read the value as text; the wheels are only drawn. -->
  <span class="rn">
    <span class="sr-only">{{ label }}</span>
    <span class="rn-wheels" aria-hidden="true">
      <RollingDigit
        v-for="(d, i) in digits"
        :key="digits.length - 1 - i"
        :digit="d"
        :spring="spring"
        :still="!settled"
      />
    </span>
  </span>
</template>

<style scoped>
.rn { position: relative; display: inline-flex; font-variant-numeric: tabular-nums; line-height: 1; }
.rn-wheels { display: inline-flex; }
</style>
