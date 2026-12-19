<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
/**
 * The single context menu surface. Mounted ONCE at the app root; every
 * right-clickable target drives it through useContextMenu's openMenu().
 *
 * Everything a menu needs lives here so no menu has to reimplement it:
 * positioning that flips near the viewport edge (the old per-menu version
 * hardcoded `innerWidth - 230`, which mispositions any menu of a different
 * size), click-away, Escape, arrow-key navigation and focus return.
 */
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { Check, ChevronRight, ChevronLeft } from 'lucide-vue-next'
import { useViewport } from '@/composables/useViewport'
import { useSheetDrag } from '@/composables/useSheetDrag'
import { menu, menuItems as items, closeMenu, isSeparator, isSlider, isAction, hasSubmenu, resolveSubmenu, menuGroups, navigableIndices, actionOrdinal, type MenuAction, type MenuItem } from '@/composables/useContextMenu'
import { applyClickOrigin } from '@/composables/useClickOrigin'
import { useSharedHighlight, staggerIn, tweenAnimate } from '@/motion'

const el   = ref<HTMLElement | null>(null)
const subEl = ref<HTMLElement | null>(null)
const pos  = ref({ x: 0, y: 0 })
const active = ref(-1)

// Open submenu: which row owns it and where the flyout sits. The ROWS are not
// stored: they are derived from the owning row each time (subItems), so a
// submenu built from live state (Roles ▸ ticks) follows it while open.
const sub = ref<{ index: number; x: number; y: number } | null>(null)

// ── Mobile: the menu is a bottom sheet, not a popover ───────────────────────
// A cursor-anchored popover has no meaning on a touch screen — there's no
// cursor to anchor to, and a menu pinned to wherever your thumb landed can
// open half off-screen or under it. It comes up from the bottom edge instead,
// where a thumb already is.
const { isMobile } = useViewport()

/**
 * Submenus DRILL on a phone rather than flying out sideways: there is no room
 * beside a full-width sheet, and a floating child popover over a sheet reads
 * as two competing surfaces. Holds the submenu currently being shown.
 */
const drill = ref<{ label: string; index: number } | null>(null)

/** The rows of the submenu owned by the row at `index`, read from the live
 *  items and resolved inside the caller's computed, so what that function reads
 *  is tracked. Empty when the row has none (or the menu changed under it). */
const submenuAt = (index: number): MenuItem[] => {
  const it = items.value[index]
  return it && isAction(it) ? resolveSubmenu(it) : []
}
/** What the flyout shows. */
const subItems = computed<MenuItem[]>(() => submenuAt(sub.value?.index ?? -1))
/** What the sheet is currently listing — the menu, or a submenu drilled into. */
const rows = computed<MenuItem[]>(() => drill.value ? submenuAt(drill.value.index) : items.value)

/** What the menu and the flyout render: the rows in groups, each label over
 *  only the rows it names (see menuGroups). */
const groups    = computed(() => menuGroups(rows.value))
const subGroups = computed(() => menuGroups(subItems.value))

// Physics live in useSheetDrag, shared with ModalBase.
const sheetDrag = useSheetDrag(
  () => el.value?.getBoundingClientRect().height ?? 0,
  () => closeMenu(),
)
const sheetY = sheetDrag.offset
const sheetDragging = sheetDrag.dragging
const onSheetDown = sheetDrag.onPointerDown
const onSheetMove = sheetDrag.onPointerMove
const onSheetUp   = sheetDrag.onPointerUp

// Reset per-open state, or the next menu inherits the last one's drill depth
// and a half-finished drag offset.
watch(() => menu.open, (open) => {
  if (open) { drill.value = null; sheetDrag.reset() }
})
const subActive = ref(-1)

// Separators, sliders, sections and disabled rows are skipped by the arrow
// keys rather than swallowing a keypress.
const navigable = () => navigableIndices(items.value)

const GAP = 8   // keep this far from the viewport edge

