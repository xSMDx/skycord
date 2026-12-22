<script setup lang="ts">
/**
 * The app's dropdown. It replaces the browser's own <select> popup, which
 * cannot be styled or moved, with a list that looks and moves like the context
 * menus.
 *
 * It is a "select-only combobox": the trigger is a button that keeps focus the
 * whole time, the list is teleported to <body> so no modal, popover or scroller
 * can clip it, and the arrows move `aria-activedescendant`.
 *
 * On a touch screen it renders a real <select> instead: the phone's own picker
 * has bigger targets, works with the on-screen keyboard and screen readers, and
 * is what a thumb already knows.
 *
 * The root is the control itself, so a caller's class, id, aria-label and the
 * caller's scoped CSS all apply to it, as they did to the <select> it replaces.
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { ChevronDown, Check } from 'lucide-vue-next'
import { useViewport } from '@/composables/useViewport'
import { useSharedHighlight, staggerIn, tweenAnimate, motionMode, EASE_CONTENT } from '@/motion'
import {
  flatten, indexOfValue, firstEnabled, keyAction, placeList,
  type SelectItem, type SelectOption, type SelectValue,
} from './selectModel'

const props = withDefaults(defineProps<{
  modelValue: SelectValue
  options: SelectItem[]
  disabled?: boolean
  /** Off where the caller already draws an arrow, or wants none. */
  chevron?: boolean
  /** Keep the width of the widest option, as a <select> does. Off for a fixed
   *  little control whose options are far wider than it is. */
  fit?: boolean
}>(), { disabled: false, chevron: true, fit: true })

const emit = defineEmits<{ 'update:modelValue': [v: any]; openChange: [open: boolean] }>()

const { isCoarse } = useViewport()

// Only lists this short unfold row by row; a long one would still be arriving
// while you read it (my pick).
const STAGGER_UP_TO = 8
// How long a pause ends a type-ahead word (my pick).
const TYPE_RESET_MS = 500
// The context menu holds a ticked choice this long before closing (O-04).
const PICK_HOLD_MS = 250

const uid = `as-${Math.random().toString(36).slice(2, 8)}`
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const native = ref<HTMLSelectElement | null>(null)

const open = ref(false)
const active = ref(-1)
/** The row just clicked, while its tick is being shown. */
const picked = ref(-1)
const rtl = ref(false)

const flat = computed(() => flatten(props.options))
const rows = computed(() => flat.value.rows)
const sections = computed(() => flat.value.sections)
/** Every option, hidden ones included: what the closed control can name. */
const all = computed<SelectOption[]>(() => props.options.flatMap(o => ('options' in o ? o.options : [o])))
const current = computed(() => all.value.find(o => o.value === props.modelValue))
const selected = computed(() => indexOfValue(rows.value, props.modelValue))
const ticked = computed(() => (picked.value >= 0 ? picked.value : selected.value))

const hl = useSharedHighlight(list, '.as-option', { hover: false })
const lit = computed(() => Number(hl.current.value?.getAttribute('data-i') ?? -1))
const rowEl = (i: number) => list.value?.querySelector<HTMLElement>(`[data-i="${i}"]`) ?? null

// ── Opening and closing ──────────────────────────────────────────────────────
let typed = ''
let typedTimer: ReturnType<typeof setTimeout> | undefined
let holdTimer: ReturnType<typeof setTimeout> | undefined
/** Keyboard opens show the highlight at once; a mouse open waits for hover. */
let openedByKey = false

const openList = (at: number, byKey: boolean) => {
  if (props.disabled || !rows.value.length) return
  openedByKey = byKey
  active.value = at
  picked.value = -1
  rtl.value = !!trigger.value && getComputedStyle(trigger.value).direction === 'rtl'
  open.value = true
}
const close = () => {
  if (!open.value) return
  clearTimeout(holdTimer)
  clearTimeout(typedTimer)
  typed = ''
  open.value = false
  active.value = -1
  hl.hide()
}

