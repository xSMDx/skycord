<script setup lang="ts">
/**
 * The LIVE card (spec, Part 3A): rest the pointer on someone who is sharing,
 * in an open voice channel's list or on their face in a folded one, and a
 * card shows who they are, a still picture of what they are sharing, who is
 * already watching, and one button.
 *
 * One card for the whole sidebar. Moving straight to another sharer's row
 * glides the same card there on the tooltip spring, and its content swaps
 * through a short blur: one surface that follows the pointer. It is drawn on
 * the page and takes the pointer, so you can travel from the row into it;
 * ChatApp owns when it is open (createHoverCard) and what it holds, and this
 * only draws and moves.
 *
 * It keeps the last person's content while it leaves, so a card closing
 * because its sharer went away never empties itself mid-exit.
 */
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { Monitor, MonitorOff } from 'lucide-vue-next'
import Skeleton from '@/components/ui/Skeleton.vue'
import VoiceAvatarGroup, { type GroupOccupant } from './VoiceAvatarGroup.vue'
import { PALETTE, createSpring, tweenAnimate, EASE_CONTENT, type SpringHandle } from '@/motion'

const props = defineProps<{
  /** The row or face the card belongs to; null while it is closed. */
  anchor: HTMLElement | null
  /** Who it is about, so a move to someone else swaps the content. */
  personId: string
  name: string
  avatar: string
  /** Their colour: the picture box shows it when there is no picture. */
  color: string
  image: string | null
  loading: boolean
  /** They turned "Let others see a preview of my screen" off: no picture will come, so say so. */
  previewOff: boolean
  /** Only filled in when you are in their call (the server tells nobody else). */
  watchers: GroupOccupant[]
  /** You have already joined their stream. */
  watching: boolean
}>()
const emit = defineEmits<{ watch: []; enter: []; leave: [] }>()

const CARD_W = 300
const GAP = 8

/** What the card shows; kept as it was while the card leaves. */
const shown = ref({
  personId: '', name: '', avatar: '', color: '', image: null as string | null,
  loading: false, previewOff: false, watchers: [] as GroupOccupant[], watching: false,
})
watch(
  () => [props.anchor, props.personId, props.name, props.avatar, props.color, props.image, props.loading, props.previewOff, props.watchers, props.watching] as const,
  () => {
    if (!props.anchor) return
    shown.value = {
      personId: props.personId, name: props.name, avatar: props.avatar, color: props.color, image: props.image,
      loading: props.loading, previewOff: props.previewOff, watchers: props.watchers, watching: props.watching,
    }
  },
  { immediate: true },
)

const el = ref<HTMLElement | null>(null)
const btn = ref<HTMLButtonElement | null>(null)

/* ── Where it sits: right of the row, centred on it, kept on screen ───── */
let glide: SpringHandle | null = null
let lastRect: DOMRect | null = null
const target = (): number[] => {
  const a = props.anchor?.getBoundingClientRect() ?? lastRect
  if (!a) return [0, 0]
  lastRect = a
  const w = el.value?.offsetWidth ?? CARD_W
  const h = el.value?.offsetHeight ?? 0
  const x = Math.max(GAP, Math.min(a.right + GAP, innerWidth - w - GAP))
  const y = Math.max(GAP, Math.min(a.top + a.height / 2 - h / 2, innerHeight - h - GAP))
  return [x, y]
}
// `translate`, not `transform`: the scale of the open and close composes after
// it, so the card grows about its own left edge and not about the page's.
const put = (v: number | number[]) => {
  const [x, y] = v as number[]
  if (el.value) el.value.style.translate = `${x}px ${y}px`
}
const settle = () => { if (glide && props.anchor) glide.to(target()) }

watch(() => props.anchor, (now, was) => { if (now && was) settle() })
// The watchers line makes the card a row taller or shorter.
watch(() => shown.value.watchers.length, () => nextTick(settle))

/* ── Its motion (spec motion table) ────────────────────────────────────── */
// Opens by growing out of the row's right edge: scale .9 → 1, a fade and a 4px
// blur, 220ms. Closes by shrinking to .96 into the blur, 150ms. tweenAnimate
// drops the blur when blur is off and the scale when motion is.
const onEnter = (node: Element, done: () => void) => {
  const card = node as HTMLElement
  const at = target()
  glide = createSpring(PALETTE.tooltip, put, at)
  put(at)
  card.style.transformOrigin = '0 50%'
  tweenAnimate(card, [
    { opacity: 0, scale: '.9', filter: 'blur(4px)' },
    { opacity: 1, scale: '1', filter: 'blur(0px)' },
  ], { duration: 220, easing: EASE_CONTENT }).finished.then(done, done)
}
const onLeave = (node: Element, done: () => void) => {
  tweenAnimate(node, [
    { opacity: 1, scale: '1', filter: 'blur(0px)' },
    { opacity: 0, scale: '.96', filter: 'blur(4px)' },
  ], { duration: 150, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' }).finished.then(() => { glide?.stop(); glide = null; done() }, done)
}
// Someone else's content takes the card's place through a short blur.
const swapOut = (node: Element, done: () => void) => {
  tweenAnimate(node, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(4px)' }],
    { duration: 150, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' }).finished.then(done, done)
}
const swapIn = (node: Element, done: () => void) => {
  nextTick(settle)
  tweenAnimate(node, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }],
    { duration: 300, easing: EASE_CONTENT }).finished.then(done, done)
}
// The picture comes in from a blur once it has loaded.
const picIn = (node: Element, done: () => void) => {
  tweenAnimate(node, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }],
    { duration: 300, easing: EASE_CONTENT }).finished.then(done, done)
}

