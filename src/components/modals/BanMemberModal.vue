<script setup lang="ts">
import { ref } from 'vue'
import ModalBase from './ModalBase.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import { BAN_DELETE_OPTIONS, BAN_REASON_MAX } from '@/composables/selfRemoval'
import { useBusyFocus } from '@/composables/busyFocus'

const props = defineProps<{
  name:  string
  serverName: string
  /** Disables the form while the request is in flight. */
  busy?: boolean
  /** Why it did not work. The dialog stays, with what was typed. */
  error?: string
}>()
const emit = defineEmits<{
  confirm: [payload: { reason: string; deleteMessageSeconds: number }]
  close:   []
}>()

const deleteMessageSeconds = ref(0)
const reason = ref('')
const confirmBtn = ref<HTMLButtonElement | null>(null)
useBusyFocus(() => props.busy, confirmBtn)
const windows = BAN_DELETE_OPTIONS.map(o => ({ value: o.seconds, label: o.label }))

// Destructive, so Cancel holds focus (see ConfirmModal for the reasoning).

const submit = () => emit('confirm', { reason: reason.value, deleteMessageSeconds: deleteMessageSeconds.value })
</script>

<template>
  <ModalBase width="440px" :z="1100" @close="emit('close')">
    <div class="bm-modal">
      <div class="bm-header">
        <h2 class="bm-title">Ban {{ name }}</h2>
      </div>
      <div class="bm-body">
        <p class="bm-message">They won't be able to rejoin unless the ban is lifted.</p>

        <label class="bm-label" for="bm-delete">Delete message history</label>
        <AppSelect id="bm-delete" v-model="deleteMessageSeconds" class="bm-field bm-select" :options="windows" :disabled="busy" aria-label="Delete message history" />

        <label class="bm-label bm-label-gap" for="bm-reason">Reason for ban <span class="bm-opt">(optional)</span></label>
        <textarea
          id="bm-reason" v-model="reason" class="bm-field bm-reason" rows="3"
          :maxlength="BAN_REASON_MAX" :disabled="busy" aria-describedby="bm-told"
        />
        <div class="bm-count">{{ reason.length }}/{{ BAN_REASON_MAX }}</div>
        <p id="bm-told" class="bm-told">They get a message from {{ serverName }} with your name and this reason.</p>
        <p v-if="error" class="bm-error" role="alert">{{ error }}</p>
      </div>
      <div class="bm-footer">
        <button autofocus class="bm-cancel" :disabled="busy" @click="emit('close')">Cancel</button>
        <button ref="confirmBtn" class="bm-confirm" :disabled="busy" @click="submit">{{ busy ? 'Working…' : 'Ban' }}</button>
      </div>
    </div>
  </ModalBase>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }

/* Scrolls as one when the screen is short (a phone on its side), so Cancel and
   Ban can always be reached. */
.bm-modal { min-height: 0; overflow-y: auto; display: flex; flex-direction: column; font-family: var(--font-ui); }
.bm-header { padding: 20px 20px 0; }
.bm-title  { font-size: 18px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.bm-body   { padding: 16px 20px; display: flex; flex-direction: column; }
.bm-message { font-size: 14px; color: var(--text-2); line-height: 1.5; margin-bottom: 16px; }
.bm-label {
  font-size: 13px; font-weight: 600; color: var(--text-1); margin-bottom: 6px;
}
.bm-label-gap { margin-top: 14px; }
.bm-opt { font-weight: 500; color: var(--text-3); }
.bm-told { font-size: 13px; color: var(--text-3); line-height: 1.5; margin-top: 6px; overflow-wrap: anywhere; }
.bm-field {
  width: 100%; background: var(--bg-input); border: 1px solid transparent; border-radius: var(--edge-sm);
  padding: 8px 10px; font-size: 14px; color: var(--text-strong); outline: none;
  font-family: inherit; transition: border-color var(--dur-1) var(--ease-out);
}
.bm-field:focus { border-color: var(--accent); }
.bm-select { min-height: 44px; }
.bm-reason { resize: vertical; min-height: 76px; }
.bm-count  { font-size: 12px; color: var(--text-3); text-align: right; margin-top: 4px; }
.bm-error { font-size: 13px; color: var(--danger-text); line-height: 1.5; margin-top: 10px; overflow-wrap: anywhere; }
.bm-footer {
  display: flex; justify-content: flex-end; gap: 10px;
  padding: 16px 20px; border-top: 1px solid var(--divider);
}
.bm-cancel, .bm-confirm {
  min-height: 44px; padding: 10px 16px; border-radius: var(--edge-md);
  font-size: 14px; font-weight: 600;
}
.bm-cancel { color: var(--text-1); transition: background var(--dur-1) var(--ease-out); }
.bm-cancel:hover:not(:disabled) { background: var(--hover); }
.bm-confirm { background: var(--danger); color: var(--text-on-danger); transition: background var(--dur-1) var(--ease-out); }
.bm-confirm:hover:not(:disabled) { background: var(--danger-hover); color: var(--text-on-danger-hover); }
.bm-cancel:disabled, .bm-confirm:disabled { opacity: .5; cursor: not-allowed; }
/* 16px: below it, iOS zooms the page into the field. */
@media (max-width: 768px) { .bm-field { font-size: 16px; } }
</style>
