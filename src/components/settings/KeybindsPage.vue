<script setup lang="ts">
/**
 * Settings › Keybinds. The keys a person chooses for mute and deafen, why one
 * does nothing when it cannot work, and the shortcuts built into the app.
 *
 * Recording lives in keybindEditor; this is what it looks like.
 */
import { computed, onMounted, onBeforeUnmount } from 'vue'
import SwapText from '@/components/ui/SwapText.vue'
import { createKeybindEditor } from '@/composables/keybindEditor'
import { KEYBIND_ACTIONS, chordLabels, type KeybindAction } from '@/composables/keybinds'
import { keybindView, loadKeybinds } from '@/composables/useKeybinds'

const editor = createKeybindEditor(window)
const { recording, errors, begin, cancel, clear, problem } = editor
onMounted(loadKeybinds)
onBeforeUnmount(editor.dispose)

const chord = (id: KeybindAction) => {
  const c = keybindView.binds[id]
  return c ? chordLabels(c) : null
}

const toggle = (id: KeybindAction, e: MouseEvent) => {
  if (recording.value === id) { cancel(); return }
  // Focused, so that clicking anywhere else ends the recording.
  ;(e.currentTarget as HTMLElement).focus()
  begin(id)
}
const remove = (id: KeybindAction, e: MouseEvent) => {
  // The Clear button is about to go; keep the keyboard on this row.
  ;(e.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>('.kbp-record')?.focus()
  void clear(id)
}

const prompt = computed(() => (
  keybindView.mouse ? 'Press a key or a mouse side button. Esc cancels.' : 'Press a key. Esc cancels.'))

/** Where a chosen key works depends on how Skycord is running. */
const where = computed(() => {
  if (keybindView.mode === 'tab') {
    return 'These work only while this tab is focused. The desktop app can use keys from anywhere, including games.'
  }
  if (keybindView.mode === 'old-app') {
    return 'These work only while Skycord is the window in front. Update the desktop app to use keys from games and other apps; you will set them again there.'
  }
  if (!keybindView.mouse) {
    return "These work anywhere while Skycord is open. Other programs stop receiving that key while it is. Mouse buttons can't be used on this system, and on Wayland your desktop may ask first."
  }
  return 'These work anywhere: with Skycord in the background, minimised or in the tray, and in games. The key still reaches whatever you are using, and a mouse side button still goes Back or Forward in other apps. While a game or window that runs as administrator is in front, Windows may hide your keys from Skycord.'
})

// Kept beside useShortcuts by convention: a binding changed there and not here
// makes this list wrong.
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'
const BUILT_IN: { keys: string[]; label: string }[] = [
  { keys: [MOD, 'K'],          label: 'Quick switcher' },
  { keys: [MOD, 'Shift', 'M'], label: 'Toggle mute' },
  { keys: [MOD, 'Shift', 'D'], label: 'Toggle deafen' },
  { keys: ['Alt', '↑'],        label: 'Previous channel' },
  { keys: ['Alt', '↓'],        label: 'Next channel' },
  { keys: ['Esc'],             label: 'Close what is open' },
]
</script>

<template>
  <h2 class="st-section kbp-first">Your keybinds</h2>
  <p class="st-hint">Switch your microphone or your sound with one key. Nothing is set until you record one.</p>
  <div class="st-card">
    <div v-for="a in KEYBIND_ACTIONS" :key="a.id" class="st-field kbp-row" :class="{ 'kbp-on': recording === a.id }">
      <div class="st-field-left">
        <span class="st-field-label">{{ a.label }}</span>
        <div class="kbp-value" aria-live="polite">
          <span v-if="recording === a.id" key="prompt" class="kbp-in kbp-prompt">{{ prompt }}</span>
          <span v-else-if="chord(a.id)" :key="chord(a.id)!.join('+')" class="kbp-in kbp-keys">
            <template v-for="(k, i) in chord(a.id)!" :key="k">
              <span v-if="i" class="kbp-plus">+</span><kbd class="kbp-key">{{ k }}</kbd>
            </template>
          </span>
          <span v-else key="none" class="kbp-in kbp-none">Not set</span>
        </div>
        <p v-if="errors[a.id]" :key="errors[a.id]" class="kbp-in kbp-error" role="alert">{{ errors[a.id] }}</p>
        <div role="status">
          <p v-if="!errors[a.id] && recording !== a.id && problem(a.id)" class="kbp-in kbp-warn">{{ problem(a.id) }}</p>
        </div>
      </div>
      <div class="st-actions">
        <button
          type="button" class="st-btn st-btn--sm st-btn--outline kbp-record"
          :aria-label="recording === a.id ? `Cancel recording for ${a.label}` : chord(a.id) ? `Change the keybind for ${a.label}` : `Record a keybind for ${a.label}`"
          @click="toggle(a.id, $event)"
          @blur="recording === a.id && cancel()"
        >
          <SwapText :text="recording === a.id ? 'Cancel' : chord(a.id) ? 'Change' : 'Record'" />
        </button>
        <button
          v-if="chord(a.id) && recording !== a.id"
          type="button" class="st-btn st-btn--sm"
          :aria-label="`Clear the keybind for ${a.label}`"
          @click="remove(a.id, $event)"
        >Clear</button>
      </div>
    </div>
  </div>
  <p class="st-hint kbp-where">{{ where }}</p>

  <h2 class="st-section">Built into Skycord</h2>
  <p class="st-hint">These work while Skycord is focused and can't be changed. A keybind of yours on the same keys takes their place.</p>
  <div class="st-card">
    <div v-for="k in BUILT_IN" :key="k.label" class="st-field kbp-built">
      <span class="kbp-built-label">{{ k.label }}</span>
      <span class="kbp-keys">
        <template v-for="(key, i) in k.keys" :key="key">
          <span v-if="i" class="kbp-plus">+</span><kbd class="kbp-key">{{ key }}</kbd>
        </template>
      </span>
    </div>
  </div>
</template>

<style scoped>
.kbp-first { margin-top: 0; }
.kbp-row { transition: background var(--dur-1) var(--ease-out); }
/* The row that is listening is filled, not outlined. */
.kbp-on { background: rgba(var(--accent-rgb), .08); }

.kbp-value { display: flex; align-items: center; min-height: 26px; font-size: 15px; line-height: 1.4; }
.kbp-none { color: var(--text-3); }
.kbp-prompt { color: var(--accent-text); }
.kbp-keys { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.kbp-key {
  font-family: var(--font-ui); font-size: 12px; font-weight: 600; line-height: 1;
  color: var(--text-1); background: var(--bg-input);
  border: 1px solid var(--border);
  border-bottom-width: 2px;
  border-radius: var(--edge-sm); padding: 6px 8px; min-width: 24px; text-align: center;
}
.kbp-plus { font-size: 11px; color: var(--text-faint); }
.kbp-error, .kbp-warn { margin: 6px 0 0; font-size: 13px; line-height: 1.45; max-width: 52ch; }
.kbp-error { color: var(--danger-text); }
.kbp-warn { color: var(--warning-text); }
/* Wide enough for the longest label, so the row does not shift as it changes. */
.kbp-record { min-width: 76px; }

.kbp-where { margin: 10px 0 0; }

.kbp-built { padding-top: 12px; padding-bottom: 12px; }
.kbp-built-label { font-size: 14px; color: var(--text-1); }

/* Comes into focus where it stands: no travel on a keyboard surface. The blur
   token is 0 when blur is turned off. */
.kbp-in { animation: kbp-in var(--dur-2) var(--ease-out); }
@keyframes kbp-in { from { opacity: 0; filter: blur(var(--blur-pop)); } }
@media (prefers-reduced-motion: reduce) { .kbp-in { animation: none; } }
</style>
