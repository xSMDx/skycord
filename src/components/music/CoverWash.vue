<script setup lang="ts">
/**
 * The cover's colour behind a channel card (useCoverTint). A new picture
 * crosses on the cover swap's timings, opacity only.
 *
 * Hosted (the call panel, the phone sheet) it starts at the host's very top,
 * edge to edge, and ends 28px below `end`, the card's header and playing
 * block, which it measures. Otherwise it sits in that block and spills to the
 * card's edges itself.
 *
 * Longhands, not `inset`: the Android app's WebView is Chromium 86.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { tweenAnimate, PAGE_IN, PAGE_OUT } from '@/motion'
import { washBox, type WashBox } from './coverWash'

const props = defineProps<{ image: string | null; end?: HTMLElement | null; hosted?: boolean }>()

const root = ref<HTMLElement | null>(null)
/** Kept when `end` goes, so a wash on its way out holds its size. */
const box = ref<WashBox>({ height: 0, shift: 0 })

const measure = (): void => {
  const origin = root.value
  const end = props.end
  if (!props.hosted || !origin || !end?.isConnected) return
  let scrolled = 0
  for (let p = end.parentElement; p && !p.contains(origin); p = p.parentElement) scrolled += p.scrollTop
  box.value = washBox(end.getBoundingClientRect().bottom, origin.getBoundingClientRect().top, scrolled)
}

let sizes: ResizeObserver | null = null
watch(() => props.end, end => {
  sizes?.disconnect()
  if (!end || typeof ResizeObserver === 'undefined') return
  sizes = new ResizeObserver(measure)
  sizes.observe(end)
}, { immediate: true })
watch(() => [props.end, props.image], measure, { flush: 'post' })
// Scroll events do not bubble: caught on the way down, whichever body scrolled.
onMounted(() => { if (props.hosted) document.addEventListener('scroll', measure, true); measure() })
onBeforeUnmount(() => { sizes?.disconnect(); document.removeEventListener('scroll', measure, true) })

const washIn = (el: Element, done: () => void): void => {
  tweenAnimate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: PAGE_IN.duration, easing: PAGE_IN.easing, fill: 'backwards' }).finished.then(done, done)
}
const washOut = (el: Element, done: () => void): void => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: PAGE_OUT.duration, easing: PAGE_OUT.easing, fill: 'forwards' }).finished.then(done, done)
}
</script>

<template>
  <div ref="root" class="cw" :class="{ hosted }" aria-hidden="true">
    <Transition :css="false" mode="out-in" @enter="washIn" @leave="washOut">
      <span
        v-if="image" :key="image" class="cw-wash"
        :style="hosted
          ? { backgroundImage: image, height: box.height + 'px', transform: box.shift ? `translateY(${box.shift}px)` : undefined }
          : { backgroundImage: image }"
      />
    </Transition>
  </div>
</template>

<style scoped>
/* In the card: to its edges and top, and 28px past the block it sits in. */
.cw { position: absolute; z-index: -1; top: -12px; right: -12px; bottom: -28px; left: -12px; pointer-events: none; }
.cw-wash { position: absolute; top: 0; right: 0; bottom: 0; left: 0; }
/* In a host: from its top, edge to edge; the height is measured. */
.cw.hosted { top: 0; right: 0; bottom: auto; left: 0; }
.cw.hosted .cw-wash { bottom: auto; }
</style>
