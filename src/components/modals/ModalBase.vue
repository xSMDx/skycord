<script setup lang="ts">
/**
 * The shared modal shell.
 *
 * Desktop: a centred dialog. Phone: a bottom sheet, because a centred box on a
 * 390px screen is a desktop dialog wearing a smaller suit — it floats with dead
 * margins, its controls sit mid-screen out of thumb reach, and it has no
 * gesture to dismiss. A sheet rises from the edge the thumb is already at, and
 * you throw it away rather than hunting for an X.
 *
 * Doing this HERE converts every modal built on ModalBase at once, and means
 * one implementation of the drag physics rather than one per modal.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick, provide } from 'vue'
import { useViewport } from '@/composables/useViewport'
import { useSheetDrag } from '@/composables/useSheetDrag'
import { motionMode, springCurve, PALETTE } from '@/motion'

const props = defineProps<{
  title?: string
  width?: string
  /** Stack above another modal. EditField opens on top of Settings, which
   *  already owns an overlay — without this it would render underneath it. */
  z?: number
  /** Desktop placement. 'top' is for command-palette-style surfaces (the quick
   *  switcher) that belong high on screen near the typing focus. Ignored on a
   *  phone, where everything is a sheet at the bottom edge. */
  align?: 'center' | 'top'
  /** Asked first when Escape reaches the dialog. True means the content used it
   *  — to step out of a mode of its own, like the music room's selection — and
   *  the dialog stays open. Without one, or when it answers false, Escape closes. */
  escapeGuard?: () => boolean
  /** How it opens on a desktop (owner-approved O-01, O-02). 'dialog' tips
   *  upright out of the screen on a spring; 'fade' only fades and sharpens,
   *  for keyboard surfaces like the quick switcher. Phones use the sheet. */
  motion?: 'dialog' | 'fade'
}>()
const emit = defineEmits<{ close: [] }>()

/**
 * Dismissal is two steps, because the parent owns the mount.
 *
 * Every caller renders this as `<ModalBase v-if="showX" @close="showX = false">`,
 * so emitting `close` directly unmounts this component on the same tick and
 * any leave transition inside it is destroyed before it can play. That is why
 * 21 modals entered over 180ms and then vanished between two frames.
 *
 * So: `requestClose` lowers our own flag, the leave transition runs, and only
 * `@after-leave` emits `close` for the parent to unmount us. No timeout —
 * the transition itself is the clock.
 *
 * Slot content that wants the same treatment injects `modalClose` instead of
 * emitting its own close upward; anything still emitting upward gets the old
 * instant unmount, which is a smaller gap than it was but not yet zero.
 */
const shown = ref(false)
onMounted(() => { shown.value = true })
const requestClose = () => { shown.value = false }
provide('modalClose', requestClose)
// The modal that renders this shell cannot inject what the shell provides —
// it is the shell's parent, not its child — so it gets the same thing by ref.
defineExpose({ requestClose })

const { isMobile } = useViewport()
const sheet = ref<HTMLElement | null>(null)

const drag = useSheetDrag(
  () => sheet.value?.getBoundingClientRect().height ?? 0,
  () => requestClose(),
)

// A sheet that was dragged partway and reopened must start at rest.
watch(isMobile, () => drag.reset())

const sheetStyle = computed(() =>
  isMobile.value && drag.offset.value
    ? { transform: `translateY(${drag.offset.value}px)` }
    : undefined)

/**
 * Making the dialog a dialog.
 *
 * Nineteen modals are built on this shell, and none of them announced
 * itself as one: no role, no name, and -- the part that actually strands
 * someone -- no containment. Tab from inside an open modal walked straight
 * out into the app behind the overlay, where the focus ring was invisible
 * under a 75% black scrim and every control it landed on was one the user
 * had just been told they could not reach.
 *
 * Fixed once here rather than nineteen times, which is also why the name is
 * derived rather than required: most of these modals already render their
 * own heading, so the shell adopts that heading as the accessible name
 * instead of asking every caller to repeat it in a prop.
 */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),\
select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

const labelId = ref('')
let restoreTo: HTMLElement | null = null

// offsetParent is null for anything display:none, which is how the modals
// hide their own conditional rows -- a tab stop the eye cannot see is worse
// than no tab stop.
const focusables = () => Array.from(
  sheet.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []
).filter(el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')

const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') { e.stopPropagation(); if (props.escapeGuard?.()) return; requestClose(); return }
  if (e.key !== 'Tab') return
  // A cascade panel is teleported to body, so it is visually inside this
  // dialog but a DOM sibling of it. Let its own rows take the focus.
  if ((e.target as HTMLElement)?.closest?.('[data-anchored-panel]')) return

  const f = focusables()
  if (!f.length) { e.preventDefault(); sheet.value?.focus(); return }
  const first = f[0], last = f[f.length - 1]
  const a = document.activeElement
  const outside = !sheet.value?.contains(a)
  if (e.shiftKey ? (a === first || outside) : (a === last || outside)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
  }
}

