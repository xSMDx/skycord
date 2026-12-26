<script setup lang="ts">
/**
 * Who is in a voice channel, as overlapping faces on the channel's own row
 * (owner-approved N-08, "Avatar group"). A newcomer slides into the stack on
 * the slide spring; hovering a face lifts it 30% on the lift spring; one name
 * tooltip glides from face to face on the tooltip spring, 25px above. Leaving
 * fades in 140ms. Lift and tooltip follow a mouse only, so a tap opens the
 * profile and leaves nothing standing.
 *
 * The rows this replaced showed mute and deafen per person. Here that is a
 * small corner glyph plus the tooltip's words (my pick, for the owner to rule
 * on at the Wave 1 gate).
 *
 * The same group shows who is watching a stream, on the tile itself (spec,
 * "Who is watching"), which asks three things of it the sidebar does not:
 * - the name label UNDER the faces (`tipPlacement: 'below'`), growing out of
 *   the face the first time it shows;
 * - the label drawn inside the tile (`tipTo`), so it still shows when that
 *   tile is fullscreen and only the tile is on screen;
 * - the count handed to the host (`moreMode: 'emit'`), which opens its own
 *   list of the rest instead of unfolding every face in place.
 * A surface sets the ring colour and face size with `--vag-ring` and
 * `--vag-size`; the sidebar's are the defaults.
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { MicOff, HeadphoneOff } from 'lucide-vue-next'
import type { AvatarCrop } from '@/types'
import { PALETTE } from '@/motion/springs'
import { createSpring, type SpringHandle } from '@/motion/spring'
import { springAnimate, tweenAnimate } from '@/motion/dom'
import { faceLabel, strongestMark, visibleFaces, tipPoint, AVATAR_GROUP_MAX } from './avatarGroup'

export type GroupOccupant = {
  id: string; name: string; avatar: string; avatarCrop?: AvatarCrop | null
  speaking: boolean; muted: boolean; deafened: boolean; sharing?: boolean
  /** Imposed by the server, as opposed to the two above, which are their own. */
  serverMuted?: boolean; serverDeafened?: boolean
}

const props = withDefaults(defineProps<{
  occupants: GroupOccupant[]; max?: number; tabbable?: boolean
  tipPlacement?: 'above' | 'below'
  tipTo?: string | HTMLElement | null
  moreMode?: 'expand' | 'emit'
  /**
   * The sidebar's faces: a face of someone who is sharing hands over to the
   * LIVE card (live-hover) instead of showing its name label, which the card
   * carries. Off elsewhere, so a watcher who also shares keeps their label.
   */
  liveCard?: boolean
}>(), { max: AVATAR_GROUP_MAX, tabbable: true, tipPlacement: 'above', tipTo: 'body', moreMode: 'expand', liveCard: false })
const emit = defineEmits<{
  'open-profile': [e: MouseEvent, o: GroupOccupant]
  context: [e: MouseEvent, o: GroupOccupant]
  /** moreMode 'emit': the count was hovered (mouse) or pressed; these are the people it stands for. */
  more: [anchor: HTMLElement, hidden: GroupOccupant[], via: 'hover' | 'click']
  /** moreMode 'emit': the mouse left the count. */
  'more-leave': []
  /** liveCard: the mouse (or keyboard focus) is on the face of someone who is sharing. */
  'live-hover': [anchor: HTMLElement, o: GroupOccupant]
  /** liveCard: it left. */
  'live-leave': []
}>()

// "+N" opens every face, so everyone's profile and menu stay reachable from
// the sidebar; folding back is one more click. Shrinking back under the cap
// folds it on its own.
const expanded = ref(false)
watch(() => props.occupants.length <= props.max, small => { if (small) expanded.value = false })
const faces = computed(() => (expanded.value ? { shown: props.occupants, more: 0 } : visibleFaces(props.occupants, props.max)))
const hiddenFaces = computed(() => props.occupants.slice(faces.value.shown.length))
const groupEl = ref<HTMLElement | null>(null)

/** The face's one corner glyph, as a list of none or one for the template. */
const badgeOf = (o: GroupOccupant) => { const m = strongestMark(o); return m ? [m] : [] }

