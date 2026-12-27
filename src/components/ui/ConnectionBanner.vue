<script setup lang="ts">
/**
 * Connection status strip.
 *
 * The socket has tracked `connected` since it was written, but nothing ever
 * showed it — so losing the connection was completely silent. Messages simply
 * stopped arriving and the app looked idle rather than broken.
 *
 * Deliberately NOT a permanent "Connected" badge. A healthy connection is the
 * expected state, and a green light that's always on becomes furniture people
 * stop seeing — which then makes its absence just as invisible. So: silent when
 * healthy, visible when it isn't, and a brief confirmation on recovery so the
 * disappearance is explained rather than just happening.
 *
 * The app's own instance (no `row`) follows the connection. A phone puts a
 * `row` under each head, which only draws what that one says.
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { Wifi, WifiOff, LoaderCircle } from 'lucide-vue-next'
import { useSocket } from '@/composables/useSocket'
import { connInRows, connNote } from '@/composables/useConnectionStrip'

const props = defineProps<{ row?: boolean }>()

const { connState, retry } = useSocket()

/** Shown briefly after recovery, then hidden again. */
const justReconnected = ref(false)
let recoverTimer: ReturnType<typeof setTimeout> | null = null

if (!props.row) watch(connState, (now, was) => {
  // Only celebrate an actual recovery — not the first connect on page load,
  // where there was nothing to recover from and a flash would be noise.
  if (now === 'connected' && (was === 'connecting' || was === 'offline')) {
    justReconnected.value = true
    if (recoverTimer) clearTimeout(recoverTimer)
    recoverTimer = setTimeout(() => { justReconnected.value = false }, 2200)
  }
  if (now !== 'connected') justReconnected.value = false
})

const visible = computed(() => connState.value !== 'connected' || justReconnected.value)

/*
 * Reserve space for the strip instead of floating it over the app.
 *
 * Overlaying looked fine until it covered the chat header's back button — a
 * status message that hides navigation is worse than no status message. So the
 * app shrinks by exactly the strip's height while it's up.
 *
 * Measured rather than hard-coded, because the safe-area inset makes the height
 * device-dependent: 28px in a browser tab, more on a notched phone.
 */
const el = ref<HTMLElement | null>(null)
const setOffset = (px: number) =>
  document.documentElement.style.setProperty('--conn-h', `${px}px`)

if (!props.row) {
  watch([visible, connInRows], async ([v]) => {
    // A row is in the flow: nothing at the top has to step down for it.
    if (!v || connInRows.value) { setOffset(0); return }
    await nextTick()
    setOffset(el.value?.offsetHeight ?? 28)
  }, { immediate: true })

  watch([visible, connState, justReconnected], () => {
    connNote.value = !visible.value ? null
      : justReconnected.value ? { tone: 'ok', text: 'Back online' }
      : connState.value === 'connecting' ? { tone: 'wait', text: 'Reconnecting…' }
      : { tone: 'bad', text: 'Can’t reach Skycord' }
  }, { immediate: true })

  onBeforeUnmount(() => { setOffset(0); connNote.value = null })
}
</script>

<template>
  <!-- Not the one in use: gone at once, so the two are never up together. -->
  <div v-if="row ? connInRows : !connInRows" class="cb-slot" :class="{ row }">
    <Transition name="cb">
      <div v-if="connNote" ref="el" class="cb" :class="connNote.tone" :role="row ? undefined : 'status'" :aria-live="row ? undefined : 'polite'">
        <LoaderCircle v-if="connNote.tone === 'wait'" class="cb-ico cb-spin" :size="14" :stroke-width="2.25" />
        <WifiOff      v-else-if="connNote.tone === 'bad'" class="cb-ico" :size="14" :stroke-width="2.25" />
        <Wifi         v-else class="cb-ico" :size="14" :stroke-width="2.25" />

        <span class="cb-text">{{ connNote.text }}</span>

        <!-- Only when nothing is retrying on its own — offering "Try again"
             mid-retry would just interrupt a reconnect already in progress. -->
        <button v-if="connNote.tone === 'bad'" class="cb-retry" @click="retry">Try again</button>
      </div>
    </Transition>
  </div>
  <!-- The rows come and go with their screens, so the news is told from here. -->
  <span v-if="!row && connInRows" class="sr-only" role="status">{{ connNote?.text }}</span>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }

/* Pinned above everything, including modals — the connection being down is
   more important than whatever is open, and it must not be coverable.
   Safe-area inset so it clears the notch when installed. */
.cb {
  position: fixed; top: 0; left: 0; right: 0; z-index: 10000;
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: calc(6px + env(safe-area-inset-top)) 12px 6px;
  font-size: 12.5px; font-weight: 600; letter-spacing: .01em;
  /* No colour here: each of the three tones sets its own, because each fill
     needs its own measured foreground. The tones are exhaustive - view.tone
     is always wait, bad or ok - so nothing renders without one. */
}
.cb.wait { background: var(--warning-deep); color: var(--text-on-warning-deep); }
.cb.bad  { background: var(--danger-hover); color: var(--text-on-danger-hover); }
.cb.ok   { background: var(--green-deep); color: var(--text-on-green-deep); }

.cb-ico  { flex-shrink: 0; }
.cb-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.cb-retry {
  margin-left: 4px; padding: 4px 10px; border-radius: var(--edge-pill);
  background: rgba(255,255,255,.18); font-size: 12px; font-weight: 700;
  /* 44px would dwarf a 30px-tall strip; the surrounding bar is a large target
     already and this sits alone, so a smaller pill is legitimate here. */
  min-height: 26px;
}
.cb-retry:active { background: rgba(255,255,255,.3); }

.cb-spin { animation: spin 1s linear infinite; }

/* The app's own box adds nothing to the page. */
.cb-slot { display: contents; }
/* A row under a phone's head: it pushes what is below, and slides out of sight
   inside itself. The head above it has the status bar's inset. */
.cb-slot.row { display: block; flex-shrink: 0; overflow: hidden; }
.row .cb { position: static; padding: 6px 12px; }
.row .cb-text { white-space: normal; }
.row .cb.bad { min-height: 44px; }
/* The pill stays 26px; the finger gets the row's 44. */
.row .cb-retry { position: relative; }
.row .cb-retry::after { content: ''; position: absolute; top: -9px; right: -6px; bottom: -9px; left: -6px; }

/* Slides from the top edge and leaves the same way, so it reads as one object
   coming and going rather than two unrelated events. */
.cb-enter-active { transition: transform var(--dur-3) var(--ease-out), opacity var(--dur-3) var(--ease-out); }
.cb-leave-active { transition: transform var(--dur-exit) var(--ease-in), opacity var(--dur-exit) var(--ease-in); }
.cb-enter-from, .cb-leave-to { transform: translateY(-100%); opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  .cb-enter-active, .cb-leave-active { transition: opacity var(--dur-3) var(--ease-out); }
  .cb-enter-from, .cb-leave-to { transform: none; }
  .cb-spin { animation: none; }
}
</style>
