<script setup lang="ts">
/**
 * A label that changes letter by letter (owner-approved S-01, pass 3: Swap at
 * tempo ×1.45). Only the letters that differ move: each old one slides up half
 * a line into a 4px blur while its replacement rises out of one, 58ms apart
 * from left to right, and each letter's width glides old → new so the word
 * reflows as it changes. Mount never animates.
 *
 * Screen readers get the text itself; the copy that moves is hidden from
 * them. Motion Off or the OS preference changes the word at once. A change
 * that arrives mid-swap jumps the running swap to its target first, so the
 * label never queues behind itself.
 */
import { nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { SWAP, swapSlots, swapTotalMs } from '@/motion/swap'
import { tweenAnimate, glideWidth } from '@/motion/dom'
import { motionMode } from '@/motion/mode'

const props = defineProps<{ text: string }>()

// The moving copy is built by hand, so Vue never patches inside it.
const vis = ref<HTMLElement | null>(null)
/** What the label says once the current swap (if any) has landed. */
let shown = props.text
let running: Animation[] = []
let timer: ReturnType<typeof setTimeout> | null = null

/** Plain text and nothing moving: a swap's end, or one cut short. */
const swapping = ref(false)
const settle = (text: string) => {
  running.forEach(a => a.cancel())
  running = []
  if (timer) { clearTimeout(timer); timer = null }
  if (vis.value) vis.value.textContent = text
  shown = text
  if (swapping.value) {
    swapping.value = false
    // A wrapper (PingPongText) measures the plain text again.
    void nextTick(() => vis.value?.dispatchEvent(new CustomEvent('swt-settled', { bubbles: true })))
  }
}

/** A letter's width in the label's own font. */
const widthOf = (host: HTMLElement, s: string): number => {
  const m = document.createElement('span')
  m.style.cssText = 'position:absolute;visibility:hidden;white-space:pre'
  m.textContent = s
  host.appendChild(m)
  const w = m.getBoundingClientRect().width
  m.remove()
  return w
}

const swap = (host: HTMLElement, from: string, to: string) => {
  const slots = swapSlots(from, to)
  swapping.value = true
  host.textContent = ''
  for (const s of slots) {
    const slot = document.createElement('span')
    slot.className = 'swt-slot'
    if (!s.changed) { slot.textContent = s.b; host.appendChild(slot); continue }
    const wa = s.a ? widthOf(host, s.a) : 0
    const wb = s.b ? widthOf(host, s.b) : 0
    slot.style.width = `${wa}px`
    const out = document.createElement('span')
    out.textContent = s.a
    const inn = document.createElement('span')
    inn.textContent = s.b
    slot.append(out, inn)
    host.appendChild(slot)
    const at = { duration: SWAP.duration, easing: SWAP.easing, delay: s.delay }
    running.push(tweenAnimate(out, [{ transform: 'none', opacity: 1, filter: 'blur(0px)' }, { transform: 'translateY(-50%)', opacity: 0, filter: `blur(${SWAP.blur}px)` }], at))
    running.push(tweenAnimate(inn, [{ transform: 'translateY(50%)', opacity: 0, filter: `blur(${SWAP.blur}px)` }, { transform: 'none', opacity: 1, filter: 'blur(0px)' }], at))
    // layout glide: S-01 letter widths (owner-approved Swap, pass 3)
    const g = glideWidth(slot, wa, wb, at)
    // The glide hands the width back to CSS when it ends; hold the new width
    // until the whole word settles into plain text.
    g.finished.then(() => { slot.style.width = `${wb}px` }, () => {})
    running.push(g)
  }
  timer = setTimeout(() => settle(to), swapTotalMs(slots) * motionMode().timeScale + 40)
}

watch(() => props.text, to => {
  const from = shown
  settle(from)
  const host = vis.value
  if (!host || to === from || motionMode().snap) { settle(to); return }
  shown = to
  swap(host, from, to)
})

onMounted(() => { if (vis.value) vis.value.textContent = props.text })
onBeforeUnmount(() => {
  running.forEach(a => a.cancel())
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <span class="swt" :class="{ swapping }"><span class="sr-only">{{ text }}</span><span ref="vis" class="swt-vis" aria-hidden="true" /></span>
</template>

<style scoped>
.swt { position: relative; display: inline; min-width: 0; }
/* At rest it is plain inline text, so an ellipsis can cut it; letters moving need a box. */
.swt.swapping { display: inline-block; }
/* Letters leave and arrive half a line up or down; clip them vertically only,
   so the 4px blur is not cut at the word's ends. */
.swt-vis { display: inline; vertical-align: top; white-space: pre; overflow-x: visible; overflow-y: clip; }
.swt-vis :deep(.swt-slot) { position: relative; display: inline-block; vertical-align: top; height: 1lh; white-space: pre; }
.swt-vis :deep(.swt-slot > span) { position: absolute; left: 0; top: 0; }
.swt.swapping .swt-vis { display: inline-block; }
</style>