const choose = (i: number, byPointer: boolean) => {
  const row = rows.value[i]
  if (!row || row.disabled || picked.value >= 0) return
  if (row.value !== props.modelValue) emit('update:modelValue', row.value)
  if (!byPointer) { close(); return }
  picked.value = i
  drawTick(i)
  holdTimer = setTimeout(close, PICK_HOLD_MS * motionMode().timeScale)
}
const drawTick = (i: number) => nextTick(() => {
  const path = rowEl(i)?.querySelector('.as-check path')
  if (path) tweenAnimate(path, [{ strokeDasharray: '24', strokeDashoffset: 24 }, { strokeDasharray: '24', strokeDashoffset: 0 }], { duration: 300, easing: 'ease-out', fill: 'none' })
})

// ── Pointer ──────────────────────────────────────────────────────────────────
const onClick = (e: MouseEvent) => {
  const el = trigger.value!
  const r = el.getBoundingClientRect()
  // A click on the control's <label> arrives here as a click on the control,
  // still pointing at the label. A native select only takes focus from that.
  const fromLabel = e.detail > 0 && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
  el.focus()   // Safari does not focus a clicked button.
  if (fromLabel) return
  if (open.value) close()
  else openList(selected.value >= 0 ? selected.value : firstEnabled(rows.value), false)
}
const onRowMove = (i: number, e: PointerEvent) => {
  if (e.pointerType === 'touch' || rows.value[i]?.disabled) return
  if (active.value === i && lit.value === i) return
  active.value = i
  const el = rowEl(i)
  if (el) hl.to(el)
}

// ── Keyboard ─────────────────────────────────────────────────────────────────
const remember = (next: string) => {
  typed = next
  clearTimeout(typedTimer)
  typedTimer = setTimeout(() => { typed = '' }, TYPE_RESET_MS)
}
const show = (i: number) => nextTick(() => {
  const el = rowEl(i), box = list.value
  if (!el || !box) return
  if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop
  else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight
  hl.jump(el)
})

const onKeydown = (e: KeyboardEvent) => {
  if (e.isComposing) return
  const action = keyAction(e, { open: open.value, active: active.value, selected: selected.value, rows: rows.value, typed })
  if (!action) {
    // An open list owns the keyboard, as the native popup did.
    if (open.value && !e.ctrlKey && !e.metaKey) e.stopPropagation()
    return
  }
  e.stopPropagation()
  if (action.type === 'choose' && action.passKey) { choose(action.active, false); close(); return }
  e.preventDefault()
  if (action.type === 'close') close()
  else if (action.type === 'choose') { choose(action.active, false); close() }
  else {
    if ('typed' in action && action.typed !== undefined) remember(action.typed)
    if (action.type === 'open') openList(action.active, true)
    else { active.value = action.active; void show(action.active) }
  }
}

// ── Where the list sits ──────────────────────────────────────────────────────
/** Interface zoom scales CSS pixels; rects are in the window's pixels. */
let scale = 1
const place = () => {
  const el = trigger.value, box = panel.value, inner = list.value
  if (!el || !box || !inner) return
  const r = el.getBoundingClientRect()
  box.style.minWidth = `${r.width / scale}px`
  box.style.left = '0px'
  box.style.top = '0px'
  const borders = box.offsetHeight - inner.offsetHeight
  const size = { width: box.offsetWidth * scale, height: (inner.scrollHeight + borders) * scale }
  const p = placeList(r, size, { width: window.innerWidth, height: window.innerHeight }, rtl.value)
  inner.style.maxHeight = `${p.maxHeight / scale - borders}px`
  box.style.left = `${p.left / scale}px`
  box.style.top = `${p.top / scale}px`
  box.style.transformOrigin = `${p.up ? 'bottom' : 'top'} ${p.rtl ? 'right' : 'left'}`
}

/** Is the control still on screen, and not scrolled out of a box around it? */
const triggerShowing = () => {
  const el = trigger.value
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (!r.width || r.bottom <= 0 || r.top >= window.innerHeight) return false
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue
    const c = p.getBoundingClientRect()
    if (r.bottom <= c.top || r.top >= c.bottom) return false
  }
  return true
}
const follow = (e?: Event) => {
  // A scroll inside the list is the list's own (a resize comes from the window).
  if (e && e.target instanceof Node && panel.value?.contains(e.target)) return
  if (triggerShowing()) place()
  else close()
}
const onOutside = (e: PointerEvent) => {
  const t = e.target as Node
  if (trigger.value?.contains(t) || panel.value?.contains(t)) return
  close()
}