// A range input has no native "filled" side, so the track is a gradient with a
// hard stop at the current value.
const sliderFill = (item: { value: number; min?: number; max?: number }) => {
  const min = item.min ?? 0, max = item.max ?? 200
  const pct = max === min ? 0 : ((item.value - min) / (max - min)) * 100
  return `linear-gradient(to right, var(--accent) 0 ${pct}%, var(--track) ${pct}% 100%)`
}

// Measure AFTER render: the menu's size depends on its items, so it can only be
// clamped once it exists. Until then it's rendered invisible to avoid a flash at
// the unclamped position.
const place = async () => {
  pos.value = { x: menu.x, y: menu.y }
  await nextTick()
  const n = el.value; if (!n) return
  // offsetWidth/Height, NOT getBoundingClientRect: the open animation starts at
  // scale(.94), and a rect measured mid-animation reports the menu smaller than
  // it really is — so the clamp under-corrects and the menu still overhangs the
  // edge once the animation settles.
  const w = n.offsetWidth, h = n.offsetHeight
  const vw = window.innerWidth, vh = window.innerHeight
  let { x, y } = menu
  // Flip to the other side of the cursor when there isn't room, then clamp so a
  // menu taller than the viewport is still reachable.
  if (x + w > vw - GAP) x = Math.max(GAP, x - w)
  if (y + h > vh - GAP) y = Math.max(GAP, y - h)
  pos.value = { x, y }
}

// The menu flips to the other side of the cursor when it would overhang, so
// the corner it should grow from is whichever one still touches the pointer.
// Derived from the flip rather than assumed, or a menu opened near the
// bottom-right of the screen would expand away from the click that made it.
const origin = computed(() => {
  const px = pos.value.x, py = pos.value.y
  return `${py < menu.y ? 'bottom' : 'top'} ${px < menu.x ? 'right' : 'left'}`
})

watch(() => menu.open, async (open) => {
  if (!open) { active.value = -1; closeSub(); return }
  await place()
  el.value?.focus()
})

// ── Submenus (Mute ▸ durations) ─────────────────────────────────────────────
const closeSub = () => { sub.value = null; subActive.value = -1 }

// Opens to the right of the parent row, flipping to its left when there isn't
// room. Anchored to the ROW, not the cursor, so it lines up with what opened it.
const openSub = async (index: number, rowEl: HTMLElement) => {
  if (sub.value?.index === index) return
  const r = rowEl.getBoundingClientRect()
  sub.value = { index, x: r.right - 4, y: r.top - 6 }
  subActive.value = -1
  await nextTick()
  const n = subEl.value; if (!n) return
  const w = n.offsetWidth, h = n.offsetHeight
  let { x, y } = sub.value
  // Flip across the PARENT so the flyout never lands on top of it.
  if (x + w > window.innerWidth - GAP)  x = Math.max(GAP, r.left + 4 - w)
  if (y + h > window.innerHeight - GAP) y = Math.max(GAP, window.innerHeight - GAP - h)
  sub.value = { ...sub.value, x, y }
}

const onRowEnter = (i: number, item: MenuAction, e: MouseEvent) => {
  // Hover means nothing on a touch screen, and letting it fire would open a
  // flyout the moment a finger grazes a row while scrolling.
  if (isMobile.value) return
  active.value = i
  if (hasSubmenu(item)) void openSub(i, e.currentTarget as HTMLElement)
  else closeSub()   // moving onto a plain row dismisses a sibling's flyout
}

const select = (item: MenuAction) => {
  if (item.disabled) return
  // A submenu parent has no action of its own — clicking it just opens the
  // flyout, so swallow the click rather than closing the whole menu.
  if (hasSubmenu(item)) {
    // The phone drills into the row by its index in the live items.
    const index = items.value.indexOf(item)
    if (isMobile.value && index >= 0) drill.value = { label: item.label, index }
    return
  }
  if (item.keepOpen) { void item.onSelect?.(); return }   // toggles stay open
  // A checkable choice shows its tick for a moment before the menu goes.
  if (item.check !== undefined) { void item.onSelect?.(); setTimeout(closeMenu, 250); return }
  closeMenu()
  void item.onSelect?.()
}