onMounted(async () => {
  restoreTo = document.activeElement as HTMLElement | null
  await nextTick()
  const root = sheet.value
  if (!root) return
  // A caller-supplied title wins; otherwise adopt the heading the modal
  // already draws, so the name matches what is on screen.
  if (!props.title) {
    const h = root.querySelector('h1,h2,h3')
    if (h) {
      if (!h.id) h.id = `mb-t-${Math.random().toString(36).slice(2, 9)}`
      labelId.value = h.id
    }
  }
  const auto = root.querySelector<HTMLElement>('[autofocus]')
  ;(auto || focusables()[0] || root).focus()
})

// Coming back out where you went in. Without this, dismissing a modal drops
// focus on <body> and the next Tab restarts from the top of the app.
onBeforeUnmount(() => {
  if (restoreTo && document.contains(restoreTo)) { restoreTo.focus(); return }
  // What opened it is gone (the row of someone just kicked). Then the dialog
  // underneath takes it, or the next Tab would start in the app behind both.
  const under = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].filter(d => d !== sheet.value)
  under[under.length - 1]?.focus()
})

/**
 * How long Vue keeps the enter and leave classes: as long as the slowest part
 * runs (the dialog spring, the 400ms fade, the phone sheet), so the classes
 * never come off mid-motion, and never forever (see the template).
 */
const durations = computed(() => {
  const m = motionMode()
  if (m.snap) return { enter: 1, leave: 1 }
  const ms = isMobile.value
    ? { enter: 340, leave: 240 }
    : { enter: Math.max(400, props.motion === 'fade' ? 0 : springCurve(PALETTE.dialog).durationMs), leave: 200 }
  return { enter: Math.round(ms.enter * m.timeScale), leave: Math.round(ms.leave * m.timeScale) }
})
</script>

<template>
  <Teleport to="body">
    <!-- :duration is explicit rather than sniffed. Vue otherwise infers the
         leave length from a transitionend, and a leave that never fires one
         -- a no-op property change, a hidden tab that is not compositing --
         would mean @after-leave never runs and the modal stays mounted
         forever. Stuck open is a worse failure than no animation. -->
    <Transition
      name="mb" appear :duration="durations"
      @after-leave="emit('close')"
    >
    <div
      v-if="shown"
      class="overlay"
      :class="{ mobile: isMobile, top: align === 'top' && !isMobile }"
      :style="z ? { zIndex: z } : undefined"
      @mousedown.self="requestClose"
    >
      <div
        ref="sheet"
        class="modal"
        :class="{ sheet: isMobile, dragging: drag.dragging.value, 'm-dialog': !isMobile && motion !== 'fade', 'm-fade': !isMobile && motion === 'fade' }"
        :style="[isMobile ? sheetStyle : (width ? { width } : {})]"
        role="dialog"
        aria-modal="true"
        :aria-label="title || undefined"
        :aria-labelledby="!title && labelId ? labelId : undefined"
        tabindex="-1"
        @keydown="onKey"
      >
        <!-- The handle is the drag surface. Confining it here means a drag
             never starts on a control the user meant to press. -->
        <div
          v-if="isMobile"
          class="m-grab"
          @pointerdown="drag.onPointerDown"
          @pointermove="drag.onPointerMove"
          @pointerup="drag.onPointerUp"
          @pointercancel="drag.onPointerUp"
        >
          <span class="m-handle" />
        </div>
        <slot />
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* ── Dismissal, at last ───────────────────────────────────────────────────
   Enter and exit travel the SAME path — a sheet that rises from the bottom
   leaves to the bottom, a dialog that lifts settles back down. Anything else
   reads as two unrelated events. */
/* The room behind dims and softens (owner-approved O-01): tint plus a 4px
   backdrop blur, in over 400ms, out in 200ms. Phones keep a plain scrim. */
.mb-enter-active            { transition: opacity var(--dur-dialog-in) var(--ease-dialog-in), backdrop-filter var(--dur-dialog-in) var(--ease-dialog-in), -webkit-backdrop-filter var(--dur-dialog-in) var(--ease-dialog-in); }
.mb-leave-active            { transition: opacity var(--dur-dialog-out) var(--ease-dialog-out), backdrop-filter var(--dur-dialog-out) var(--ease-dialog-out), -webkit-backdrop-filter var(--dur-dialog-out) var(--ease-dialog-out); }
.mb-enter-from, .mb-leave-to{ opacity: 0; -webkit-backdrop-filter: blur(0px); backdrop-filter: blur(0px); }