/* ── One tooltip that glides between faces ─────────────────────────────── */
const tipEl = ref<HTMLElement | null>(null)
const tipText = ref('')
const tipShown = ref(false)
/** Drawn inside an element (a tile) rather than on the page. */
const tipHost = computed(() => (props.tipTo instanceof HTMLElement ? props.tipTo : null))
let tipSpring: SpringHandle | null = null
const placeTip = (v: number | number[]) => {
  const [x, y] = v as number[]
  if (tipEl.value) tipEl.value.style.transform = `translate(${x}px, ${y}px) translateX(-50%)`
}
const tipTarget = (face: HTMLElement): number[] => {
  const host = tipHost.value?.getBoundingClientRect()
  return tipPoint(
    face.getBoundingClientRect(), (groupEl.value ?? face).getBoundingClientRect(),
    props.tipPlacement, tipEl.value?.offsetHeight ?? 0,
    host ? { left: host.left, top: host.top } : undefined,
  )
}
const showTip = async (face: HTMLElement, o: GroupOccupant) => {
  tipText.value = faceLabel(o)
  if (tipSpring) { tipSpring.to(tipTarget(face)); return }
  tipShown.value = true
  // Placed once it is drawn: below the faces, where it goes depends on its height.
  await nextTick()
  const at = tipTarget(face)
  tipSpring = createSpring(PALETTE.tooltip, placeTip, at)
  placeTip(at)
  // Under the faces it grows out of the face the first time (spec motion
  // table); after that it glides. The sidebar's label above is unchanged.
  const inner = tipEl.value?.firstElementChild
  if (props.tipPlacement === 'below' && inner) {
    springAnimate(inner, [{ scale: '.7', opacity: 0 }, { scale: '1', opacity: 1 }], PALETTE.tooltip)
  }
}
const hideTip = () => {
  tipSpring?.stop()
  tipSpring = null
  tipShown.value = false
}

/* ── Hover lift ────────────────────────────────────────────────────────── */
const lifts = new WeakMap<HTMLElement, SpringHandle>()
const liftOf = (el: HTMLElement) => {
  let s = lifts.get(el)
  if (!s) {
    // `translate`, not `transform`, so it composes with the arrival slide.
    s = createSpring(PALETTE.lift, v => { el.style.translate = `0 ${v as number}%` }, 0)
    lifts.set(el, s)
  }
  return s
}
const onEnterFace = (e: PointerEvent, o: GroupOccupant) => {
  if (e.pointerType !== 'mouse') return
  const el = e.currentTarget as HTMLElement
  liftOf(el).to(-30)
  // A sharer's face hands over to the LIVE card, which names them.
  if (props.liveCard && o.sharing) { hideTip(); emit('live-hover', el, o); return }
  showTip(el, o)
}
const onLeaveFace = (e: PointerEvent) => {
  if (e.pointerType !== 'mouse') return
  liftOf(e.currentTarget as HTMLElement).to(0)
  if (props.liveCard) emit('live-leave')
}
// Keyboard users get the same words without the lift.
const onFocusFace = (e: FocusEvent, o: GroupOccupant) => {
  const el = e.currentTarget as HTMLElement
  if (!el.matches(':focus-visible')) return
  if (props.liveCard && o.sharing) { hideTip(); emit('live-hover', el, o); return }
  showTip(el, o)
}
const onBlurFace = () => { if (props.liveCard) emit('live-leave') }

/* ── Arrive and leave ──────────────────────────────────────────────────── */
const onEnter = (el: Element, done: () => void) => {
  springAnimate(el, [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.slide)
    .finished.then(done, done)
}
const onLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}

/* ── The count ─────────────────────────────────────────────────────────── */
// Unfolds in place by default; with moreMode 'emit' the host opens its own list.
const onMoreClick = (e: MouseEvent) => {
  if (props.moreMode === 'emit') emit('more', e.currentTarget as HTMLElement, hiddenFaces.value, 'click')
  else expanded.value = true
}
const onMoreEnter = (e: PointerEvent) => {
  if (props.moreMode === 'emit' && e.pointerType === 'mouse') emit('more', e.currentTarget as HTMLElement, hiddenFaces.value, 'hover')
}
const onMoreLeave = (e: PointerEvent) => {
  if (props.moreMode === 'emit' && e.pointerType === 'mouse') emit('more-leave')
}

onBeforeUnmount(hideTip)
</script>