const move = (dir: 1 | -1) => {
  const nav = navigable(); if (!nav.length) return
  const at = nav.indexOf(active.value)
  active.value = nav[(at + dir + nav.length) % nav.length] ?? nav[0]
  closeSub()
}

const subNavigable = () => navigableIndices(subItems.value)

const onKey = (e: KeyboardEvent) => {
  if (!menu.open) return

  // While a flyout is open the arrows drive IT, so keyboard users aren't stuck
  // moving the parent selection underneath an open submenu.
  if (sub.value) {
    const nav = subNavigable()
    switch (e.key) {
      case 'Escape':
      case 'ArrowLeft': e.preventDefault(); closeSub(); el.value?.focus(); return
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault()
        const dir = e.key === 'ArrowDown' ? 1 : -1
        const at  = nav.indexOf(subActive.value)
        subActive.value = nav[(at + dir + nav.length) % nav.length] ?? nav[0]
        return
      }
      case 'Enter':
      case ' ': {
        const it = subItems.value[subActive.value]
        if (it && isAction(it)) { e.preventDefault(); select(it) }
        return
      }
    }
    return
  }

  switch (e.key) {
    case 'Escape':    e.preventDefault(); closeMenu(); break
    case 'ArrowDown': e.preventDefault(); move(1);  break
    case 'ArrowUp':   e.preventDefault(); move(-1); break
    case 'Home':      e.preventDefault(); active.value = navigable()[0] ?? -1; break
    case 'End':       e.preventDefault(); active.value = navigable().slice(-1)[0] ?? -1; break
    case 'ArrowRight': {
      // → opens the flyout on a submenu row, mirroring native menus.
      const it = items.value[active.value]
      if (it && hasSubmenu(it)) {
        e.preventDefault()
        const row = el.value?.querySelectorAll('.cm-row')[actionOrdinal(items.value, active.value)] as HTMLElement | undefined
        if (row) void openSub(active.value, row)
      }
      break
    }
    case 'Enter':
    case ' ': {
      const it = items.value[active.value]
      if (it && isAction(it)) { e.preventDefault(); select(it) }
      break
    }
  }
}

// Scrolling or resizing would leave the menu stranded next to nothing.
const onDismiss = () => closeMenu()

// Click-away WITHOUT a backdrop element.
//
// A full-screen backdrop is the easy way to catch outside clicks, and it costs
// two real bugs: it swallows the click that dismisses it — so opening a menu
// and then clicking a conversation needs two clicks, the first only closing the
// menu — and being a stacking-context sibling it covered the incoming-call
// modal, which sits lower. Listening on the document instead means there is
// nothing over the app: the dismissing click lands on whatever you aimed at.
const onDocPointerDown = (e: PointerEvent) => {
  if (!menu.open) return
  const t = e.target as Node
  if (el.value?.contains(t) || subEl.value?.contains(t)) return
  closeMenu()
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onDismiss)
  window.addEventListener('scroll', onDismiss, true)
  // Capture phase: close before the app's own handlers run, so a click never
  // acts on a stale menu — but the event still reaches its target.
  document.addEventListener('pointerdown', onDocPointerDown, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onDismiss)
  window.removeEventListener('scroll', onDismiss, true)
  document.removeEventListener('pointerdown', onDocPointerDown, true)
})

/**
 * Grow out of the click that summoned the menu.
 *
 * originFor clamps into the menu's own box, which matters here: the menu flips
 * when it would leave the viewport, and an unclamped origin on a flipped menu
 * swings it in from off-screen instead of opening it.
 */
const onBeforeEnter = (el: Element) => {
  const panel = el as HTMLElement
  if (!panel.classList.contains('sheet')) applyClickOrigin(panel)
}

