<script setup lang="ts">
import { ref } from 'vue'
import ModalBase from './ModalBase.vue'
import { BAN_REASON_MAX } from '@/composables/selfRemoval'
import { useBusyFocus } from '@/composables/busyFocus'

const props = defineProps<{
  name:       string
  serverName: string
  /** Disables both buttons while the request is in flight. */
  busy?:      boolean
  /** Why it did not work. The dialog stays, with what was typed. */
  error?:     string
}>()
const emit = defineEmits<{ confirm: [payload: { reason: string }]; close: [] }>()

const reason = ref('')
const confirmBtn = ref<HTMLButtonElement | null>(null)
useBusyFocus(() => props.busy, confirmBtn)

// Destructive, so Cancel holds focus: Enter out of habit must not kick anyone
// (same rule as ConfirmModal). The reason goes to the person, in the message the
// server sends them, so the dialog says so before anything is written.
</script>

<template>
  <ModalBase width="440px" :z="1100" @close="emit('close')">
    <div class="km-modal">
      <div class="km-header">
        <h2 class="km-title">Kick {{ name }} from {{ serverName }}</h2>
      </div>
      <div class="km-body">
        <p class="km-message">They will be able to rejoin again with a new invite.</p>
        <label class="km-label" for="km-reason">Reason <span class="km-opt">(optional)</span></label>
        <textarea
          id="km-reason" v-model="reason" class="km-field" rows="3"
          :maxlength="BAN_REASON_MAX" :disabled="busy" aria-describedby="km-told"
        />
        <div class="km-count">{{ reason.length }}/{{ BAN_REASON_MAX }}</div>
        <p id="km-told" class="km-told">They get a message from {{ serverName }} with your name and this reason.</p>
        <p v-if="error" class="km-error" role="alert">{{ error }}</p>
      </div>
      <div class="km-footer">
        <button autofocus class="km-cancel" :disabled="busy" @click="emit('close')">Cancel</button>
        <button ref="confirmBtn" class="km-confirm" :disabled="busy" @click="emit('confirm', { reason })">{{ busy ? 'Working…' : 'Kick' }}</button>
      </div>
    </div>
  </ModalBase>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }

/* Scrolls as one when the screen is short (a phone on its side), so Cancel and
   Kick can always be reached. */
.km-modal { min-height: 0; overflow-y: auto; display: flex; flex-direction: column; font-family: var(--font-ui); }
.km-header { padding: 20px 20px 0; }
.km-title  { font-size: 18px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.km-body   { padding: 16px 20px; }
.km-message { font-size: 14px; color: var(--text-2); line-height: 1.5; margin-bottom: 16px; }
.km-label { display: block; font-size: 13px; font-weight: 600; color: var(--text-1); margin-bottom: 6px; }
.km-opt { font-weight: 500; color: var(--text-3); }
.km-field {
  width: 100%; background: var(--bg-input); border: 1px solid transparent; border-radius: var(--edge-sm);
  padding: 8px 10px; font-size: 14px; line-height: 1.5; color: var(--text-strong); outline: none;
  font-family: inherit; resize: vertical; min-height: 76px; transition: border-color var(--dur-1) var(--ease-out);
}
.km-field:focus { border-color: var(--accent); }
.km-count { font-size: 12px; color: var(--text-3); text-align: right; margin-top: 4px; }
.km-told { font-size: 13px; color: var(--text-3); line-height: 1.5; margin-top: 6px; overflow-wrap: anywhere; }
.km-error { font-size: 13px; color: var(--danger-text); line-height: 1.5; margin-top: 10px; overflow-wrap: anywhere; }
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
/* 16px: below it, iOS zooms the page into the field. */
@media (max-width: 768px) { .km-field { font-size: 16px; } }
</style>