const listen = (on: boolean) => {
  const f = on ? 'addEventListener' : 'removeEventListener'
  window[f]('resize', follow)
  window[f]('scroll', follow, true)
  document[f]('pointerdown', onOutside as EventListener, true)
}
watch(open, v => { listen(v); emit('openChange', v) })
onBeforeUnmount(() => {
  clearTimeout(holdTimer)
  clearTimeout(typedTimer)
  listen(false)
  if (open.value) emit('openChange', false)
})
watch(() => props.disabled, d => { if (d) close() })
// Devices and servers arrive while the list is up.
watch(rows, async () => {
  if (!open.value) return
  if (!rows.value.length) { close(); return }
  if (active.value >= rows.value.length) active.value = firstEnabled(rows.value)
  await nextTick()
  place()
  hl.refresh()
})

// ── Motion ───────────────────────────────────────────────────────────────────
// The context menu's arrival (grow from .9 out of the control, rows unfolding),
// with the panel coming into focus; it leaves into blur, quicker.
const AWAY = { opacity: 0, transform: 'scale(.9)', filter: 'blur(4px)' }
const HERE = { opacity: 1, transform: 'none', filter: 'blur(0px)' }
const settle = (a: Animation, done: () => void) => a.finished.then(() => { done() }, () => { done() })

const onEnter = (node: Element, done: () => void) => {
  const box = node as HTMLElement
  // How far one CSS pixel moves the box on screen. Measured by moving it, since
  // offsetWidth is rounded and a ratio of widths drifts by a pixel or two.
  box.style.top = '0px'
  box.style.left = '0px'
  const from = box.getBoundingClientRect().left
  box.style.left = '100px'
  scale = (box.getBoundingClientRect().left - from) / 100 || 1
  place()
  // Open on the chosen row, not on the top of a long list.
  const el = rowEl(active.value), inner = list.value
  if (el && inner) inner.scrollTop = el.offsetTop - (inner.clientHeight - el.offsetHeight) / 2
  const a = tweenAnimate(box, [AWAY, HERE], { duration: 220, easing: EASE_CONTENT })
  settle(a, () => { a.cancel(); done() })
  if (rows.value.length <= STAGGER_UP_TO) {
    const parts = [...box.querySelectorAll('.as-option, .as-section')]
    staggerIn(parts, { x: rtl.value ? -8 : 8 }).forEach(s => s.finished.then(() => s.cancel(), () => {}))
  }
  if (openedByKey && el) nextTick(() => hl.jump(el))
}
const onLeave = (node: Element, done: () => void) => {
  const box = node as HTMLElement
  box.style.pointerEvents = 'none'
  settle(tweenAnimate(box, [HERE, AWAY], { duration: 150, easing: 'cubic-bezier(0,0,.58,1)' }), done)
}

// ── The phone's own picker ───────────────────────────────────────────────────
const nativeIndex = computed(() => all.value.findIndex(o => o.value === props.modelValue))
const nativeItems = computed(() => {
  let n = 0
  return props.options.map(item => ('options' in item
    ? { label: item.label, group: item.options.map(o => ({ ...o, n: n++ })) }
    : { ...item, group: null, n: n++ }))
})
const onNative = async (e: Event) => {
  const o = all.value[Number((e.target as HTMLSelectElement).value)]
  if (o && o.value !== props.modelValue) emit('update:modelValue', o.value)
  await nextTick()
  // The caller may refuse the change; the control shows the truth either way.
  if (native.value) native.value.value = String(nativeIndex.value)
}
</script>