/*
 * Owner-approved O-04 (animate-ui's context menu): the rows unfold one after
 * another as the menu grows (33ms apart, 8px in from the right, out of a soft
 * blur), and one accent surface glides behind the row you point at or arrow
 * to. The phone sheet keeps its own rise and per-row press.
 */
const onEnter = (node: Element) => {
  const panel = node as HTMLElement
  if (panel.classList.contains('sheet')) return
  const rows = [...panel.querySelectorAll<HTMLElement>('.cm-row, .cm-section, .cm-slider')]
  // Let each go when it ends, so no row keeps a filter.
  staggerIn(rows).forEach(a => a.finished.then(() => a.cancel(), () => {}))
}
const ROW = '.cm-row:not(.disabled)'
const hl = useSharedHighlight(el, ROW)
const subHl = useSharedHighlight(subEl, ROW)
// The row the surface is actually on: only that label takes the on-accent
// colour, so a label is never on-accent over the bare panel (a submenu open,
// the pointer gone, a phone sheet's sticky :hover).
const litMain = computed(() => Number(hl.current.value?.getAttribute('data-i') ?? -1))
const litSub = computed(() => Number(subHl.current.value?.getAttribute('data-j') ?? -1))
const rowAt = (panel: HTMLElement | null, list: MenuItem[], i: number) =>
  i < 0 ? null : (panel?.querySelectorAll<HTMLElement>('.cm-row')[actionOrdinal(list, i)] ?? null)
watch(active, i => nextTick(() => {
  const row = rowAt(el.value, items.value, i)
  if (row && !isMobile.value && !row.classList.contains('disabled')) hl.to(row)
}))
// A flyout whose owner stops having rows has nothing left to show.
watch(subItems, (rows) => { if (sub.value && !rows.length) closeSub() })
watch(subActive, i => nextTick(() => {
  const row = rowAt(subEl.value, subItems.value, i)
  if (row && !row.classList.contains('disabled')) subHl.to(row)
}))
// A toggle that turns on draws its tick (300ms) rather than popping it in.
watch(() => items.value.map(it => (isAction(it) ? !!it.check : false)), (now, was) => {
  if (!menu.open || !was) return
  now.forEach((on, i) => {
    if (!on || was[i]) return
    const path = rowAt(el.value, items.value, i)?.querySelector('.cm-check path, .cm-check polyline')
    if (path) tweenAnimate(path, [{ strokeDasharray: '24', strokeDashoffset: 24 }, { strokeDasharray: '24', strokeDashoffset: 0 }], { duration: 300, easing: 'ease-out', fill: 'none' })
  })
}, { flush: 'post' })
</script>

