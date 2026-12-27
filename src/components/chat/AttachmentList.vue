<script setup lang="ts">
/**
 * The files sent with a message, under its text.
 *
 * Photos and videos share one box (the mosaic the owner chose over even
 * squares): one keeps its own shape, two sit side by side, three are one
 * tall and two stacked, four are 2×2, and past four the last tile counts the
 * rest. Clicking a tile opens the large view at it. A single video plays in
 * place with ordinary controls — never on its own — in a 16:9 box, letterboxed,
 * so nothing moves when a portrait clip's size arrives.
 *
 * Everything else is a FileRow each. What can be seen or heard of one is added
 * by its ending: the first lines of a text file, a play button for a sound, and
 * Open for a PDF in a browser that can show it.
 *
 * Each image's box is reserved from the width and height the server read out
 * of the file, so the conversation does not jump as photos arrive.
 */
import { computed, ref } from 'vue'
import { Play, Maximize2, ImageOff } from 'lucide-vue-next'
import type { Attachment } from '@/types'
import { mosaicLayout, formatBytes, fileTypeLabel, filePreviewFor } from '@/utils/attachments'
import { appBridge } from '@/composables/desktopBridge'
import GifImage from './GifImage.vue'
import MediaViewer from './MediaViewer.vue'
import FileRow from './FileRow.vue'
import TextPreview from './TextPreview.vue'

const props = defineProps<{ attachments: Attachment[]; author: string }>()

const media = computed(() => props.attachments.filter(a => a.kind === 'image' || a.kind === 'video'))
const files = computed(() => props.attachments.filter(a => a.kind === 'file'))
const layout = computed(() => mosaicLayout(media.value.length))
const tiles = computed(() => media.value.slice(0, layout.value.shown))
const single = computed(() => (media.value.length === 1 ? media.value[0] : null))

/** A lone image's own shape, scaled into 400×300; 4:3 when its size is unknown. */
const singleBox = computed(() => {
  const a = single.value
  if (!a || a.kind !== 'image') return {}
  if (!a.width || !a.height) return { width: '400px', aspectRatio: '4 / 3' }
  const scale = Math.min(1, 400 / a.width, 300 / a.height)
  return { width: `${Math.max(1, Math.round(a.width * scale))}px`, aspectRatio: `${a.width} / ${a.height}` }
})

const broken = ref<Record<string, boolean>>({})
const isGif = (a: Attachment) => a.mime === 'image/gif'

// The apps have no PDF viewer, though Electron says it has one.
const canOpenPdf = appBridge() === null && typeof navigator !== 'undefined' && navigator.pdfViewerEnabled === true

const saveFile = (a: Attachment) => {
  const link = document.createElement('a')
  link.href = a.url
  link.download = a.name
  link.click()
}

/** The tab is opened at once, while the press still allows it, and pointed at
 *  the file when it has arrived. Uploads are served as downloads, so the tab
 *  gets a blob whose type is ours, never the response's: a file named .pdf
 *  that holds a page must not run as one. */
const openPdf = async (a: Attachment) => {
  const tab = window.open('', '_blank')
  if (!tab) { saveFile(a); return }
  tab.opener = null
  try {
    const res = await fetch(a.url)
    if (!res.ok) throw new Error(String(res.status))
    const blob = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'application/pdf' }))
    tab.location.replace(blob)
    setTimeout(() => URL.revokeObjectURL(blob), 60_000)
  } catch {
    tab.close()
    saveFile(a)
  }
}

const viewerAt = ref<number | null>(null)
const open = (i: number) => { viewerAt.value = i }
// The thumbnail each item opens from, so the viewer can grow out of it
// (owner-approved M-10). Items past the "+N" tile have none.
const thumbs: (HTMLElement | null)[] = []
const setThumb = (i: number, el: unknown) => { thumbs[i] = el instanceof HTMLElement ? el : null }
const thumbAt = (i: number) => thumbs[i] ?? null
</script>

