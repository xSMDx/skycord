<script setup lang="ts">
/**
 * The call in a conversation's header while the keyboard is up and the bar is
 * put away: the time and whether your microphone is open. It opens the call
 * screen.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Mic, MicOff } from 'lucide-vue-next'
import { formatElapsed } from '@/composables/phoneCallRules'

const props = defineProps<{ startedAt: number | null; muted: boolean; failure?: string | null }>()
const emit = defineEmits<{ open: [] }>()

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => { clock = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => clearInterval(clock))

const time = computed(() => (props.failure ? 'Failed' : props.startedAt === null ? '…' : formatElapsed(now.value - props.startedAt)))
const label = computed(() => `Return to call, ${props.failure ?? (props.startedAt === null ? 'connecting' : time.value)}${props.muted ? ', microphone off' : ''}`)
</script>

<template>
  <button v-press="0.94" type="button" class="pcc" :class="{ failed: !!props.failure }" :aria-label="label" @click="emit('open')">
    <span class="pcc-pill">
      <component :is="props.muted ? MicOff : Mic" :size="14" aria-hidden="true" />
      <span class="pcc-time">{{ time }}</span>
    </span>
  </button>
</template>

<style scoped>
/* 44px to hit, a 28px pill to see. */
.pcc {
  flex: none; display: flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 44px; margin: 0; padding: 0 4px; border: 0; background: none; color: inherit; font: inherit;
  -webkit-tap-highlight-color: transparent;
  animation: pcc-in var(--dur-3) var(--ease-out);
}
.pcc:active { box-shadow: none; }
.pcc-pill {
  display: flex; align-items: center; gap: 5px; min-height: 28px; padding: 0 9px; border-radius: var(--edge-pill);
  background: rgba(var(--green-rgb), .16); color: var(--green-text);
}
.pcc:active .pcc-pill { box-shadow: inset 0 0 0 100vmax var(--press-veil); }
.pcc.failed .pcc-pill { background: var(--danger-hover); color: var(--text-on-danger-hover); }
.pcc-time { font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
@keyframes pcc-in { from { opacity: 0; } }
/* And out again as the bar comes back. */
.pcc-fade-leave-active { transition: opacity var(--dur-exit) var(--ease-in); pointer-events: none; }
.pcc-fade-leave-to { opacity: 0; }
</style>
