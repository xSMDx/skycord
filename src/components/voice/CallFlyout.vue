<script setup lang="ts">
/**
 * Anchored popover for call controls. The parent wraps the anchor button in a
 * position:relative container and v-if's this component inside it.
 *
 * Positioning is FIXED, measured from the anchor, not absolute. Absolute
 * positioning is clipped by any ancestor with `overflow: hidden` — which the
 * left sidebar has — so the user-panel menus rendered squashed inside the panel
 * instead of floating above it. Fixed escapes the clip, at the cost of having
 * to compute coordinates and re-measure on resize.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useDismissal } from '@/composables/useDismissal'
import { createEscapeGate, layerShowing, pressInLayer } from './callFlyoutEscape'
import { heldHeight } from './callFlyoutHold'

const props = withDefaults(defineProps<{
  dir?: 'down' | 'up'
  /** The panel's whole width in px. It shrinks to fit inside the 8 px edge. Without it the panel follows its content. */
  width?: number
  /** Escape closes the innermost menu or dialog opened from the panel first, and the panel only when none is open. Off: every Escape closes it. */
  layeredEscape?: boolean
  /** Keep one height, the cap, while the panel sits above its anchor, so nothing in it moves as its content changes (callFlyoutHold.ts). */
  hold?: boolean
}>(), { dir: 'down', width: undefined, layeredEscape: false, hold: false })
const emit = defineEmits<{ close: [] }>()

// Close is two steps so the leave transition survives the parent unmounting
// us. Every caller renders this as `v-if="showX" @close="showX = false"`.
const { shown, requestClose, onAfterLeave } = useDismissal(() => emit('close'))

const root  = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const pos   = ref<{ left: number; top: number } | null>(null)
let ro: ResizeObserver | null = null

const GAP = 12
const EDGE = 8   // keep this clear of the viewport

const sizeStyle = computed(() => props.width
  ? { width: `min(${props.width}px, 100vw - ${EDGE * 2}px)`, minWidth: '0' }
  : {})

const place = async () => {
  await nextTick()
  // The anchor is this component's own placeholder — its parent is the
  // relative container the caller wrapped the button in.
  const anchor = root.value?.parentElement
  const p = panel.value
  if (!anchor || !p) return

  const a = anchor.getBoundingClientRect()
  // Set here and not through the style binding, so it is in place before the panel is measured.
  const held = heldHeight({ hold: props.hold, dir: props.dir, anchorTop: a.top, cap: parseFloat(getComputedStyle(p).maxHeight), gap: GAP, edge: EDGE })
  p.style.height = held === null ? '' : `${held}px`
  const w = p.offsetWidth, h = p.offsetHeight

  let left = a.left + a.width / 2 - w / 2
  left = Math.min(Math.max(EDGE, left), window.innerWidth - w - EDGE)

  // Preferred side, then flip if there isn't room for it.
  let top = props.dir === 'up' ? a.top - h - GAP : a.bottom + GAP
  if (props.dir === 'up' && top < EDGE)                       top = a.bottom + GAP
  if (props.dir === 'down' && top + h > window.innerHeight - EDGE) top = a.top - h - GAP
  top = Math.min(Math.max(EDGE, top), window.innerHeight - h - EDGE)

  pos.value = { left, top }
}

/*
 * Re-place whenever the panel's own size changes, not only on open.
 * A menu that grows after it opens — a row added, a slider appearing once
 * you are listening — keeps the top it was given, so for `dir: up` the new
 * height spills downward over the control it belongs to. Measuring again is
 * cheaper than predicting the final height.
 */
const watchSize = () => {
  if (!panel.value || typeof ResizeObserver === 'undefined') return
  ro = new ResizeObserver(() => { void place() })
  ro.observe(panel.value)
}

// Flush post: the content that asked for the change is already drawn, and both show in one frame.
watch(() => props.hold, () => { void place() }, { flush: 'post' })

// Escape closes the innermost small layer first: a menu or dialog opened from
// the panel (its row menu, a confirm), or anything that already handled the
// key. See callFlyoutEscape.ts. Menus inside the panel itself are its own.
const escapeGate = createEscapeGate(() => layerShowing(document, panel.value), () => props.layeredEscape)
const onKey = (e: KeyboardEvent) => { if (escapeGate.shouldClose(e)) requestClose() }
const onResize = () => { void place() }

