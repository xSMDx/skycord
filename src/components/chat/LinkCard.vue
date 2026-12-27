<script setup lang="ts">
/**
 * One link preview, in the shape that fits what the link is. One component for
 * every shape, so a card that turns from a row into a full one (or starts to
 * play) stays the same element and a playing video is never rebuilt.
 *
 * The whole card is one link, through the title's ::after; the buttons sit
 * above it. Everything here describes another site: it is drawn as text, its
 * addresses are checked, and nothing loads from that site before a press.
 */
import { computed, ref } from 'vue'
import { Play, X, ExternalLink, Eye } from 'lucide-vue-next'
import type { Attachment, LinkPreview } from '@/types'
import { cardShape, cardName, fitBox, playerUrl, safeLink, steamLine, videoChip, type CardShape } from '@/utils/linkPreviews'
import { fileTypeLabel, formatBytes } from '@/utils/attachments'
import { tweenAnimate } from '@/motion'
import FileRow from './FileRow.vue'
import GifImage from './GifImage.vue'
import MediaViewer from './MediaViewer.vue'

const props = defineProps<{ p: LinkPreview; many: boolean; author: string; canRemove: boolean; busy: boolean }>()
const emit = defineEmits<{ remove: []; broken: [] }>()

const href = computed(() => safeLink(props.p.url))
const host = computed(() => {
  try { return new URL(props.p.url).hostname } catch { return props.p.url }
})
const title = computed(() => props.p.title || host.value)
const name = computed(() => cardName(props.p))

/** A copy on this server (one leading slash, not two) or a web address. No
 *  spaces or backslashes: a browser drops or turns them, into another host. */
const safeSrc = (u: string): string | null => (/^\/(?!\/)[^\s\\]*$/.test(u) ? u : safeLink(u))
const failed = ref<string | null>(null)
const picture = computed(() => {
  const src = props.p.picture ? safeSrc(props.p.picture.url) : null
  return src === failed.value ? null : src
})
const onBroken = () => {
  failed.value = picture.value
  if (props.p.kind === 'gif') emit('broken')
}

/** An adult picture is not loaded until asked for; asked again after a reload. */
const asked = ref(false)
const covered = computed(() => props.p.adult && !asked.value && !!props.p.picture)

// ── playing ─────────────────────────────────────────────────────────────
/** A linked file plays here only if the page may load it. */
const canPlayHere = (u: string) => {
  const protocol = safeLink(u) ? new URL(u).protocol : ''
  return protocol === 'https:' || (protocol === 'http:' && globalThis.location?.protocol === 'http:')
}
const playSrc = computed(() => {
  if (props.p.kind === 'youtube') return props.p.youtube ? playerUrl(props.p.youtube) : null
  return props.p.kind === 'video' && href.value && canPlayHere(href.value) ? href.value : null
})
const audioSrc = computed(() => (props.p.kind === 'audio' && href.value && canPlayHere(href.value) ? href.value : null))
/** A YouTube video with no player here: the play button leaves for YouTube. */
const outLink = computed(() => (props.p.kind === 'youtube' && !playSrc.value ? href.value : null))

/** Set by the press and never changed, so the frame is made once. */
const playing = ref<string | null>(null)
const loaded = ref(false)

const shape = computed<CardShape>(() => {
  // A video that is playing keeps its full size, whatever arrives beside it.
  if (playing.value) return props.p.kind === 'video' ? 'tile' : 'video'
  return cardShape(picture.value ? props.p : { ...props.p, picture: null }, props.many)
})
const showArt = computed(() => !!(picture.value || playSrc.value || outLink.value))

// ── words ───────────────────────────────────────────────────────────────
const chip = computed(() => (props.p.youtube ? videoChip(props.p.youtube) : null))
const price = computed(() => (props.p.steam ? steamLine(props.p.steam) : null))
const siteLine = computed(() => {
  const row = shape.value === 'row'
  // Without a title the host is already the title.
  const site = props.p.site || (props.p.title ? host.value : null)
  const note = row && chip.value ? chip.value[0].toLowerCase() + chip.value.slice(1) : null
  return [site, row && props.p.adult ? 'adult content' : null, props.p.author, note].filter(Boolean).join(' · ')
})
const fileMeta = computed(() => {
  const size = props.p.media?.size
  return [fileTypeLabel(title.value), typeof size === 'number' ? formatBytes(size) : null, props.p.site || host.value]
    .filter(Boolean).join(' · ')
})

