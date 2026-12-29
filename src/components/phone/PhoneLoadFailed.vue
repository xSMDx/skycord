<script setup lang="ts">
/**
 * In the Servers and Voice tabs when the list of your servers did not come:
 * what happened, and a way to ask again.
 */
import { ref, watch } from 'vue'
import SwapText from '@/components/ui/SwapText.vue'

const props = defineProps<{ retrying?: boolean }>()
const emit = defineEmits<{ retry: [] }>()

/** Said aloud when a try has failed again: nothing on screen is new then. */
const said = ref('')
watch(() => props.retrying, on => { said.value = on ? '' : 'Could not load your servers' })
</script>

<template>
  <div class="plf">
    <h3 class="plf-title">Could not load your servers</h3>
    <button v-press type="button" class="plf-again" @click="emit('retry')"><SwapText :text="props.retrying ? 'Trying again…' : 'Try again'" /></button>
    <p class="sr-only" role="status">{{ said }}</p>
  </div>
</template>

<style scoped>
.plf-title { margin: 0 0 18px; font-size: 18px; font-weight: 700; color: var(--text-strong); }
.plf-again {
  display: flex; align-items: center; justify-content: center;
  width: 100%; min-height: 46px; padding: 8px 18px; border: 0; border-radius: var(--edge-lg);
  background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 15px; font-weight: 600;
  -webkit-tap-highlight-color: transparent;
}
</style>