// Click-away without a backdrop element, for the same reason the context menu
// dropped its own: an invisible full-screen layer eats the click that dismisses
// it, so the thing you actually aimed at needs a second click.
// Anchor clicks are ignored here — the anchor's own handler toggles the menu,
// and closing on the way in would make it impossible to ever close by clicking
// the button again.
// A menu or a dialog opened from inside the panel (a row's right-click menu, a
// confirm) lives outside it, at the app root or teleported to <body>. A press
// on one of its items is not a click-away: closing here would unmount the
// confirm before the click lands, and Clear would silently do nothing. Nor is
// one on that confirm's backdrop: it closes the confirm only.
const onDocPointerDown = (e: PointerEvent) => {
  const t = e.target as Node
  if (panel.value?.contains(t)) return
  if (root.value?.parentElement?.contains(t)) return
  if (e.target instanceof Element && pressInLayer(e.target, props.layeredEscape)) return
  requestClose()
}

onMounted(async () => {
  await place()
  watchSize()
  window.addEventListener('keydown', escapeGate.capture, true)
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
  document.addEventListener('pointerdown', onDocPointerDown, true)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  window.removeEventListener('keydown', escapeGate.capture, true)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
  document.removeEventListener('pointerdown', onDocPointerDown, true)
})
</script>

<template>
  <div ref="root" class="fly-anchor">
    <Teleport to="body">
      <Transition name="fly" :duration="{ enter: 220, leave: 140 }" @after-leave="onAfterLeave">
      <div
        v-if="shown"
        ref="panel"
        class="fly"
        data-overlay
        :class="`fly-${dir}`"
        :style="[sizeStyle, pos ? { left: pos.left + 'px', top: pos.top + 'px' } : { opacity: 0 }]"
        @click.stop
      >
        <!-- Behind the content, moving with it; the panel's own corners clip it. -->
        <div v-if="$slots.backdrop" class="fly-backdrop"><slot name="backdrop" /></div>
        <slot />
      </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* Zero-size marker: exists only so `parentElement` gives us the anchor to
   measure. The panel itself is teleported to <body>. */
.fly-anchor { position: absolute; width: 0; height: 0; }

/* No backdrop element — see onDocPointerDown. */
.fly {
  position: fixed; z-index: 8001;
  min-width: 236px; max-height: 62vh; overflow: hidden auto;
  background: var(--bg-floor); border: 1px solid var(--border);
  border-radius: var(--edge-lg); padding: 6px;
  box-shadow: var(--shadow-md);
}
.fly-backdrop { position: absolute; top: 0; right: 0; left: 0; height: 0; pointer-events: none; }
/* Grows from the control that opened it rather than from its own middle —
   a menu that expands out of its button reads as belonging to it. */
.fly-down { transform-origin: top center; }
.fly-up   { transform-origin: bottom center; }
/* Grows from .9 like the menus (owner-approved O-04), and leaves back along
   the same path, quicker. */
.fly-enter-active { transition: opacity var(--dur-menu) var(--ease-dialog-in), transform var(--dur-menu) var(--ease-dialog-in); }
.fly-leave-active { transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in); }
.fly-enter-from { opacity: 0; transform: scale(.9); }
.fly-leave-to   { opacity: 0; transform: scale(.9); }
</style>

<!-- Row primitives are intentionally UNSCOPED (global): slot content belongs to
     each flyout's own scope, so shared row styles can't live in a scoped block
     here. Prefixed classes keep the global footprint safe. -->
<style>
.fly .fr {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  width: 100%; padding: 8px 10px; border: none; background: none; text-align: left;
  font-size: 13.5px; font-weight: 500; color: var(--text-1); border-radius: var(--edge-md);
  cursor: pointer; box-sizing: border-box;
}
.fly .fr:hover { background: var(--accent); color: var(--text-on-accent); }
.fly .fr:hover .fr-sub { color: var(--text-on-accent); }
.fly .fr:disabled { opacity: .45; cursor: not-allowed; }
.fly .fr:disabled:hover { background: none; color: var(--text-1); }
.fly .fr.static, .fly .fr.static:hover { background: none; color: var(--text-1); cursor: default; }
.fly .fr-sep   { height: 1px; background: var(--divider); margin: 4px 2px; }
.fly .fr-label {
  display: block; font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .4px; color: var(--text-3); padding: 6px 10px 2px;
}
.fly .fr-sub {
  display: block; font-size: 11.5px; font-weight: 400; color: var(--text-3);
  margin-top: 1px; max-width: 190px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.fly .fr-slider { width: 100%; accent-color: var(--accent); cursor: pointer; }
.fly .fr-check  { color: var(--green-text); flex-shrink: 0; }
.fly .fr:hover .fr-check { color: var(--text-on-accent); }
.fly .fr-tog {
  flex-shrink: 0; width: 38px; height: 20px; border-radius: var(--edge-lg);
  background: var(--toggle-off); position: relative; transition: background var(--dur-2) var(--ease-out); display: inline-block;
}
.fly .fr-tog.on { background: var(--accent); }
.fly .fr-tog > span {
  position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: var(--toggle-knob); transition: transform var(--dur-2) var(--ease-out);
}
.fly .fr-tog.on > span { transform: translateX(18px); }
</style>
