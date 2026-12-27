<script setup lang="ts">
/**
 * One file as a card: type icon, name (the ending stays visible), type and
 * size, and a button at the end. Used for an uploaded file, where the name
 * downloads it, and for a link to a file, where it opens in a new tab
 * (download false). A sound turns the icon into its play button and, once
 * started, the type and size into a seek bar.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { Download, ExternalLink, Play, Pause, FileText, FileSpreadsheet, FileArchive, FileAudio, FileCode, File as FileIcon } from 'lucide-vue-next'
import { splitName, fileIconFor } from '@/utils/attachments'
import { useAudioRow, formatTime } from '@/composables/useAudioRow'
import { tweenAnimate } from '@/motion'
import SpringSlider from '@/components/ui/SpringSlider.vue'

const props = withDefaults(defineProps<{
  name: string
  /** The words under the name: "PDF · 2.4 MB". */
  meta: string
  href: string
  /** For an upload. Absent is false, as Vue reads it: the address then opens in a new tab. */
  download?: boolean
  /** The address of the sound, for a file that can be played here. */
  audio?: string | null
  /** Show the Open button, which emits `open`. */
  open?: boolean
}>(), { audio: null, open: false })
const emit = defineEmits<{ open: [] }>()

const ICONS = { doc: FileText, sheet: FileSpreadsheet, archive: FileArchive, audio: FileAudio, code: FileCode, file: FileIcon }
const parts = computed(() => splitName(props.name))
const icon = computed(() => ICONS[fileIconFor(props.name)])

const { state, at, length, toggle, seek } = useAudioRow(() => props.audio)
const playable = computed(() => !!props.audio && state.value !== 'failed')
const busy = computed(() => state.value === 'loading' || state.value === 'playing')
const started = computed(() => playable.value && state.value !== 'idle')
const spokenTime = (v: number) => `${formatTime(v)} of ${formatTime(length.value)}`

// The seek bar comes into focus where the type and size were.
const seekLine = ref<HTMLElement | null>(null)
watch(started, async now => {
  if (!now) return
  await nextTick()
  if (seekLine.value) tweenAnimate(seekLine.value, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }], { duration: 300, fill: 'backwards' })
})
</script>

<template>
  <div :class="['file', { sound: playable }]">
    <div class="frow">
      <button v-if="playable" v-press="0.94" type="button" class="ftile fplay" :aria-label="`${busy ? 'Pause' : 'Play'} ${name}`" @click="toggle">
        <Pause v-if="busy" :size="18" :stroke-width="2" />
        <Play v-else :size="18" :stroke-width="2" class="tri" />
      </button>
      <span v-else class="ftile" aria-hidden="true"><component :is="icon" :size="22" :stroke-width="1.5" /></span>

      <span class="finfo">
        <a class="fname" :href="href" :download="download ? name : undefined" :target="download ? undefined : '_blank'"
          :rel="download ? undefined : 'noopener noreferrer'" :title="name">
          <span class="stem">{{ parts.stem }}</span><span class="ext">{{ parts.ext }}</span>
        </a>
        <span v-if="started" ref="seekLine" class="fsub" data-no-longpress>
          <SpringSlider class="seek" min="0" step="1" :max="length || 1" :value="Math.floor(at)" :disabled="!length"
            :format="formatTime" :speak="spokenTime" :aria-label="`Seek in ${name}`"
            @input="seek(Number(($event.target as HTMLInputElement).value))" />
          <span class="ftime">{{ formatTime(at) }} / {{ formatTime(length) }}</span>
        </span>
        <span v-else-if="playable" class="fsub"><span class="fmeta">{{ meta }}</span></span>
        <span v-else class="fmeta">{{ meta }}</span>
      </span>

      <button v-if="open" v-press type="button" class="fopen" :aria-label="`Open ${name}`" @click="emit('open')">Open</button>
      <a class="dl" :href="href" :download="download ? name : undefined" :target="download ? undefined : '_blank'"
        :rel="download ? undefined : 'noopener noreferrer'" v-tip="download ? 'Download' : 'Open'"
        :aria-label="`${download ? 'Download' : 'Open'} ${name}`">
        <Download v-if="download" :size="18" :stroke-width="1.75" />
        <ExternalLink v-else :size="18" :stroke-width="1.75" />
      </a>
      <slot name="actions" />
    </div>
    <slot />
  </div>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; }
button { background: none; border: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }

.file {
  width: 420px; max-width: 100%;
  padding: 10px 4px 10px 12px;
  background: var(--bg-panel); border: 1px solid var(--border); border-radius: var(--edge-lg);
}
.frow { display: flex; align-items: center; gap: 12px; }
.ftile {
  width: 40px; height: 40px; flex-shrink: 0; border-radius: var(--edge-md);
  display: grid; place-items: center; background: var(--bg-input); color: var(--text-2);
}
.fplay { color: var(--text-1); transition: background var(--dur-1) var(--ease-out); }
.fplay:hover { background: var(--hover-strong); }
.fplay svg { fill: currentColor; }
.tri { margin-left: 2px; }
.finfo { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.fname {
  display: flex; min-width: 0; font-size: 14.5px; font-weight: 600; line-height: 1.3;
  color: var(--text-link); text-decoration: var(--link-decoration, none);
}
.fname:hover { text-decoration: underline; }
.stem { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ext { flex-shrink: 0; white-space: nowrap; }
.fmeta { font-size: 12.5px; color: var(--text-3); }
/* A sound's second line has its height before play is pressed, so nothing moves. */
.fsub { display: flex; align-items: center; gap: 8px; height: 22px; min-width: 0; }
.seek { flex: 1; min-width: 0; }
.ftime { font-size: 12.5px; color: var(--text-3); white-space: nowrap; font-variant-numeric: tabular-nums; }
.fopen {
  height: 40px; min-width: 44px; padding: 0 8px; flex-shrink: 0; border-radius: var(--edge-md);
  font-size: 13.5px; font-weight: 600; color: var(--text-2);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.fopen:hover { background: var(--hover-strong); color: var(--text-1); }
.dl {
  width: 44px; height: 44px; flex-shrink: 0; border-radius: var(--edge-md);
  display: grid; place-items: center; color: var(--icon);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.dl:hover { background: var(--hover-strong); color: var(--text-1); }
.dl:active { transform: scale(.94); }

/* Fingers: the seek bar gets a full target. */
@media (max-width: 768px), (pointer: coarse) {
  .fsub { height: 40px; }
}
@media (max-width: 768px) {
  .file { width: 100%; }
}
</style>
