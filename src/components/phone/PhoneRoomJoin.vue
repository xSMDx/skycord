<script setup lang="ts">
/**
 * The button of a room in the Voice tab: Join, "Joining" while its server
 * opens, or Return for the room you are in. 44px to hit, a 32px pill to see.
 * `quiet`: the calmer pill of an empty room's row.
 */
import SwapText from '@/components/ui/SwapText.vue'
import { joinLabel } from '@/composables/phoneTabs'

const props = defineProps<{ live: boolean; joining: boolean; name: string; server: string; quiet?: boolean }>()
const emit = defineEmits<{ join: []; return: [] }>()
</script>

<template>
  <button
    v-press type="button" class="pvt-join" :class="{ q: props.quiet, live: props.live }"
    :aria-label="joinLabel(props, props.name, props.server)"
    @click="props.live ? emit('return') : emit('join')"
  ><span class="pvt-pill"><template v-if="props.live">Return</template><SwapText v-else :text="props.joining ? 'Joining' : 'Join'" /></span></button>
</template>

<style scoped>
/* The app's press veil fills the whole box, which would flash a rectangle
   around the pill: it goes on the pill instead. */
.pvt-join {
  flex: none; display: flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 44px; margin: 0; padding: 0 8px; border: 0;
  background: none; color: inherit; font: inherit;
  -webkit-tap-highlight-color: transparent;
}
.pvt-join:active { box-shadow: none; }
.pvt-join:active .pvt-pill { box-shadow: inset 0 0 0 100vmax var(--press-veil); }
.pvt-pill {
  display: flex; align-items: center; justify-content: center;
  min-height: 32px; padding: 0 14px; border-radius: var(--edge-pill);
  background: var(--accent); color: var(--text-on-accent); font-size: 14px; font-weight: 600;
}
.pvt-join.q .pvt-pill { background: var(--active-bg); color: var(--text-1); }
.pvt-join.live .pvt-pill { background: var(--active-bg); color: var(--green-text); }
</style>
