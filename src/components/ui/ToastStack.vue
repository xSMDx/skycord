<script setup lang="ts">
/**
 * The toast stack (owner-approved O-07, animate-ui's Toast).
 *
 * Each toast rises from the bottom edge a full toast height, coming into focus
 * from a soft blur at 96% on the toast spring. Toasts behind the newest shrink
 * 5% a step (to 90% at most) and peek out 12px, their contents faded, at the
 * front toast's height. Pointing at or focusing the stack unfolds it into a
 * list with 12px gaps, front to back 30ms apart, and holds the clock; leaving
 * folds it up. A toast leaves back through the edge in 200ms, and dragging one
 * down or right past 40px throws it away.
 */
import { ref, computed, watch, nextTick } from 'vue'
import { toasts, dismissToast, pauseToasts } from '@/composables/useToasts'

const PEEK = 12
const GAP = 12
const SWIPE = 40

const open = ref(false)
const setOpen = (on: boolean) => { open.value = on; pauseToasts(on) }

// Each toast's own height, for the unfolded list. Read from the DOM after the
// toasts or the open state change (a toast behind is held at the front's
// height while folded, so the list is measured once it has unfolded too).
const root = ref<HTMLElement | null>(null)
const heights = ref<Record<string, number>>({})
const measure = () => {
  const next: Record<string, number> = {}
  root.value?.querySelectorAll<HTMLElement>('.ts-item:not(.ts-leave-active)').forEach(el => {
    if (el.dataset.id) next[el.dataset.id] = el.offsetHeight
  })
  if (JSON.stringify(next) !== JSON.stringify(heights.value)) heights.value = next
}
watch([() => toasts.value.map(x => x.id).join(), open], () => nextTick(measure), { flush: 'post', immediate: true })

const frontHeight = computed(() => heights.value[toasts.value[0]?.id ?? ''] ?? 0)

/** Where toast i sits: folded into the stack, or unfolded into a list. */
const place = (i: number) => {
  if (open.value) {
    let y = 0
    for (let k = 0; k < i; k++) y += (heights.value[toasts.value[k].id] ?? 0) + GAP
    return { '--y': `${-y}px`, '--s': '1', '--delay': `${i * 30}ms`, zIndex: String(10 - i) }
  }
  // Newest in front: later toasts in the DOM would otherwise paint over it.
  return { '--y': `${-i * PEEK}px`, '--s': String(Math.max(.9, 1 - .05 * i)), '--delay': `${i * 30}ms`, zIndex: String(10 - i) }
}

/* Swipe to dismiss, down or right. */
const drag = ref<{ id: string; x0: number; y0: number; dx: number; dy: number } | null>(null)
const onDown = (e: PointerEvent, id: string) => {
  if ((e.target as Element).closest('button')) return
  drag.value = { id, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0 }
  ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
}
const onMove = (e: PointerEvent) => {
  const d = drag.value
  if (!d) return
  d.dx = Math.max(0, e.clientX - d.x0)
  d.dy = Math.max(0, e.clientY - d.y0)
}
const onUp = () => {
  const d = drag.value
  drag.value = null
  if (d && (d.dx > SWIPE || d.dy > SWIPE)) dismissToast(d.id)
}
const dragStyle = (id: string) =>
  drag.value?.id === id ? { '--dx': `${drag.value.dx}px`, '--dy': `${drag.value.dy}px`, transition: 'none' } : {}
</script>

<template>
  <div
    ref="root" class="ts" aria-live="polite"
    @pointerenter="setOpen(true)" @pointerleave="setOpen(false)"
    @focusin="setOpen(true)" @focusout="setOpen(false)"
  >
    <TransitionGroup name="ts">
      <div
        v-for="(t, i) in toasts" :key="t.id"
        :data-id="t.id"
        class="ts-item" :class="['tone-' + t.tone, { behind: i > 0 && !open }]"
        :style="[place(i), i > 0 && !open && frontHeight ? { height: frontHeight + 'px' } : {}, dragStyle(t.id)]"
        :role="t.sticky ? 'status' : undefined"
        @pointerdown="onDown($event, t.id)" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp"
      >
        <div class="ts-body">
          <img v-if="t.image" :src="t.image" alt="" class="ts-img">
          <span class="ts-text">{{ t.text }}</span>
          <button v-for="a in t.actions" :key="a.label" type="button" class="ts-btn" :class="{ primary: a.primary }" @click="a.run()">{{ a.label }}</button>
        </div>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.ts {
  /* 24px over a phone's tab bar, at the height it measures itself, and over the
     call bar; where there is none, 84px and the inset. */
  position: fixed; left: 50%; bottom: calc(var(--tabbar-h, calc(60px + env(safe-area-inset-bottom, 0px))) + var(--call-bar-h, 0px) + 24px); z-index: 1600;
  width: min(440px, calc(100vw - 32px)); transform: translateX(-50%);
  height: 0;
}
.ts-item {
  position: absolute; left: 0; right: 0; bottom: 0;
  transform-origin: 50% 100%;
  transform: translate(var(--dx, 0px), calc(var(--y, 0px) + var(--dy, 0px))) scale(var(--s, 1));
  transition: transform var(--spring-toast-dur) var(--spring-toast) var(--delay, 0ms), opacity var(--dur-2) var(--ease-out);
  background: var(--bg-floor); color: var(--text-1);
  border: 1px solid var(--border); border-radius: var(--edge-lg);
  box-shadow: var(--shadow-md);
  overflow: hidden;
  touch-action: none;
}
.ts-item.tone-success { background: var(--green); color: var(--text-strong); border-color: transparent; }
.ts-body {
  display: flex; align-items: center; flex-wrap: wrap; gap: 10px;
  padding: 10px 12px 10px 16px; font-size: 14px; font-weight: 600;
  transition: opacity var(--dur-2) var(--ease-out);
}
.ts-text { flex: 1; min-width: 0; }
.ts-img { width: 32px; height: 32px; flex: none; object-fit: cover; border-radius: var(--edge-lg); }
/* Behind the newest, the words fade so only the edge peeks out. */
.ts-item.behind .ts-body { opacity: 0; }

.ts-btn {
  border: 0; border-radius: var(--edge-md); padding: 7px 12px;
  background: transparent; color: var(--text-2); font: inherit; font-weight: 600; cursor: pointer;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.ts-btn:hover { background: var(--hover); color: var(--text-1); }
.ts-btn.primary { background: var(--accent); color: var(--text-on-accent); }
.ts-btn.primary:hover { background: var(--accent-hover); color: var(--text-on-accent); }

/* In: a full height up from the edge, out of a soft blur at 96%. */
.ts-item.ts-enter-from { opacity: 0; transform: translateY(100%) scale(.96); filter: blur(var(--blur-pop)); }
.ts-item.ts-enter-active { transition: transform var(--spring-toast-dur) var(--spring-toast), opacity var(--dur-2) var(--ease-out), filter var(--dur-dialog-in) var(--ease-dialog-in); }
/* Out: back through the edge, quickly. */
.ts-item.ts-leave-active { transition: transform var(--dur-dialog-out) var(--ease-dialog-out), opacity var(--dur-dialog-out) var(--ease-dialog-out); }
.ts-item.ts-leave-to { opacity: 0; transform: translateY(100%) scale(.96); }
</style>