<template>
  <select
    v-if="isCoarse" ref="native" class="app-select-native"
    :value="String(nativeIndex)" :disabled="disabled" @change="onNative"
  >
    <template v-for="(item, i) in nativeItems" :key="i">
      <optgroup v-if="item.group" :label="item.label">
        <option v-for="o in item.group" :key="o.n" :value="String(o.n)" :disabled="o.disabled" :hidden="o.hidden">{{ o.label }}</option>
      </optgroup>
      <option v-else :value="String(item.n)" :disabled="item.disabled" :hidden="item.hidden">{{ item.label }}</option>
    </template>
  </select>

  <button
    v-else ref="trigger" type="button" class="app-select" :class="{ 'as-open': open }"
    role="combobox" aria-haspopup="listbox" :aria-expanded="open"
    :aria-controls="open ? `${uid}-list` : undefined"
    :aria-activedescendant="open && active >= 0 ? `${uid}-o${active}` : undefined"
    :disabled="disabled"
    @click="onClick" @keydown="onKeydown" @keyup.space.prevent @blur="close"
  >
    <span class="as-value">
      <span class="as-current">{{ current?.label ?? '\u00a0' }}</span>
      <!-- Unseen copies in the same cell: the control is as wide as its widest
           option and does not jump when the value changes. -->
      <template v-if="fit"><span v-for="row in rows" :key="row.index" class="as-ghost" aria-hidden="true">{{ row.label }}</span></template>
    </span>
    <ChevronDown v-if="chevron" class="as-chev" :size="14" :stroke-width="2.25" aria-hidden="true" />

    <Teleport to="body">
      <Transition :css="false" @enter="onEnter" @leave="onLeave">
        <!-- Clicks stop here: the list is outside its popover in the DOM, so a
             "click outside closes me" handler there would take it for outside.
             mousedown keeps the focus on the control. -->
        <div
          v-if="open" ref="panel" class="as-panel" :dir="rtl ? 'rtl' : 'ltr'" data-overlay
          @click.stop @mousedown.prevent @contextmenu.prevent @keydown.esc.stop.prevent="close"
        >
          <div :id="`${uid}-list`" ref="list" class="as-list" role="listbox" @pointerleave="hl.leave()">
            <div
              v-for="(section, s) in sections" :key="s"
              :role="section.label ? 'group' : 'presentation'"
              :aria-labelledby="section.label ? `${uid}-g${s}` : undefined"
            >
              <div v-if="section.label" :id="`${uid}-g${s}`" class="as-section" role="presentation">{{ section.label }}</div>
              <div
                v-for="row in section.rows" :id="`${uid}-o${row.index}`" :key="row.index"
                class="as-option" role="option" :data-i="row.index"
                :class="{ lit: lit === row.index, chosen: ticked === row.index, off: row.disabled }"
                :aria-selected="selected === row.index" :aria-disabled="row.disabled || undefined"
                @pointermove="onRowMove(row.index, $event)" @click="choose(row.index, true)"
              >
                <span class="as-label">{{ row.label }}</span>
                <Check v-if="ticked === row.index" class="as-check" :size="14" :stroke-width="2.25" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </button>
</template>

<style scoped>
/* Layout only: colour, border, padding and size stay with the caller's class. */
.app-select {
  display: inline-flex; align-items: center; justify-content: space-between; gap: 8px;
  text-align: start; cursor: pointer;
}
.as-value { flex: 1 1 auto; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
.as-value > span { grid-area: 1 / 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.as-ghost { visibility: hidden; }
.as-chev { flex: none; color: var(--icon); transition: transform var(--dur-2) var(--ease-out); }
.as-open .as-chev { transform: rotate(180deg); }

/* The context menu's surface (ContextMenu's .cm), one layer above it. */
.as-panel {
  position: fixed; left: 0; top: 0; z-index: 9500;
  box-sizing: border-box; max-width: min(420px, calc(100vw - 16px));
  background: var(--bg-floor); color: var(--text-1);
  border: 1px solid var(--border); border-radius: var(--edge-lg);
  box-shadow: var(--shadow-md); overflow: hidden;
  font-family: var(--font-ui); text-align: start;
  --hl-bg: var(--accent);
  --hl-radius: 0;
}
.as-list { position: relative; padding: 6px 0; overflow: hidden auto; overscroll-behavior: contain; }
.as-section {
  position: relative; z-index: 1; padding: 8px 14px 4px;
  font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-2); cursor: default; user-select: none;
}
.as-option {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 10px;
  padding: 8px 14px; font-size: 14px; line-height: 1.4;
  cursor: pointer; user-select: none;
  transition: color var(--dur-1) var(--ease-out);
}
/* The value's row: a fill, no outline. Under the highlight the fill steps
   aside, or it would paint over it. */
.as-option.chosen:not(.lit) { background: var(--hover-strong); }
.as-option.lit { color: var(--text-on-accent); }
.as-option.off { color: var(--text-3); cursor: default; }
.as-option:not(.off):active { box-shadow: inset 0 0 0 100vmax var(--press-veil); }
.as-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.as-check { flex: none; }
</style>
