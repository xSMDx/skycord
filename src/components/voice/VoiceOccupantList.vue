<script setup lang="ts">
/**
 * Who is in a voice channel, one row each under the channel: the sidebar's
 * default again since the owner asked for "the people in vc like the old
 * times" (2026-12-07). Each channel can still fold down to the avatar group on
 * its own row (VoiceAvatarGroup); ChatApp owns that fold and the chevron.
 *
 * The rows are v0.22.1's. What is new is motion, on the same values as the
 * faces (N-08): a person joining slides in on the slide spring, and one leaving
 * fades out in 140ms. The rows below then move up at once, as faces do; closing
 * the gap on a spring would need a height glide, which is outside the glide
 * allow-list (an open question for the owner).
 */
import { MicOff, HeadphoneOff } from 'lucide-vue-next'
import { PALETTE } from '@/motion/springs'
import { springAnimate, tweenAnimate } from '@/motion/dom'
import type { GroupOccupant } from './VoiceAvatarGroup.vue'
import { voiceMarks } from './avatarGroup'

const props = withDefaults(defineProps<{
  occupants: GroupOccupant[]; tabbable?: boolean
  /** Who may be picked up and dropped on another channel (a moderator's move). */
  canDrag?: (o: GroupOccupant) => boolean
}>(), { tabbable: true, canDrag: () => false })
const emit = defineEmits<{
  'open-profile': [e: MouseEvent, o: GroupOccupant]
  context: [e: MouseEvent, o: GroupOccupant]
  /** The mouse (or keyboard focus) is on the row of someone who is sharing: ChatApp opens the LIVE card. */
  'live-hover': [anchor: HTMLElement, o: GroupOccupant]
  'live-leave': []
  'drag-start': [e: DragEvent, o: GroupOccupant]
  'drag-end': []
}>()

// Only a mouse opens the card from a pointer (a tap opens the profile and
// leaves nothing standing), and only for someone who is sharing.
const onEnterRow = (e: PointerEvent, o: GroupOccupant) => {
  if (e.pointerType !== 'mouse' || !o.sharing) return
  emit('live-hover', e.currentTarget as HTMLElement, o)
}
// Keyboard focus opens it too, as it shows a tooltip on the faces.
const onFocusRow = (e: FocusEvent, o: GroupOccupant) => {
  const el = e.currentTarget as HTMLElement
  if (!el.matches(':focus-visible') || !o.sharing) return
  emit('live-hover', el, o)
}

const onEnter = (el: Element, done: () => void) => {
  // Let go once it lands: springAnimate fills 'both', which would keep the
  // finished slide attached to the row for as long as it is on screen.
  const a = springAnimate(el, [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.slide)
  a.finished.then(() => { a.cancel(); done() }, done)
}
const onLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}
</script>

<template>
  <!-- Mounts with whoever is already there, as VoiceAvatarGroup does, so a
       page load or a server switch draws them; only later arrivals slide. -->
  <TransitionGroup v-if="props.occupants.length" tag="div" class="vc-occs" :css="false" @enter="onEnter" @leave="onLeave">
    <button
      v-for="o in props.occupants" :key="o.id"
      class="vc-occ" type="button"
      :tabindex="props.tabbable ? 0 : -1"
      :draggable="props.canDrag(o)"
      @dragstart="emit('drag-start', $event, o)"
      @dragend="emit('drag-end')"
      @click.stop="emit('open-profile', $event, o)"
      @contextmenu.prevent.stop="emit('context', $event, o)"
      @pointerenter="onEnterRow($event, o)"
      @pointerleave="emit('live-leave')"
      @focus="onFocusRow($event, o)"
      @blur="emit('live-leave')"
    >
      <span class="vc-occ-av"><Avatar :src="o.avatar" :alt="o.name" :crop="o.avatarCrop" :ring="o.speaking ? 'var(--green-text)' : null" /></span>
      <span class="vc-occ-name">{{ o.name }}</span>
      <!-- Red is the server's doing, grey their own. A second icon only where
           it says something the first does not (voiceMarks). -->
      <span v-for="m in voiceMarks(o)" :key="m.kind" class="vc-occ-ic" :class="{ 'by-server': m.byServer }" v-tip="m.label" role="img" :aria-label="m.label">
        <component :is="m.kind === 'mic' ? MicOff : HeadphoneOff" :size="14" :stroke-width="2.25"/>
      </span>
      <span v-if="o.sharing" class="vc-live">LIVE</span>
    </button>
  </TransitionGroup>
</template>

<style scoped>
/* v0.22.1's rows, unchanged. Occupants hang off the channel above them, so
   they are indented past its icon rather than lined up with it. */
.vc-occ {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 6px 8px 6px 26px; border: none; background: none;
  border-radius: var(--edge-md); cursor: pointer; text-align: left; color: var(--text-3);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.vc-occ:hover { background: var(--hover); color: var(--text-2); }
.vc-occ:focus { outline: none; }
.vc-occ:focus-visible { outline: 2px solid var(--active-ring); outline-offset: -2px; }
.vc-occ:last-child { margin-bottom: 6px; }
.vc-occ-av { width: 20px; height: 20px; flex-shrink: 0; display: flex; }
.vc-occ-name { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vc-occ-ic { display: flex; flex-shrink: 0; color: var(--text-3); }
.vc-occ-ic.by-server { color: var(--danger); }
/* A word in a filled chip, so it cannot be taken for a red server mute. Same
   look as the room's LIVE on a folded channel row. */
.vc-live {
  flex-shrink: 0; font-size: 9.5px; font-weight: 800; letter-spacing: .4px;
  color: var(--text-on-danger); background: var(--danger);
  border-radius: var(--edge-sm); padding: 1px 4px; line-height: 1.4;
}
/* A finger-sized row on a phone. All of it inside :global(): Vue compiles
   `:global(.a) .b` to `.a` alone. */
:global(.shell.mobile .vc-occ) { min-height: 44px; }
</style>
