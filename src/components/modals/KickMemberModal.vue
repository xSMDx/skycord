<script setup lang="ts">
import { ref, onMounted } from 'vue'
import ModalBase from './ModalBase.vue'

defineProps<{
  name:       string
  serverName: string
  /** Disables both buttons while the request is in flight. */
  busy?:      boolean
}>()
const emit = defineEmits<{ confirm: []; close: [] }>()

// Destructive, so Cancel holds focus: Enter out of habit must not kick anyone
// (same rule as ConfirmModal). No reason field: Skycord has no audit log to
// keep it in yet, and a field whose text goes nowhere would mislead.
const cancelBtn = ref<HTMLButtonElement | null>(null)
onMounted(() => cancelBtn.value?.focus())
</script>

<template>
  <ModalBase width="440px" @close="emit('close')">
    <div class="km-modal">
      <div class="km-header">
        <h2 class="km-title">Kick {{ name }} from {{ serverName }}</h2>
      </div>
      <div class="km-body">
        <p class="km-message">They will be able to rejoin again with a new invite.</p>
      </div>
      <div class="km-footer">
        <button ref="cancelBtn" class="km-cancel" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="km-confirm" :disabled="busy" @click="emit('confirm')">{{ busy ? 'Working…' : 'Kick' }}</button>
      </div>
    </div>
  </ModalBase>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }

.km-modal { display: flex; flex-direction: column; font-family: var(--font-ui); }
.km-header { padding: 20px 20px 0; }
.km-title  { font-size: 18px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.km-body   { padding: 16px 20px; }
.km-message { font-size: 14px; color: var(--text-2); line-height: 1.5; }
.km-footer {
  display: flex; justify-content: flex-end; gap: 10px;
  padding: 16px 20px; border-top: 1px solid var(--divider);
}
.km-cancel, .km-confirm {
  min-height: 44px; padding: 10px 16px; border-radius: var(--edge-md);
  font-size: 14px; font-weight: 600;
}
.km-cancel { color: var(--text-1); transition: background var(--dur-1) var(--ease-out); }
.km-cancel:hover:not(:disabled) { background: var(--hover); }
.km-confirm { background: var(--danger); color: var(--text-on-danger); transition: background var(--dur-1) var(--ease-out); }
.km-confirm:hover:not(:disabled) { background: var(--danger-hover); color: var(--text-on-danger-hover); }
.km-cancel:disabled, .km-confirm:disabled { opacity: .5; cursor: not-allowed; }
</style>