<template>
  <Teleport to="body">
    <!-- Scrim, mobile only: a sheet needs something to sit against, and a
         tappable area to dismiss into that isn't a 44px target. -->
    <Transition name="cm-scrim">
      <div v-if="menu.open && isMobile" class="cm-scrim" @click="closeMenu" @contextmenu.prevent />
    </Transition>
    <Transition name="cm" :duration="{ enter: 220, leave: 140 }" @before-enter="onBeforeEnter" @enter="onEnter">
    <div
      v-if="menu.open"
      ref="el"
      class="cm"
      :class="{ sheet: isMobile, dragging: sheetDragging }"
      tabindex="-1"
      role="menu"
      :style="[
        isMobile
          ? { transform: sheetY ? `translateY(${sheetY}px)` : undefined }
          : { left: pos.x + 'px', top: pos.y + 'px' },
        // The sheet rises from the bottom edge, so it has no cursor to grow out of.
        isMobile ? {} : { transformOrigin: origin },
      ]"
      @click.stop
      @contextmenu.prevent.stop
    >
      <!-- Grab area: the handle and the title row are the drag surface, so a
           drag never starts on a row you meant to tap. -->
      <div
        v-if="isMobile"
        class="cm-grab"
        @pointerdown="onSheetDown" @pointermove="onSheetMove"
        @pointerup="onSheetUp" @pointercancel="onSheetUp"
      >
        <span class="cm-handle" />
        <button v-if="drill" class="cm-back" @click.stop="drill = null">
          <ChevronLeft :size="16" :stroke-width="2.25" /> {{ drill.label }}
        </button>
      </div>

      <!-- Escape hatch for menus that aren't a list of rows (the message menu's
           quick-reaction strip is the one real case). -->
      <slot v-if="!drill" name="header" />

      <div
        v-for="(group, g) in groups" :key="g"
        class="cm-group"
        :role="group.label ? 'group' : undefined"
        :aria-labelledby="group.label ? `cm-sec-${g}` : undefined"
      >
        <!-- Hidden from assistive tech because the group is named BY it: read
             once as the group's name, not again as stray text between rows. -->
        <div v-if="group.label" :id="`cm-sec-${g}`" class="cm-section" aria-hidden="true">{{ group.label }}</div>
        <template v-for="{ item, index: i } in group.rows" :key="i">
          <div v-if="isSeparator(item)" class="cm-sep" />
          <!-- Slider: a live control, so clicks inside must NOT close the menu. -->
          <div v-if="isSlider(item)" class="cm-slider" @click.stop>
            <div class="cm-slider-top">
              <span>{{ item.label }}</span>
              <span class="cm-slider-val">{{ (item.format ?? (v => String(v)))(item.value) }}</span>
            </div>
            <SpringSlider
                   :min="item.min ?? 0" :max="item.max ?? 200" :value="item.value"
                   :aria-label="item.label"
                   :aria-describedby="item.hint ? `cm-hint-${i}` : undefined"
                   :style="{ background: sliderFill(item) }"
                   @input="item.onInput(+($event.target as HTMLInputElement).value)" />
            <span v-if="item.hint" :id="`cm-hint-${i}`" class="cm-slider-hint">{{ item.hint }}</span>
          </div>
          <!-- A positive `isAction` guard rather than v-else: type narrowing does
               not carry across a v-if/v-else chain, so under v-else this branch
               still sees the whole union and every action-only field below is
               unchecked. Same runtime behaviour, real coverage. -->
          <button
            v-if="isAction(item)"
            class="cm-row"
            role="menuitem"
            :class="{ danger: item.danger, active: i === active, disabled: item.disabled, lit: i === litMain }"
            :data-i="i"
            :disabled="item.disabled"
            :aria-haspopup="item.submenu ? 'menu' : undefined"
            :aria-expanded="item.submenu ? sub?.index === i : undefined"
            @click="select(item)"
            @mouseenter="onRowEnter(i, item, $event)"
          >
            <component :is="item.icon" v-if="item.icon" :size="16" :stroke-width="1.5" />
            <span class="cm-label">{{ item.label }}</span>
            <Check v-if="item.check" :size="14" :stroke-width="2.25" class="cm-check" />
            <ChevronRight v-if="item.submenu" :size="12" :stroke-width="2.25" class="cm-caret" />
          </button>
        </template>
      </div>
    </div>
    </Transition>

    <!-- Submenu flyout. A sibling of the parent menu, not a child, so it can't
         be clipped by the parent's rounded corners or overflow. -->
    <Transition name="cm" :duration="{ enter: 220, leave: 140 }" @before-enter="onBeforeEnter" @enter="onEnter">
    <div
      v-if="sub && !isMobile"
      ref="subEl"
      class="cm cm-sub"
      role="menu"
      :style="{
        left: sub.x + 'px', top: sub.y + 'px',
        // Unfolds from the parent row rather than from its own middle, so the
        // cascade reads as one surface opening out.
        transformOrigin: sub.x >= pos.x ? 'top left' : 'top right',
      }"
      @click.stop
      @contextmenu.prevent.stop
      @mouseleave="closeSub()"
    >
      <div
        v-for="(group, g) in subGroups" :key="g"
        class="cm-group"
        :role="group.label ? 'group' : undefined"
        :aria-labelledby="group.label ? `cm-subsec-${g}` : undefined"
      >
        <!-- Hidden from assistive tech because the group is named BY it: read
             once as the group's name, not again as stray text between rows. -->
        <div v-if="group.label" :id="`cm-subsec-${g}`" class="cm-section" aria-hidden="true">{{ group.label }}</div>
        <template v-for="{ item, index: j } in group.rows" :key="j">
          <div v-if="isSeparator(item)" class="cm-sep" />
          <button
            v-if="isAction(item)"
            class="cm-row"
            role="menuitem"
            :class="{ danger: item.danger, active: j === subActive, disabled: item.disabled, lit: j === litSub }"
            :data-j="j"
            :disabled="item.disabled"
            @click="select(item)"
            @mouseenter="subActive = j"
          >
            <component :is="item.icon" v-if="item.icon" :size="16" :stroke-width="1.5" />
            <span class="cm-label">{{ item.label }}</span>
            <Check v-if="item.check" :size="14" :stroke-width="2.25" class="cm-check" />
          </button>
        </template>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }

