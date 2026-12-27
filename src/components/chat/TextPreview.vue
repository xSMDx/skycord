<script setup lang="ts">
/**
 * The text of an uploaded file, under its name. The first lines came with the
 * message, so the box has its height from the start; "Show more" fetches up to
 * 100 KB once and shows it in a box that scrolls. Drawn as text only, and
 * cleaned first, because the bytes are the uploader's.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { PREVIEW_LIMIT, cleanPreviewText, decodePreview, hasMoreText } from '@/utils/attachments'

const props = defineProps<{ url: string; size: number; snippet: string | null }>()

const first = computed(() => cleanPreviewText(props.snippet ?? ''))
const full = ref<string | null>(null)
const open = ref(false)
const busy = ref(false)
/** The file turned out not to be text: there is nothing to offer. */
const binary = ref(false)
const stop = new AbortController()
onBeforeUnmount(() => stop.abort())

const offered = computed(() => !binary.value && props.size > 0 && (!first.value || hasMoreText(first.value, props.size)))
const label = computed(() => (open.value ? 'Show less' : first.value ? 'Show more' : 'Show preview'))

const load = async (): Promise<void> => {
  const res = await fetch(props.url, { headers: { Range: `bytes=0-${PREVIEW_LIMIT - 1}` }, signal: stop.signal })
  if (!res.ok) throw new Error(String(res.status))
  // A server that ignores the range sends everything.
  const bytes = new Uint8Array(await res.arrayBuffer()).subarray(0, PREVIEW_LIMIT)
  const text = decodePreview(bytes, props.size > PREVIEW_LIMIT)
  if (text.includes('\0')) binary.value = true
  else full.value = cleanPreviewText(text)
}

const toggle = async () => {
  if (open.value) { open.value = false; return }
  if (full.value === null) {
    if (busy.value) return
    busy.value = true
    // A failed load leaves the button as it was, to be pressed again.
    try { await load() } catch { /* nothing to show */ }
    busy.value = false
  }
  open.value = full.value !== null
}
</script>

<template>
  <div v-if="first || offered" class="tp">
    <pre v-if="open" class="tp-box full" tabindex="0" role="region" aria-label="File text">{{ full }}</pre>
    <pre v-else-if="first" class="tp-box">{{ first }}</pre>
    <p v-if="open && size > PREVIEW_LIMIT" class="tp-note">First 100 KB. Download the file for the rest.</p>
    <button v-if="offered" v-press type="button" class="tp-more" :aria-expanded="open" :aria-busy="busy" @click="toggle">{{ label }}</button>
  </div>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; }
button { background: none; border: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }

.tp { margin-top: 8px; padding-right: 8px; }
.tp-box {
  margin: 0; padding: 8px 10px; border-radius: var(--edge-md);
  background: var(--bg-input); color: var(--text-2);
  font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5; tab-size: 2;
  white-space: pre-wrap; overflow-wrap: anywhere; text-align: left;
}
.tp-box.full { max-height: 400px; overflow-y: auto; }
.tp-note { margin: 6px 0 0; font-size: 12.5px; color: var(--text-3); }
.tp-more {
  min-height: 40px; margin-top: 4px; padding: 0 10px; border-radius: var(--edge-md);
  font-size: 13px; font-weight: 600; color: var(--text-2);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.tp-more:hover { background: var(--hover-strong); color: var(--text-1); }
</style>