/* Dialog: tips upright out of the screen. It starts tilted 20° in
   perspective at 80% and a little blurred, rises on the dialog spring while
   opacity and blur clear over 400ms, and returns to that pose in 200ms. */
.mb-enter-active .modal.m-dialog { transition:
  transform var(--spring-dialog-dur) var(--spring-dialog),
  opacity var(--dur-dialog-in) var(--ease-dialog-in), filter var(--dur-dialog-in) var(--ease-dialog-in); }
.mb-leave-active .modal.m-dialog { transition:
  transform var(--dur-dialog-out) var(--ease-dialog-out),
  opacity var(--dur-dialog-out) var(--ease-dialog-out), filter var(--dur-dialog-out) var(--ease-dialog-out); }
.mb-enter-from .modal.m-dialog,
.mb-leave-to   .modal.m-dialog { opacity: 0; filter: blur(var(--blur-pop)); transform: perspective(500px) rotateX(-20deg) rotateY(0deg) scale(.8); }

/* Fade (owner-approved O-02): keyboard surfaces only fade and sharpen. */
.mb-enter-active .modal.m-fade { transition: opacity var(--dur-dialog-in) var(--ease-dialog-in), filter var(--dur-dialog-in) var(--ease-dialog-in); }
.mb-leave-active .modal.m-fade { transition: opacity var(--dur-dialog-out) var(--ease-dialog-out), filter var(--dur-dialog-out) var(--ease-dialog-out); }
.mb-enter-from .modal.m-fade,
.mb-leave-to   .modal.m-fade { opacity: 0; filter: blur(var(--blur-pop)); }

/* The sheet keeps its own path: straight down, no scale. */
.mb-enter-from .modal.sheet,
.mb-leave-to   .modal.sheet   { opacity: 1; transform: translateY(100%); }
.mb-enter-active .modal.sheet { transition: transform var(--dur-4) var(--ease-out); }
.mb-leave-active .modal.sheet { transition: transform var(--dur-3) var(--ease-in); }

/* A sheet under the finger must not fight the finger. */
.mb-enter-active .modal.dragging,
.mb-leave-active .modal.dragging { transition:none; }

@media (prefers-reduced-motion: reduce) {
  .mb-enter-from .modal, .mb-leave-to .modal,
  .mb-enter-from .modal.sheet, .mb-leave-to .modal.sheet { transform: none; }
}
.overlay {
  position: fixed; inset: 0;
  background: var(--scrim);
  -webkit-backdrop-filter: blur(var(--blur-pop));
  backdrop-filter: blur(var(--blur-pop));
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}
/* The shell takes focus when a dialog has no controls of its own. A ring
   around the whole box is noise -- the containment is the point, not the ring. */
.modal:focus { outline: none; }
.modal {
  background: var(--bg-panel);
  border-radius: var(--edge-xl);
  width: 480px;
  max-width: 95vw;
  max-height: 90vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-lg);
}

/* ── Phone: bottom sheet ──────────────────────────────────────────────── */
.overlay.top { align-items: flex-start; padding-top: 15vh; }
.overlay.mobile { align-items: flex-end; padding-top: 0; -webkit-backdrop-filter: none; backdrop-filter: none; }
.modal.sheet {
  width: 100%; max-width: none;
  /* Not 100%: leaving the top of the screen uncovered keeps the app visible
     behind the sheet, so it reads as a layer over your place rather than a
     new screen you navigated to. */
  max-height: 88vh;
  border-radius: 18px 18px 0 0;
  /* The sheet owns the bottom edge, so it owns the home indicator inset. */
  padding-bottom: env(safe-area-inset-bottom);
  /* Let go after a drag, it settles on the sheet spring (owner-approved O-08). */
  transition: transform var(--spring-sheet-dur) var(--spring-sheet);
}
/* While a finger is down the drag IS the position — easing it would put the
   sheet behind the thumb. */
.modal.sheet.dragging { transition:none; }

.m-grab {
  flex-shrink: 0; padding: 8px 0 2px;
  touch-action: none;           /* this strip owns vertical drags */
  cursor: grab;
}
.m-handle {
  display: block; width: 36px; height: 4px; margin: 0 auto;
  background: var(--text-faint); border-radius: 2px; opacity: .6;
}

@media (prefers-reduced-motion: reduce) {
  .modal, .modal.sheet { animation: none; transition:none; }
  .overlay { animation: none; }
}
</style>
