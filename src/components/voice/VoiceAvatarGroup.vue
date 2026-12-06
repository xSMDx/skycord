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
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { MicOff, HeadphoneOff } from 'lucide-vue-next'
import type { AvatarCrop } from '@/types'
import { PALETTE } from '@/motion/springs'
import { createSpring, type SpringHandle } from '@/motion/spring'
import { springAnimate, tweenAnimate } from '@/motion/dom'
import { faceLabel, visibleFaces, AVATAR_GROUP_MAX } from './avatarGroup'

export type GroupOccupant = {
  id: string; name: string; avatar: string; avatarCrop?: AvatarCrop | null
  speaking: boolean; muted: boolean; deafened: boolean; sharing?: boolean
}

const props = withDefaults(defineProps<{ occupants: GroupOccupant[]; max?: number; tabbable?: boolean }>(),
  { max: AVATAR_GROUP_MAX, tabbable: true })
const emit = defineEmits<{
  'open-profile': [e: MouseEvent, o: GroupOccupant]
  context: [e: MouseEvent, o: GroupOccupant]
}>()

// "+N" opens every face, so everyone's profile and menu stay reachable from
// the sidebar; folding back is one more click. Shrinking back under the cap
// folds it on its own.
const expanded = ref(false)
watch(() => props.occupants.length <= props.max, small => { if (small) expanded.value = false })
const faces = computed(() => (expanded.value ? { shown: props.occupants, more: 0 } : visibleFaces(props.occupants, props.max)))
const groupEl = ref<HTMLElement | null>(null)

/* ── One tooltip that glides between faces ─────────────────────────────── */
/** The approved distance above the face (plus the 6px the preview measured from). */
const TIP_GAP = 25
const tipEl = ref<HTMLElement | null>(null)
const tipText = ref('')
const tipShown = ref(false)
let tipSpring: SpringHandle | null = null
const placeTip = (v: number | number[]) => {
  const [x, y] = v as number[]
  if (tipEl.value) tipEl.value.style.transform = `translate(${x}px, ${y}px) translateX(-50%)`
}
const tipTarget = (face: HTMLElement): number[] => {
  // Height from the group, not the face: the face may be mid-lift.
  const f = face.getBoundingClientRect()
  const g = (groupEl.value ?? face).getBoundingClientRect()
  return [f.left + f.width / 2, g.top - TIP_GAP - 6]
}
const showTip = async (face: HTMLElement, o: GroupOccupant) => {
  tipText.value = faceLabel(o)
  const at = tipTarget(face)
  if (tipSpring) { tipSpring.to(at); return }
  tipShown.value = true
  await nextTick()
  tipSpring = createSpring(PALETTE.tooltip, placeTip, at)
  placeTip(at)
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
  showTip(el, o)
}
const onLeaveFace = (e: PointerEvent) => {
  if (e.pointerType !== 'mouse') return
  liftOf(e.currentTarget as HTMLElement).to(0)
}
// Keyboard users get the same words without the lift.
const onFocusFace = (e: FocusEvent, o: GroupOccupant) => {
  const el = e.currentTarget as HTMLElement
  if (el.matches(':focus-visible')) showTip(el, o)
}

/* ── Arrive and leave ──────────────────────────────────────────────────── */
const onEnter = (el: Element, done: () => void) => {
  springAnimate(el, [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.slide)
    .finished.then(done, done)
}
const onLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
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
      >
        <Avatar :src="o.avatar" :alt="o.name" :crop="o.avatarCrop" :ring="o.speaking ? 'var(--green-text)' : null" />
        <span v-if="o.deafened || o.muted" class="vag-state" aria-hidden="true">
          <HeadphoneOff v-if="o.deafened" :size="8" :stroke-width="3" />
          <MicOff v-else :size="8" :stroke-width="3" />
        </span>
      </button>
    </TransitionGroup>
    <button v-if="faces.more" type="button" class="vag-more" :tabindex="props.tabbable ? 0 : -1" :aria-label="`Show ${faces.more} more`" @click.stop="expanded = true">+{{ faces.more }}</button>
    <button v-else-if="expanded" type="button" class="vag-more" :tabindex="props.tabbable ? 0 : -1" aria-label="Show fewer" @click.stop="expanded = false">−</button>
  </span>
  <Teleport to="body">
    <div v-if="tipShown" ref="tipEl" class="vag-tip" role="tooltip">{{ tipText }}</div>
  </Teleport>
</template>

<style scoped>
.vag { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.vag-faces { display: inline-flex; align-items: center; }
.vag-face {
  position: relative; display: flex; flex-shrink: 0;
  width: 22px; height: 22px; padding: 0; margin: 0 0 0 -8px; border: 0;
  border-radius: 50%; background: none; cursor: pointer;
  /* A ring in the sidebar's own colour, so the stack reads as separate faces. */
  box-shadow: 0 0 0 2px var(--bg-raised);
}
.vag-face:first-child { margin-left: 0; }
/* The press veil would replace the ring; v-press already answers the press. */
.vag-face:active { box-shadow: 0 0 0 2px var(--bg-raised); }
.vag-face:hover, .vag-face:focus-visible, .vag-face.speaking { z-index: 1; }
.vag-face:focus { outline: none; }
.vag-face:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* Phones: the 22px face gets a finger-sized hit area without growing. */
.vag-face::before { content: ''; position: absolute; inset: -6px; border-radius: 50%; }
.vag-state {
  position: absolute; right: -3px; bottom: -3px;
  width: 12px; height: 12px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg-floor); color: var(--text-2);
  box-shadow: 0 0 0 1.5px var(--bg-raised);
}
.vag-more {
  font-size: 10px; font-weight: 700; color: var(--text-3);
  padding: 2px 4px; border: 0; border-radius: var(--edge-sm); background: none; cursor: pointer;
}
.vag-more:hover { color: var(--text-1); background: var(--hover); }
.vag-more:focus { outline: none; }
.vag-more:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 1px; }
.vag-tip {
  position: fixed; left: 0; top: 0; z-index: 10000; pointer-events: none;
  padding: 3px 8px; border-radius: var(--edge-md);
  background: var(--bg-floor); border: 1px solid var(--border); box-shadow: var(--shadow-sm);
  color: var(--text-strong); font-size: 11.5px; font-weight: 600; white-space: nowrap;
}
</style>
