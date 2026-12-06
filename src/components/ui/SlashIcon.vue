<script setup lang="ts">
/**
 * One icon with a slash that draws across it when the thing is off
 * (owner-approved V-01: mute, deafen, camera). The slash draws in over
 * --dur-2 and erases quicker on --dur-exit, so muting reads as a single
 * stroke through the same microphone rather than a different icon popping in.
 */
import type { Component } from 'vue'

withDefaults(defineProps<{ icon: Component; off: boolean; size?: number; strokeWidth?: number }>(), { size: 16, strokeWidth: 1.5 })
</script>

<template>
  <span class="si" :class="{ off }">
    <component :is="icon" :size="size" :stroke-width="strokeWidth" />
    <svg class="si-slash" :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      :stroke-width="strokeWidth * 1.4" stroke-linecap="round" aria-hidden="true">
      <path class="slash" d="M3.5 3.5 21.5 21.5" />
    </svg>
  </span>
</template>

<style scoped>
.si { position: relative; display: inline-flex; }
.si-slash { position: absolute; inset: 0; pointer-events: none; }
.slash {
  stroke-dasharray: 26; stroke-dashoffset: 26;
  transition: stroke-dashoffset var(--dur-exit) var(--ease-in);
}
.si.off .slash {
  stroke-dashoffset: 0;
  transition: stroke-dashoffset var(--dur-2) var(--ease-out);
}
</style>
