<script setup lang="ts">
/**
 * Who is watching this stream, on the stream's own tile (spec, "Who is
 * watching"): the voice faces at the top left, on the media veil, four at
 * most (six watchers read a, b, c, +3), earliest watcher first.
 *
 * - A face's name shows UNDER it, gliding face to face as the sidebar's does.
 * - The count opens a list of everyone it stands for, under the pill: on
 *   hover with a mouse, on a click or tap. It closes 200ms after the pointer
 *   has left both the count and the list, on Esc, or on a click elsewhere.
 * - A face or a row opens that person's profile. No click here reaches the
 *   tile, whose own click focuses it or goes back to the grid.
 *
 * Everything is drawn inside the tile, never on the page: a fullscreened tile
 * is the only thing on screen, and a label or list on the page would vanish
 * behind it. The tile is this component's parent element.
 */
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import VoiceAvatarGroup, { type GroupOccupant } from './VoiceAvatarGroup.vue'
import { createHoverCard } from '@/composables/hoverCard'
import { tweenAnimate, staggerIn, EASE_CONTENT } from '@/motion'

const props = defineProps<{ watchers: GroupOccupant[] }>()
const emit = defineEmits<{ profile: [u: { id: string; displayName: string; avatar: string }] }>()

/** Rows the list shows before it scrolls (spec); one row is ROW_PX tall. */
const LIST_ROWS = 8
const ROW_PX = 32

const rootEl = ref<HTMLElement | null>(null)
/** The tile: where the name label and the list are drawn. */
const host = ref<HTMLElement | null>(null)
onMounted(() => { host.value = rootEl.value?.parentElement ?? null })

const openProfile = (o: GroupOccupant) => emit('profile', { id: o.id, displayName: o.name, avatar: o.avatar })

/* ── The list behind the count ─────────────────────────────────────────── */
const rest = ref<GroupOccupant[]>([])
const listShown = ref(false)
const listEl = ref<HTMLElement | null>(null)
let countEl: HTMLElement | null = null

const card = createHoverCard<'rest'>({
  openDelay: 0, closeGrace: 200,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
  onChange: s => { listShown.value = s.open },
})

const onMore = (anchor: HTMLElement, hidden: GroupOccupant[]) => {
  countEl = anchor
  rest.value = hidden
  card.enterAnchor('rest')
}
const onPick = (o: GroupOccupant) => { card.close(); openProfile(o) }

// Esc, or a press anywhere outside the faces and the list, while it is open.
const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Escape' || !listShown.value) return
  e.stopPropagation()
  card.close()
  countEl?.focus()
}
const onDown = (e: PointerEvent) => {
  if (listShown.value && !rootEl.value?.contains(e.target as Node)) card.close()
}
onMounted(() => {
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('pointerdown', onDown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey, true)
  document.removeEventListener('pointerdown', onDown, true)
  card.close()
})

/* ── Its motion (spec motion table) ────────────────────────────────────── */
// Grows from the count: scale .9 → 1 with a fade and a 4px blur, 220ms, the
// rows unfolding 33ms apart; leaves by shrinking to .96 into the blur, 150ms.
// tweenAnimate drops the blur when blur is off, and the travel when motion is.
const onListEnter = async (el: Element, done: () => void) => {
  const list = el as HTMLElement
  const tile = host.value?.getBoundingClientRect()
  const top = list.getBoundingClientRect().top
  // Never past the tile's bottom edge: the tile clips, and rows cut off there
  // could not be scrolled to.
  const room = tile ? tile.bottom - top - 8 : Infinity
  list.style.maxHeight = `${Math.max(ROW_PX * 2, Math.min(ROW_PX * LIST_ROWS + 8, room))}px`
  if (countEl) {
    const a = countEl.getBoundingClientRect()
    list.style.transformOrigin = `${a.left + a.width / 2 - list.getBoundingClientRect().left}px 0`
  }
  await nextTick()
  staggerIn([...list.querySelectorAll('.gw-row')])
  tweenAnimate(list, [
    { opacity: 0, scale: '.9', filter: 'blur(4px)' },
    { opacity: 1, scale: '1', filter: 'blur(0px)' },
  ], { duration: 220, easing: EASE_CONTENT }).finished.then(done, done)
}
const onListLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [
    { opacity: 1, scale: '1', filter: 'blur(0px)' },
    { opacity: 0, scale: '.96', filter: 'blur(4px)' },
  ], { duration: 150, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' }).finished.then(done, done)
}
</script>

<template>
  <div
    v-if="props.watchers.length" ref="rootEl" class="g-watchers"
    @click.stop @dblclick.stop @contextmenu.stop
  >
    <div class="gw-pill">
      <VoiceAvatarGroup
        :occupants="props.watchers" :max="4"
        tip-placement="below" more-mode="emit" :tip-to="host"
        @open-profile="(_e, o) => openProfile(o)"
        @context="() => {}"
        @more="onMore"
        @more-leave="card.leaveAnchor()"
      />
    </div>
    <Transition :css="false" @enter="onListEnter" @leave="onListLeave">
      <div
        v-if="listShown" ref="listEl" class="gw-list" role="group" aria-label="Also watching"
        @pointerenter="card.enterCard()" @pointerleave="card.leaveCard()"
      >
        <button v-for="o in rest" :key="o.id" type="button" class="gw-row" @click="onPick(o)">
          <Avatar :src="o.avatar" :alt="o.name" :crop="o.avatarCrop" :size="20" />
          <span class="gw-name">{{ o.name }}</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* Top left of the tile: LIVE and fullscreen hold the top right, the name
   pill the bottom left, Leave stream the bottom right. */
.g-watchers {
  position: absolute; left: 8px; top: 8px; z-index: 2;
  display: flex; flex-direction: column; align-items: flex-start;
}
.gw-pill {
  display: flex; align-items: center;
  padding: 4px 6px 4px 8px; border-radius: var(--edge-pill);
  /* Reads on any picture, as the LIVE badge and the name pill do. Faces are
     ringed in the same veil (the sidebar rings them in its own colour). */
  background: var(--media-veil-strong); color: var(--on-media);
  --vag-ring: var(--media-veil-strong);
  --vag-size: 24px;
}
/* The count rests on the veil too, so it takes the veil's ink. */
.gw-pill :deep(.vag-more) { color: var(--on-media); }
.gw-pill :deep(.vag-more:hover) { background: var(--scrim); color: var(--on-media); }

.gw-list {
  margin-top: 6px; min-width: 176px; max-width: 240px; padding: 4px;
  overflow-y: auto; overscroll-behavior: contain;
  border-radius: var(--edge-lg);
  background: var(--bg-floor); border: 1px solid var(--border); box-shadow: var(--shadow-md);
}
.gw-row {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px;
  padding: 0 8px; border: 0; border-radius: var(--edge-md);
  background: none; color: var(--text-1); font: inherit; font-size: 13px; font-weight: 600;
  text-align: left; cursor: pointer;
}
.gw-row > :first-child { flex-shrink: 0; }
.gw-row:hover { background: var(--hover); }
.gw-row:focus { outline: none; }
.gw-row:focus-visible { outline: 2px solid var(--active-ring); outline-offset: -2px; }
.gw-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
