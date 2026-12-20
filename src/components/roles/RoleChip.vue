<script setup lang="ts">
import { computed } from 'vue'
import { X } from 'lucide-vue-next'

/**
 * A role as a small pill: a colour dot and the name.
 *
 * The dot binds `backgroundColor` and nothing else, and only for a six digit
 * hex. A colour comes off the wire, so anything that is not a plain hex gets
 * no dot colour rather than being handed to the style. Never the `background`
 * shorthand: it would reset the image and position longhands as well.
 *
 * `removable` adds a real button that emits `remove` (the Members page).
 */
const props = defineProps<{ name: string; color: string | null; removable?: boolean }>()
defineEmits<{ remove: [] }>()

const HEX = /^#[0-9a-f]{6}$/i
const dotStyle = computed(() =>
  props.color && HEX.test(props.color) ? { backgroundColor: props.color } : undefined)
</script>

<template>
  <span class="rc">
    <span class="rc-dot" :style="dotStyle" />
    <span class="rc-name">{{ name }}</span>
    <button v-if="removable" type="button" class="rc-x" :aria-label="`Remove ${name}`" @click="$emit('remove')">
      <X :size="12" :stroke-width="2.5" />
    </button>
  </span>
</template>

<style scoped>
button { border: none; background-color: transparent; color: inherit; font: inherit; }
.rc {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%;
  padding: 3px 8px; border-radius: var(--edge-sm);
  background-color: var(--hover-strong);
  font-size: 12px; line-height: 1.3; color: var(--text-1);
}
.rc-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; background-color: var(--text-faint); }
.rc-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rc-x { display: flex; align-items: center; padding: 1px; border-radius: 50%; cursor: pointer; color: var(--text-2); flex: none; }
.rc-x:hover { color: var(--text-1); background-color: var(--hover-strong); }
</style>
