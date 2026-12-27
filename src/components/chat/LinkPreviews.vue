<script setup lang="ts">
/**
 * The link cards of one message, in the order of the links. Kept mounted while
 * previews are on, even with none, so that the first one to arrive animates in;
 * those already there when the message is drawn do not.
 *
 * Each card sits in its own box, keyed by the preview's id. The box holds the
 * space above the card and has no styling of its own, so that closing it takes
 * the gap with it and an empty list adds nothing to the message.
 */
import { reactive } from 'vue'
import type { LinkPreview } from '@/types'
import { removePreview } from '@/composables/removePreviews'
import { tweenAnimate, glideHeight, springCurve, PALETTE, EASE_CONTENT } from '@/motion'
import LinkCard from './LinkCard.vue'

const props = defineProps<{ previews: LinkPreview[] | undefined; messageId: string | undefined; author: string; canRemove: boolean }>()
const emit = defineEmits<{ gone: [previewId: string] }>()

/** Removals on their way; the card stays until one is answered. */
const busy = reactive(new Set<string>())
const remove = async (id: string) => {
  if (!props.messageId || busy.has(id)) return
  busy.add(id)
  await removePreview(props.messageId, id)
  busy.delete(id)
}

const onEnter = (el: Element, done: () => void) => {
  const card = el.firstElementChild
  if (!card) { done(); return }
  tweenAnimate(card, [
    { opacity: 0, transform: 'translateY(6px)', filter: 'blur(4px)' },
    { opacity: 1, transform: 'none', filter: 'blur(0px)' },
  // Nothing is left on the card afterwards: a filter would stay over a player.
  ], { duration: 300, easing: EASE_CONTENT, fill: 'backwards' }).finished.then(done, done)
}

/** The card shrinks and fades, then its box closes the gap. */
const onLeave = (el: Element, done: () => void) => {
  const slot = el as HTMLElement
  const close = () => {
    slot.style.overflow = 'hidden'
    const spring = springCurve(PALETTE.closeUp)
    // layout glide: the gap a removed link card leaves (owner, 2026-12-27)
    glideHeight(slot, slot.offsetHeight, 0, { duration: spring.durationMs, easing: spring.easing }).finished.then(done, done)
  }
  const card = slot.firstElementChild
  if (!card) { done(); return }
  slot.style.pointerEvents = 'none'
  tweenAnimate(card, [
    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
    { transform: 'scale(.92)', opacity: 0, filter: 'blur(4px)' },
  ], { duration: 160, easing: 'ease-in' }).finished.then(close, done)
}
</script>

<template>
  <TransitionGroup tag="div" :css="false" @enter="onEnter" @leave="onLeave">
    <div v-for="p in previews ?? []" :key="p.id" class="lp-slot">
      <LinkCard :p="p" :many="(previews?.length ?? 0) > 1" :author="author" :can-remove="canRemove && !!messageId"
        :busy="busy.has(p.id)" @remove="remove(p.id)" @broken="emit('gone', p.id)" />
    </div>
  </TransitionGroup>
</template>

<style scoped>
/* The card's margin stays inside its box, so the box can close over it. */
.lp-slot { display: flow-root; }
</style>