<template>
  <span v-if="props.occupants.length" ref="groupEl" class="vag" @pointerleave="hideTip" @focusout="hideTip">
    <TransitionGroup tag="span" class="vag-faces" :css="false" @enter="onEnter" @leave="onLeave">
      <button
        v-for="o in faces.shown" :key="o.id"
        v-press="0.94"
        class="vag-face" :class="{ speaking: o.speaking }" type="button"
        :tabindex="props.tabbable ? 0 : -1"
        :aria-label="faceLabel(o)"
        @click.stop="emit('open-profile', $event, o)"
        @contextmenu.prevent.stop="emit('context', $event, o)"
        @pointerenter="onEnterFace($event, o)"
        @pointerleave="onLeaveFace($event)"
        @focus="onFocusFace($event, o)"
        @blur="onBlurFace"
      >
        <Avatar :src="o.avatar" :alt="o.name" :crop="o.avatarCrop" :ring="o.speaking ? 'var(--green-text)' : null" />
        <span v-for="m in badgeOf(o)" :key="m.kind" class="vag-state" :class="{ 'by-server': m.byServer }" aria-hidden="true">
          <component :is="m.kind === 'headphones' ? HeadphoneOff : MicOff" :size="8" :stroke-width="3" />
        </span>
      </button>
    </TransitionGroup>
    <button
      v-if="faces.more" type="button" class="vag-more" :tabindex="props.tabbable ? 0 : -1"
      :aria-label="`Show ${faces.more} more`" :aria-haspopup="props.moreMode === 'emit' ? 'true' : undefined"
      @click.stop="onMoreClick" @pointerenter="onMoreEnter" @pointerleave="onMoreLeave"
    >+{{ faces.more }}</button>
    <button v-else-if="expanded" type="button" class="vag-more" :tabindex="props.tabbable ? 0 : -1" aria-label="Show fewer" @click.stop="expanded = false">−</button>
  </span>
  <Teleport :to="tipTo || 'body'">
    <div v-if="tipShown" ref="tipEl" class="vag-tip" :class="[tipPlacement, { 'in-host': tipHost }]" role="tooltip"><span class="vag-tip-in">{{ tipText }}</span></div>
  </Teleport>
</template>

<style scoped>
.vag { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
/* isolation: the badge's z-index counts inside the stack of faces only. */
.vag-faces { display: inline-flex; align-items: center; isolation: isolate; }
.vag-face {
  position: relative; display: flex; flex-shrink: 0;
  width: var(--vag-size, 22px); height: var(--vag-size, 22px); padding: 0; margin: 0 0 0 -8px; border: 0;
  border-radius: 50%; background: none; cursor: pointer;
  /* A ring in the colour of the surface under it (the sidebar's by default),
     so the stack reads as separate faces. */
  box-shadow: 0 0 0 2px var(--vag-ring, var(--bg-raised));
}
.vag-face:first-child { margin-left: 0; }
/* The press veil would replace the ring; v-press already answers the press. */
.vag-face:active { box-shadow: 0 0 0 2px var(--vag-ring, var(--bg-raised)); }
.vag-face:hover, .vag-face:focus-visible, .vag-face.speaking { z-index: 1; }
.vag-face:focus { outline: none; }
.vag-face:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* Phones: the 22px face gets a finger-sized hit area without growing. */
.vag-face::before { content: ''; position: absolute; inset: -6px; border-radius: 50%; }
.vag-state {
  /* Above the next face, which overlaps this corner and would paint over it. */
  position: absolute; right: -3px; bottom: -3px; z-index: 2;
  width: 12px; height: 12px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg-floor); color: var(--text-2);
  box-shadow: 0 0 0 1.5px var(--vag-ring, var(--bg-raised));
}
.vag-state.by-server { color: var(--danger); }
.vag-more {
  font-size: 10px; font-weight: 700; color: var(--text-3);
  padding: 2px 4px; border: 0; border-radius: var(--edge-sm); background: none; cursor: pointer;
}
.vag-more:hover { color: var(--text-1); background: var(--hover); }
.vag-more:focus { outline: none; }
.vag-more:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 1px; }
/* The outer box only places the label (its transform is the glide); the inner
   one is the label, so it can grow on its own without the glide moving it. */
.vag-tip { position: fixed; left: 0; top: 0; z-index: 10000; pointer-events: none; }
/* Inside a tile: placed against the tile, which may be the fullscreen element. */
.vag-tip.in-host { position: absolute; z-index: 5; }
.vag-tip-in {
  display: block;
  padding: 3px 8px; border-radius: var(--edge-md);
  background: var(--bg-floor); border: 1px solid var(--border); box-shadow: var(--shadow-sm);
  color: var(--text-strong); font-size: 11.5px; font-weight: 600; white-space: nowrap;
}
/* Grows out of the face, which is above it. */
.vag-tip.below .vag-tip-in { transform-origin: 50% 0; }
</style>
