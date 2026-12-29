<script setup lang="ts">
/**
 * "Join with an invite": one field for a link or a code. What it finds goes to
 * the parent, which shows the invite card with its own errors.
 */
import { ref } from 'vue'
import EditFieldModal from './EditFieldModal.vue'
import { inviteCode } from '@/composables/inviteCode'

const emit = defineEmits<{ close: []; code: [code: string] }>()

const text = ref('')
const error = ref('')
const next = () => {
  const code = inviteCode(text.value)
  if (code) emit('code', code)
  else error.value = 'That does not look like an invite link'
}
</script>

<template>
  <EditFieldModal title="Join with an invite" done-label="Next" @close="emit('close')" @done="next">
    <div>
      <label class="efm-field-label" for="ji-link">Invite link</label>
      <input
        id="ji-link" v-model="text" class="efm-input ji-input" type="text" autofocus
        autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"
        :aria-invalid="!!error" :aria-describedby="error ? 'ji-error' : undefined"
        @input="error = ''" @keydown.enter.prevent="next"
      >
      <p v-if="error" id="ji-error" class="efm-err" role="alert">{{ error }}</p>
    </div>
  </EditFieldModal>
</template>

<style scoped>
/* 16px, or a phone zooms in on the field; 44px to hit. The element in the
   selector outranks the dialog's own field rule. */
input.ji-input.ji-input { min-height: 44px; font-size: 16px; }
</style>