/* ── Keyboard ──────────────────────────────────────────────────────────── */
// Focus on the row opens the card; → moves into it, Esc back out to the row.
// (The card sits at the end of the page, so Tab would not find it.)
const onKey = (e: KeyboardEvent) => {
  if (!props.anchor) return
  if (e.key === 'ArrowRight' && document.activeElement === props.anchor) {
    e.preventDefault()
    btn.value?.focus()
  } else if (e.key === 'Escape' && el.value?.contains(document.activeElement)) {
    props.anchor.focus()
  }
}
onMounted(() => document.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey, true); glide?.stop() })
</script>

<template>
  <Teleport to="body">
    <Transition :css="false" @enter="onEnter" @leave="onLeave">
      <div
        v-if="props.anchor" ref="el" class="lsc" role="group" :aria-label="`${shown.name} is streaming`"
        @pointerenter="emit('enter')" @pointerleave="emit('leave')"
        @focusin="emit('enter')" @focusout="emit('leave')"
      >
        <Transition :css="false" mode="out-in" @enter="swapIn" @leave="swapOut">
          <div :key="shown.personId" class="lsc-body">
            <div class="lsc-head">
              <span class="lsc-av"><Avatar :src="shown.avatar" :alt="shown.name" :size="32" /></span>
              <span class="lsc-who">
                <span class="lsc-name">{{ shown.name }}</span>
                <span class="lsc-sub"><span class="lsc-live">LIVE</span><span class="lsc-now">Streaming now</span></span>
              </span>
            </div>

            <div class="lsc-pic" :style="{ '--lsc-color': shown.color }">
              <Skeleton v-if="shown.loading && !shown.previewOff" class="lsc-sk" w="100%" h="100%" />
              <span v-else-if="shown.previewOff" class="lsc-none">
                <MonitorOff :size="22" :stroke-width="1.75" aria-hidden="true" />
                <span>Preview is off</span>
              </span>
              <span v-else-if="!shown.image" class="lsc-none">
                <Monitor :size="22" :stroke-width="1.75" aria-hidden="true" />
                <span>No preview yet</span>
              </span>
              <Transition :css="false" @enter="picIn">
                <img v-if="shown.image && !shown.previewOff" class="lsc-img" :src="shown.image" :alt="`A recent picture of ${shown.name}'s screen`" draggable="false">
              </Transition>
            </div>

            <div v-if="shown.watchers.length" class="lsc-watch">
              <VoiceAvatarGroup :occupants="shown.watchers" :max="4" :tabbable="false" more-mode="emit" />
              <span class="lsc-watch-n">{{ shown.watchers.length === 1 ? '1 watching' : `${shown.watchers.length} watching` }}</span>
            </div>

            <button ref="btn" v-press="0.97" class="lsc-btn" type="button" @click="emit('watch')">
              {{ shown.watching ? 'Go to stream' : 'Watch stream' }}
            </button>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* Fixed at the page's corner and moved by `translate` (see put). Takes the
   pointer: the card has to be reachable from the row it belongs to. */
.lsc {
  position: fixed; left: 0; top: 0; z-index: 9999;
  width: 300px; padding: 12px; box-sizing: border-box;
  border-radius: var(--edge-xl);
  background: var(--bg-floor); border: 1px solid var(--border); box-shadow: var(--shadow-md);
  /* Grows from its left edge, which is next to the row. */
  transform-origin: 0 50%;
}
.lsc-body { display: flex; flex-direction: column; gap: 10px; }
.lsc-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.lsc-av { display: flex; width: 32px; height: 32px; flex-shrink: 0; }
.lsc-who { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.lsc-name {
  font-size: 14px; font-weight: 700; color: var(--text-strong);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lsc-sub { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-3); }
/* The same word, in the same red, as the row's own LIVE. */
.lsc-live {
  flex-shrink: 0; font-size: 9.5px; font-weight: 800; letter-spacing: .4px;
  color: var(--text-on-danger); background: var(--danger);
  border-radius: var(--edge-sm); padding: 1px 4px; line-height: 1.4;
}
.lsc-pic {
  position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden;
  border-radius: var(--edge-md); background: var(--lsc-color, var(--bg-panel));
}
.lsc-sk { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 0; }
.lsc-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.lsc-none {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: var(--on-media); font-size: 12px; font-weight: 600;
  /* The person's colour can be any colour: a veil keeps the words readable. */
  background: var(--media-veil);
}
.lsc-watch { display: flex; align-items: center; gap: 8px; --vag-ring: var(--bg-floor); --vag-size: 20px; }
.lsc-watch-n { font-size: 12px; color: var(--text-3); }
.lsc-btn {
  width: 100%; padding: 9px 12px; border: 0; border-radius: var(--edge-md);
  background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
  transition: background var(--dur-1) var(--ease-out);
}
.lsc-btn:hover { background: var(--accent-hover); }
.lsc-btn:focus { outline: none; }
.lsc-btn:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 2px; }
</style>
