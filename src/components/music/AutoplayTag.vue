<script setup lang="ts">
/**
 * Stands where a song's adder is named, for one nobody added: Autoplay chose
 * it. The place it is in sets the type; this is the mark and the word.
 */
import { Infinity as InfinityMark } from 'lucide-vue-next'

withDefaults(defineProps<{ size?: number }>(), { size: 14 })
</script>

<template>
  <span class="aptag"><InfinityMark class="aptag-mark" :size="size" :stroke-width="2.25" aria-hidden="true" /><span>Autoplay</span></span>
</template>

<style scoped>
/* :where keeps these weaker than the class the place gives it. */
:where(.aptag) { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.aptag-mark { flex: none; color: var(--accent-text); }
</style>