<template>
  <div class="att">
    <!-- One photo or GIF: its own shape. -->
    <button v-if="single && single.kind === 'image'" :ref="el => setThumb(0, el)" type="button" class="media one" :style="singleBox"
      :aria-label="`Open ${single.name}`" @click="open(0)">
      <span v-if="broken[single.key]" class="broken"><ImageOff :size="22" :stroke-width="1.5" />{{ single.name }}</span>
      <GifImage v-else-if="isGif(single)" :src="single.url" :alt="single.name" />
      <img v-else :src="single.url" :alt="single.name" loading="lazy" draggable="false" @error="broken[single.key] = true" />
    </button>

    <!-- One video: plays here, with its own controls. -->
    <div v-else-if="single" :ref="el => setThumb(0, el)" class="media one video">
      <video :src="single.url" preload="metadata" controls playsinline :aria-label="single.name" />
      <button type="button" class="expand" v-tip="'Open large'" :aria-label="`Open ${single.name} large`" @click="open(0)">
        <Maximize2 :size="16" :stroke-width="2" />
      </button>
    </div>

    <!-- Two or more: one box. -->
    <div v-else-if="media.length" :class="['mosaic', layout.template]">
      <button v-for="(a, i) in tiles" :key="a.key" :ref="el => setThumb(i, el)" type="button" class="media tile"
        :aria-label="`Open ${a.name}`" @click="open(i)">
        <span v-if="broken[a.key]" class="broken"><ImageOff :size="20" :stroke-width="1.5" /></span>
        <template v-else-if="a.kind === 'video'">
          <video :src="a.url" preload="metadata" muted playsinline tabindex="-1" />
          <span class="play" aria-hidden="true"><Play :size="20" :stroke-width="2" /></span>
        </template>
        <GifImage v-else-if="isGif(a)" :src="a.url" :alt="a.name" />
        <img v-else :src="a.url" :alt="a.name" loading="lazy" draggable="false" @error="broken[a.key] = true" />
        <span v-if="i === tiles.length - 1 && layout.extra" class="more">+{{ layout.extra }}</span>
      </button>
    </div>

    <!-- Everything else: a card each. -->
    <FileRow v-for="a in files" :key="a.key" :name="a.name" :meta="`${fileTypeLabel(a.name)} · ${formatBytes(a.size)}`" :href="a.url" :download="true"
      :audio="filePreviewFor(a.name) === 'audio' ? a.url : null" :open="canOpenPdf && filePreviewFor(a.name) === 'pdf'" @open="openPdf(a)">
      <TextPreview v-if="filePreviewFor(a.name) === 'text'" :url="a.url" :size="a.size" :snippet="a.snippet ?? null" />
    </FileRow>

    <MediaViewer v-if="viewerAt !== null" :items="media" :start="viewerAt" :author="author" :origin-of="thumbAt" @close="viewerAt = null" />
  </div>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; }
button { background: none; border: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }

.att { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-top: 6px; max-width: 100%; }

.media {
  position: relative; display: block; overflow: hidden;
  border-radius: var(--edge-lg); background: var(--bg-input);
  cursor: zoom-in;
}
.media img, .media video { display: block; width: 100%; height: 100%; object-fit: cover; }
.media.one { max-width: 100%; max-height: 300px; }
.media.one img { object-fit: contain; }
@media (hover: hover) and (pointer: fine) {
  .media:hover img { filter: brightness(1.06); }
}
.media:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
/* A GIF fills its tile like a photo does. */
.media :deep(.gif) { display: block; width: 100%; height: 100%; border-radius: 0; }
.media :deep(.gif img) { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: cover; }

/* A video is always 16:9, letterboxed: no jump when a portrait clip loads. */
.media.video { width: 400px; aspect-ratio: 16 / 9; cursor: default; background: var(--bg-floor); }
.media.video video { object-fit: contain; }
.expand {
  position: absolute; top: 8px; right: 8px; width: 32px; height: 32px; border-radius: var(--edge-md);
  display: grid; place-items: center; background: var(--media-veil); color: var(--on-media);
  opacity: 0; transition: opacity var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out);
}
.expand:hover { background: var(--media-veil-strong); }
.media.video:hover .expand, .expand:focus-visible { opacity: 1; }

.mosaic {
  display: grid; gap: 4px; width: 400px; max-width: 100%; aspect-ratio: 4 / 3;
  border-radius: var(--edge-lg); overflow: hidden;
}
.mosaic .media { border-radius: 0; width: 100%; height: 100%; }
.mosaic.two { grid-template-columns: 1fr 1fr; }
.mosaic.three { grid-template-columns: 2fr 1fr; grid-template-rows: 1fr 1fr; }
.mosaic.three .tile:first-child { grid-row: 1 / span 2; }
.mosaic.four { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; }
.play {
  position: absolute; inset: 0; margin: auto; width: 48px; height: 48px; border-radius: 50%;
  display: grid; place-items: center; background: var(--media-veil-strong); color: var(--on-media);
}
.play svg { margin-left: 3px; fill: currentColor; }
.more {
  position: absolute; inset: 0; display: grid; place-items: center;
  background: var(--media-veil-strong); color: var(--on-media);
  font-size: 22px; font-weight: 700;
}
.broken {
  width: 100%; height: 100%; min-height: 80px; padding: 12px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: var(--text-3); font-size: 12px; text-align: center; word-break: break-word;
}

/* Phone: the box takes the message column; controls stay finger-sized. */
@media (max-width: 768px) {
  .media.video, .mosaic { width: 100%; }
  .media.one { max-height: 300px; }
  .expand { opacity: 1; width: 44px; height: 44px; top: 6px; right: 6px; }
}
</style>