/* No backdrop element by design — see onDocPointerDown. Nothing of this
   component ever covers the app, so nothing can swallow a click or hide a
   modal underneath it. */
.cm {
  position: fixed; z-index: 9001;
  background: var(--bg-floor);
  border: 1px solid var(--border);
  border-radius: var(--edge-lg); padding: 6px 0; min-width: 200px; max-width: 280px;
  box-shadow: var(--shadow-md);
  outline: none;
  /* The row highlight is one surface (useSharedHighlight), square like the rows. */
  --hl-bg: var(--accent);
  --hl-radius: 0;
}
/* Grows from the pointer at 90% (owner-approved O-04). */
.cm-enter-active:not(.sheet) { transition: opacity var(--dur-menu) var(--ease-dialog-in), transform var(--dur-menu) var(--ease-dialog-in); }
.cm-enter-from:not(.sheet) { opacity: 0; transform: scale(.9); }
.cm.sheet :deep(.shared-hl) { display: none; }

/* Collapses back toward the cursor it grew from, quicker than it came.
   `animation: none` keeps the sheet's rise from pinning its leave. */
.cm-leave-active {
  animation: none;
  transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in);
}
.cm-leave-to { opacity: 0; transform: scale(.9); }
/* The sheet leaves downward, the way it came up — not by shrinking. */
.cm-leave-to.sheet { transform: translateY(100%); opacity: 1; }

.cm-scrim-leave-active { transition: opacity var(--dur-exit) var(--ease-in); }
.cm-scrim-leave-to     { opacity: 0; }
/* ── Mobile: bottom sheet ──────────────────────────────────────────────────
   Anchoring a menu to a tap point is a desktop idea. On a phone it comes up
   from the bottom edge, full width, where the thumb already is and where
   nothing can push it off-screen. */
.cm-scrim {
  position: fixed; inset: 0; z-index: 9000;
  background: var(--scrim);
  animation: cm-scrim-in var(--dur-2) var(--ease-out);
}
@keyframes cm-scrim-in { from { opacity: 0 } to { opacity: 1 } }

.cm.sheet {
  left: 0; right: 0; bottom: 0; top: auto;
  width: 100%; min-width: 0; max-width: none;
  border: none; border-top: 1px solid var(--border);
  border-radius: 16px 16px 0 0;
  padding: 0 0 max(8px, env(safe-area-inset-bottom));
  max-height: 75vh; overflow: hidden auto;
  animation: cm-sheet-up var(--dur-3) var(--ease-out);
  /* No transition while a finger is on it: the drag IS the position, and
     easing it would put the sheet behind the thumb. */
  /* Let go after a drag, it settles on the sheet spring (owner-approved O-08). */
  transition: transform var(--spring-sheet-dur) var(--spring-sheet);
}
.cm.sheet.dragging { transition:none; }
@keyframes cm-sheet-up { from { transform: translateY(100%) } to { transform: translateY(0) } }