// ── pictures and GIFs ───────────────────────────────────────────────────
const box = computed(() => {
  const gif = shape.value === 'gif'
  return fitBox(props.p.picture?.width ?? 0, props.p.picture?.height ?? 0, gif ? 320 : 400, gif ? 240 : 300)
})
const viewing = ref(false)
const thumb = ref<HTMLElement | null>(null)
const viewerItems = computed<Attachment[]>(() => [{
  key: props.p.id, name: title.value, kind: 'image', url: picture.value ?? '',
  mime: props.p.media?.mime ?? 'image/jpeg', size: props.p.media?.size ?? 0,
  width: props.p.picture?.width ?? null, height: props.p.picture?.height ?? null,
}])

// ── fades ───────────────────────────────────────────────────────────────
const fadeThumb = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out' }).finished.then(done, done)
}
const fadeCover = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(4px)' }], { duration: 150 })
    .finished.then(done, done)
}
</script>

<template>
  <FileRow v-if="shape === 'file' && href" class="lp-file" :name="title" :meta="fileMeta" :href="href" :download="false" :audio="audioSrc">
    <template #actions>
      <button v-if="canRemove" v-press="0.94" type="button" class="x x-row" aria-label="Remove preview" :disabled="busy"
        data-no-longpress @click.stop="emit('remove')" @dblclick.stop>
        <X :size="16" :stroke-width="2.25" />
      </button>
    </template>
  </FileRow>

  <div v-else-if="shape === 'photo' || shape === 'gif'" :class="['pic', { covered }]" :style="box">
    <button v-if="shape === 'photo' && !covered" ref="thumb" type="button" class="pic-open" :aria-label="`Open ${title}`"
      data-no-longpress @click.stop="viewing = true" @dblclick.stop>
      <img v-if="picture && !covered" :src="picture" :alt="title" loading="lazy" draggable="false" @error="onBroken" />
    </button>
    <GifImage v-else-if="picture && !covered" :src="picture" :alt="title" @error="onBroken" />

    <Transition :css="false" @leave="fadeCover">
      <div v-if="covered" class="cover">
        Adult content
        <button v-press type="button" class="show" data-no-longpress @click.stop="asked = true" @dblclick.stop>Show picture</button>
      </div>
    </Transition>
    <button v-if="canRemove" v-press="0.94" type="button" class="x" aria-label="Remove preview" :disabled="busy"
      data-no-longpress @click.stop="emit('remove')" @dblclick.stop>
      <X :size="16" :stroke-width="2.25" />
    </button>
    <MediaViewer v-if="viewing && !covered" :items="viewerItems" :start="0" :author="author" :origin-of="() => thumb" @close="viewing = false" />
  </div>

  <div v-else :class="['pv', shape, { playing }]">
    <div v-if="showArt" class="art">
      <iframe v-if="playing && p.kind === 'youtube'" :src="playing" :title="p.title || 'YouTube video'"
        referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        @load="loaded = true" />
      <video v-else-if="playing" :src="playing" :aria-label="title" autoplay controls playsinline @loadeddata="loaded = true" />

      <Transition :css="false" @leave="fadeThumb">
        <img v-if="picture && !covered && !(playing && loaded)" :src="picture" alt="" loading="lazy" draggable="false" @error="onBroken" />
      </Transition>

      <Transition :css="false" @leave="fadeCover">
        <div v-if="covered" class="cover">
          <button v-if="shape === 'row'" v-press type="button" class="show-sq" aria-label="Adult content. Show picture"
            data-no-longpress @click.stop="asked = true" @dblclick.stop>
            <Eye :size="20" :stroke-width="2" />Show
          </button>
          <template v-else>
            Adult content
            <button v-press type="button" class="show" data-no-longpress @click.stop="asked = true" @dblclick.stop>Show picture</button>
          </template>
        </div>
      </Transition>

      <template v-if="!playing && !covered">
        <button v-if="playSrc" v-press="0.94" type="button" class="play" aria-label="Play" data-no-longpress
          @click.stop="playing = playSrc" @dblclick.stop>
          <Play :size="shape === 'row' ? 16 : 20" :stroke-width="2" class="tri" />
        </button>
        <a v-else-if="outLink" v-press="0.94" class="play out" :href="outLink" target="_blank" rel="noopener noreferrer"
          aria-label="Watch on YouTube" data-no-longpress @click.stop @dblclick.stop>
          <ExternalLink :size="shape === 'row' ? 16 : 20" :stroke-width="2" />
        </a>
        <span v-if="chip && shape !== 'row'" class="chip">{{ chip }}</span>
      </template>
    </div>

    <div class="tx">
      <span v-if="siteLine" class="site">{{ siteLine }}</span>
      <a v-if="href" class="ti" :href="href" target="_blank" rel="noopener noreferrer" :aria-label="name">{{ title }}</a>
      <span v-else class="ti">{{ title }}</span>
      <span v-if="p.description && (shape === 'game' || (shape === 'row' && !price))" class="de">{{ p.description }}</span>
      <span v-if="price && (shape === 'game' || shape === 'row') && (price.now || price.platforms)" class="pr">
        <span v-if="price.off" class="off">{{ price.off }}</span>
        <s v-if="price.before">{{ price.before }}</s>
        <b v-if="price.now">{{ price.now }}</b>
        <span v-if="price.platforms">{{ price.platforms }}</span>
      </span>
      <a v-if="playing && p.kind === 'youtube' && href" class="watch" :href="href" target="_blank" rel="noopener noreferrer" @click.stop>Watch on YouTube</a>
    </div>

    <button v-if="canRemove" v-press="0.94" type="button" class="x" aria-label="Remove preview" :disabled="busy"
      data-no-longpress @click.stop="emit('remove')" @dblclick.stop>
      <X :size="16" :stroke-width="2.25" />
    </button>
  </div>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; }
