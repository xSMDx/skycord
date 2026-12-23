<script setup lang="ts">
/**
 * A song's cover, wherever one is drawn. It asks for its picture only once it
 * is on screen (the app allows 300 requests a minute, and a long list must not
 * spend them on rows nobody scrolled to). A song of yours carries a small
 * inline cover; a private music db song has a path behind the sign-in, fetched
 * through useAuthedImage. Without a picture: the music glyph, or whatever the
 * default slot draws.
 *
 * Each place keeps its own look by class: its rules win over the ones here,
 * which name the root element and so weigh less than any class of a host's. Not
 * :where(), which Chromium knows from 88 on: the Android app can meet 86, and
 * there the pictures drew at their own size. `mf-badge` is the call panel's and
 * the phone sheet's square, and `live` says "this one is live" on it.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Music } from 'lucide-vue-next'
import { useAuthedImage } from '@/composables/useAuthedImage'
import { coverPathToLoad, coverToShow } from '@/components/voice/musicPanelLogic'

const props = withDefaults(defineProps<{
  cover: string | null
  path: string | null
  size?: number
  live?: boolean
}>(), { size: 40, live: false })

const root = ref<HTMLElement | null>(null)
const seen = ref(typeof IntersectionObserver === 'undefined')
let io: IntersectionObserver | null = null
onMounted(() => {
  if (seen.value || !root.value) return
  io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { seen.value = true; io?.disconnect(); io = null }
  })
  io.observe(root.value)
})
onBeforeUnmount(() => { io?.disconnect(); io = null })

const { src, state } = useAuthedImage(() => coverPathToLoad(seen.value, props.cover, props.path))
const shown = computed(() => coverToShow(props.cover, src.value, state.value))
</script>

<template>
  <span ref="root" class="sc" :class="{ live, art: !!shown }" :style="{ '--sc-base': `${size}px` }" aria-hidden="true">
    <img v-if="shown" :src="shown" alt="" draggable="false" />
    <slot v-else><Music :size="16" :stroke-width="2.25" /></slot>
  </span>
</template>

<style scoped>
span {
  flex: none; display: grid; place-items: center; overflow: hidden;
  width: var(--sc-size, var(--sc-base)); height: var(--sc-size, var(--sc-base));
  border-radius: var(--edge-md); background: var(--sheet-fill, var(--bg-raised)); color: var(--text-3);
}
/* A filled square rather than a bare glyph: at three lines a channel row needs
   an anchor on the left, and it doubles as where "this one is live" is said. */
span.mf-badge { border-radius: var(--edge-sm); background: var(--bg-panel); }
span.mf-badge.live { background: rgba(var(--accent-rgb), .18); color: var(--accent-text); }
/* With art the tint has nothing to show through, so "live" becomes a ring. */
span.mf-badge.art.live { box-shadow: 0 0 0 2px var(--active-ring); }
.sc img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