.cm-grab {
  position: sticky; top: 0; z-index: 1;
  background: var(--bg-floor);
  padding: 8px 0 4px;
  touch-action: none;          /* the sheet owns vertical drags here */
  cursor: grab;
}
.cm-handle {
  display: block; width: 36px; height: 4px; margin: 0 auto;
  background: var(--text-faint); border-radius: 2px; opacity: .6;
}
.cm-back {
  display: flex; align-items: center; gap: 4px;
  width: 100%; min-height: 44px; padding: 0 14px;
  background: none; border: none; cursor: pointer;
  color: var(--text-2); font-size: 13px; font-weight: 600;
}
.cm-back:active { color: var(--text-1); }

/* Rows get real touch targets. 8px 14px is a mouse-sized row. */
.cm.sheet .cm-row {
  min-height: 48px; padding: 0 18px; font-size: 15px; gap: 14px;
}
.cm.sheet .cm-row:active { background: var(--hover); }
.cm.sheet .cm-sep { margin: 4px 0; }
.cm.sheet .cm-slider { padding: 10px 18px; }
.cm.sheet .cm-section { padding: 12px 18px 6px; }

@media (prefers-reduced-motion: reduce) {
  .cm.sheet { animation: none; transition:none; }
  .cm-scrim { animation: none; }
}


.cm-sep { height: 1px; background: var(--divider); margin: 4px 0; }

/* A group's name, in DESIGN.md's section-label style. Not a row: no hover, no
   pointer, and the arrow keys pass over it. --text-2 on --bg-floor measures
   9.60:1 default, 6.37:1 light, 4.97:1 light-dim (the lowest). */
.cm-section {
  padding: 8px 14px 4px;
  font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-2);
  cursor: default; user-select: none;
}

.cm-row {
  position: relative;
  display: flex; align-items: center; gap: 10px;
  padding: 8px 14px; font-size: 14px; color: var(--text-1);
  width: 100%; text-align: left;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
/* Hover and keyboard focus share one surface (useSharedHighlight); the label
   takes the on-accent colour only on the row that surface is on. */
.cm-row.lit { color: var(--text-on-accent); }
/* The row whose submenu is open, once the pointer is in the submenu: a neutral
   fill, readable on its own. */
.cm-row[aria-expanded="true"]:not(.lit) { background: var(--hover-strong); }
.cm-row.danger                        { color: var(--danger-text); }
.cm-row.danger:hover,
.cm-row.danger.active                 { background: var(--danger); color: var(--text-on-danger); }
.cm-row.disabled                      { color: var(--text-3); cursor: default; }
.cm-row.disabled:hover                { background: none; color: var(--text-3); }
.cm-label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cm-check { flex: none; }
.cm-slider { padding: 8px 14px 10px; display: flex; flex-direction: column; gap: 6px; }
.cm-slider-top {
  display: flex; justify-content: space-between; align-items: baseline;
  font-size: 13px; color: var(--text-2);
}
.cm-slider-val { font-size: 12px; color: var(--text-3); font-variant-numeric: tabular-nums; }
/* DESIGN.md's hint style, at the readout's size and colour beside it. */
.cm-slider-hint { font-size: 12px; line-height: 1.5; color: var(--text-3); }
.cm-slider input[type=range] {
  width: 100%; height: 4px; border-radius: 2px; appearance: none;
  background: var(--track); outline: none; cursor: pointer;
}
.cm-slider input[type=range]::-webkit-slider-thumb {
  appearance: none; width: 13px; height: 13px; border-radius: 50%;
  background: var(--text-1); border: none; cursor: pointer;
}
.cm-caret { flex: none; opacity: .55; }
.cm-row.lit .cm-caret, .cm-row[aria-expanded="true"] .cm-caret { opacity: 1; }
/* Above the parent, so an overlapping flyout is never rendered behind it. */
.cm-sub { z-index: 9002; }
</style>