button { background: none; border: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }

.pv {
  position: relative; width: 100%; max-width: 400px; margin-top: 6px; overflow: hidden;
  background: var(--bg-floor); border: 1px solid var(--hover); border-radius: var(--edge-lg); line-height: 1.35;
}
.tx { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 4px; padding: 12px 16px; overflow-wrap: anywhere; }
.site, .ti, .de { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
.site { font-size: 12px; color: var(--text-3); }
.ti { font-size: 15px; font-weight: 600; color: var(--text-strong); text-decoration: none; }
/* The title's link covers the whole card; what else takes a press lies above it. */
.ti::after { content: ''; position: absolute; inset: 0; }
a.ti:hover, .pv:hover a.ti { text-decoration: underline; text-underline-offset: 2px; }
.de { font-size: 13px; color: var(--text-2); }
.pr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-top: 2px; font-size: 13px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.pr .off { padding: 2px 6px; border-radius: var(--edge-sm); background: var(--green-deep); color: var(--text-on-green-deep); font-weight: 700; }
.pr b { font-size: 15px; color: var(--text-strong); }
.watch {
  position: relative; z-index: 2; justify-self: start; display: inline-flex; align-items: center; min-height: 40px;
  font-size: 13px; color: var(--text-link); text-decoration: var(--link-decoration, none);
}
.watch:hover { text-decoration: underline; }

/* Every picture box has its shape before the picture arrives. */
.art { position: relative; overflow: hidden; background: var(--bg-input); }
.video .art, .tile .art { aspect-ratio: 16 / 9; background: var(--media-ground); }
.game .art { aspect-ratio: 460 / 215; }
/* Row: the art is first in the page and last on screen, an 80px square. */
.row { display: flex; flex-direction: row-reverse; align-items: flex-start; }
.row .tx { flex: 1; min-width: 0; padding: 12px; }
.row .art { width: 80px; height: 80px; flex: none; margin: 12px 12px 12px 0; border-radius: var(--edge-md); }
.art img, .art iframe, .art video { position: absolute; inset: 0; display: block; width: 100%; height: 100%; border: 0; }
.art img { object-fit: cover; }
.art iframe, .art video { z-index: 4; object-fit: contain; }
/* The picture stays over the player until the player has loaded. */
.playing .art img { z-index: 5; pointer-events: none; }

.play {
  position: absolute; z-index: 2; inset: 0; margin: auto; width: 48px; height: 48px; border-radius: 50%;
  display: grid; place-items: center; background: var(--media-veil-strong); color: var(--on-media);
}
.play:hover { background: var(--letterbox); }
.row .play { width: 40px; height: 40px; }
.tri { margin-left: 2px; fill: currentColor; }
.chip {
  position: absolute; z-index: 1; left: 8px; bottom: 8px; padding: 3px 7px; border-radius: var(--edge-sm);
  background: var(--media-veil-strong); color: var(--on-media); font-size: 12px; font-weight: 600;
}

.cover {
  position: absolute; inset: 0; z-index: 3; display: grid; place-content: center; justify-items: center; gap: 10px;
  padding: 8px; background: var(--bg-input); color: var(--text-2); font-size: 14px; text-align: center;
}
.show {
  min-height: 40px; padding: 0 16px; border-radius: var(--edge-md);
  background: var(--hover-strong); color: var(--text-strong); font-size: 14px; font-weight: 600;
}
.row .cover { display: block; padding: 0; }
.show-sq {
  width: 100%; height: 100%; display: grid; place-content: center; justify-items: center; gap: 4px;
  color: var(--text-1); font-size: 12px; font-weight: 600;
}
.show-sq:hover { background: var(--hover-strong); }

.pic {
  position: relative; max-width: 100%; margin-top: 6px; overflow: hidden;
  border-radius: var(--edge-lg); background: var(--bg-input);
}
/* Room for the cover's words and button over a very small picture. */
.pic.covered { min-width: 140px; min-height: 100px; }
.pic-open { display: block; width: 100%; height: 100%; cursor: zoom-in; }
.pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.pic :deep(.gif) { display: block; width: 100%; height: 100%; border-radius: 0; }
.pic :deep(.gif img) { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: cover; }
/* These fill a box that clips, so their focus ring is drawn inside. */
.pic-open:focus-visible, .show-sq:focus-visible { outline-offset: -2px !important; }

/* 28px to look at, 40px to hit. */
.x {
  position: absolute; z-index: 6; top: 6px; right: 6px; width: 28px; height: 28px; border-radius: var(--edge-md);
  display: grid; place-items: center; background: var(--media-veil-strong); color: var(--on-media);
  opacity: 0; transition: opacity var(--dur-1) var(--ease-out);
}
/* A player has its own controls in that corner; the words below it have room. */
.playing .x { top: auto; bottom: 6px; }
.x::before { content: ''; position: absolute; inset: -6px; }
.x:disabled { cursor: progress; }
.pv:hover .x, .pic:hover .x, .lp-file:hover .x, .x:focus-visible,
.pv:has(:focus-visible) .x, .pic:has(:focus-visible) .x, .lp-file:has(:focus-visible) .x { opacity: 1; }
/* In a file row it takes its own place at the end. */
.x-row { position: relative; top: 0; right: 0; flex-shrink: 0; margin-right: 6px; background: none; color: var(--icon); }
.x-row:hover { background: var(--hover-strong); color: var(--text-1); }

/* The other cards' surface: an uploaded file's is lighter. */
.lp-file.file { width: 100%; max-width: 400px; margin-top: 6px; background: var(--bg-floor); border-color: var(--hover); }

/* A stray tap would remove a card for everyone, so a touch screen has it in
   the message's long-press menu instead. */
@media (hover: none) {
  .x { display: none; }
}
</style>
