<script setup lang="ts">
/**
 * Tabs (owner-approved K-04, animate-ui's Tabs). A pill sits behind the tab
 * you are on and glides to the next on the tabs spring. The old panel fades
 * into a soft blur and the new one slides in from the side you moved toward
 * (the same page swap as Settings, src/motion/pages), and the panel area's
 * height glides to the new panel's. Arrow keys, Home and End move between
 * tabs; disabled tabs are skipped.
 *
 * A tab may carry a `count`, drawn after its label with rolling digits (owner's
 * pick tabcount=A, 2026-12-20); the pill measures again when a tab's width
 * changes.
 *
 * `tabs` lists them, `v-model` is the selected id, and the `panel` slot draws
 * the panel for the id it is given. `list-class` / `panels-class` are hooks
 * for the parent's own layout (style them with :deep()).
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { useSharedHighlight, pageOut, pageIn, travelDirection, glideHeight, PALETTE } from '@/motion'
import RollingNumber from './RollingNumber.vue'
import { tabName, widthsChanged } from './tabCount'

export type TabDef = {
  id: string; label: string; disabled?: boolean; title?: string
  /** Drawn after the label; nothing at 0. `countNoun` is what a screen reader hears after the number. */
  count?: number; countNoun?: string
}

const props = defineProps<{ tabs: TabDef[]; modelValue: string; label?: string; listClass?: string; panelsClass?: string }>()
const emit = defineEmits<{ 'update:modelValue': [id: string] }>()

const uid = `at-${Math.random().toString(36).slice(2, 8)}`
const list = ref<HTMLElement | null>(null)
const panels = ref<HTMLElement | null>(null)
const pill = useSharedHighlight(list, '[role="tab"]', { hover: false, spring: PALETTE.tabs })

const order = computed(() => props.tabs.map(t => t.id))
const enabled = computed(() => props.tabs.filter(t => !t.disabled))
const select = (t: TabDef) => { if (!t.disabled && t.id !== props.modelValue) emit('update:modelValue', t.id) }

const lightPill = () => {
  const active = list.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (active) pill.to(active)
}
watch(list, () => nextTick(lightPill), { flush: 'post' })

// A tab that gains or loses a digit changes width, and moves the ones after it.
const widths = new Map<Element, number>()
let sizes: ResizeObserver | null = null
watch([list, () => props.tabs.map(t => t.id).join()], () => {
  sizes?.disconnect()
  sizes = null
  widths.clear()
  if (!list.value || typeof ResizeObserver === 'undefined') return
  sizes = new ResizeObserver(entries => {
    const now = entries.map(e => ({ target: e.target, width: (e.target as HTMLElement).offsetWidth }))
    if (widthsChanged(widths, now)) pill.refresh()
  })
  list.value.querySelectorAll('[role="tab"]').forEach(t => sizes!.observe(t))
}, { flush: 'post' })
onBeforeUnmount(() => { sizes?.disconnect(); sizes = null })

let from = props.modelValue
let fromHeight = 0
watch(() => props.modelValue, (_now, was) => { from = was; fromHeight = panels.value?.offsetHeight ?? 0 }, { flush: 'pre' })
watch(() => props.modelValue, () => nextTick(() => {
  lightPill()
  const p = panels.value
  if (!p) return
  // The old panel has already left the flow (pageOut), so this is the new one's.
  const to = p.offsetHeight
  // layout glide: tab panels (owner-approved K-04)
  if (fromHeight && to !== fromHeight) glideHeight(p, fromHeight, to, { duration: 450, easing: 'cubic-bezier(.4, 0, .1, 1)' })
}), { flush: 'post' })

const onLeave = (el: Element, done: () => void) => { pageOut(el as HTMLElement).finished.then(done, done) }
const onEnter = (el: Element, done: () => void) => {
  pageIn(el as HTMLElement, travelDirection(order.value, from, props.modelValue)).finished.then(done, done)
}

const onKey = (e: KeyboardEvent) => {
  const ids = enabled.value.map(t => t.id)
  if (!ids.length) return
  const at = Math.max(0, ids.indexOf(props.modelValue))
  const next =
    e.key === 'ArrowRight' ? ids[(at + 1) % ids.length]
    : e.key === 'ArrowLeft' ? ids[(at - 1 + ids.length) % ids.length]
    : e.key === 'Home' ? ids[0]
    : e.key === 'End' ? ids[ids.length - 1]
    : null
  if (next === null) return
  e.preventDefault()
  emit('update:modelValue', next)
  nextTick(() => list.value?.querySelector<HTMLElement>(`#${uid}-tab-${next}`)?.focus())
}
</script>

<template>
  <div class="at">
    <div ref="list" class="at-list" :class="listClass" role="tablist" :aria-label="label" @keydown="onKey">
      <button
        v-for="t in tabs" :key="t.id" :id="`${uid}-tab-${t.id}`"
        type="button" class="at-tab" role="tab"
        :aria-selected="t.id === modelValue" :aria-controls="`${uid}-panel`"
        :tabindex="t.id === modelValue ? 0 : -1"
        :disabled="t.disabled" :title="t.title" :aria-label="tabName(t.label, t.count, t.countNoun)"
        @click="select(t)"
      >{{ t.label }}<span v-if="t.count" class="at-count" aria-hidden="true"><RollingNumber :value="t.count" :spring="PALETTE.digit" /></span></button>
    </div>
    <div ref="panels" class="at-panels" :class="panelsClass">
      <Transition :css="false" @enter="onEnter" @leave="onLeave">
        <div :key="modelValue" :id="`${uid}-panel`" class="at-panel" role="tabpanel" :aria-labelledby="`${uid}-tab-${modelValue}`">
          <slot name="panel" :id="modelValue" />
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.at { display: flex; flex-direction: column; min-height: 0; }
/* The pill (useSharedHighlight) reads these. */
.at-list {
  --hl-bg: rgba(var(--accent-rgb), .14);
  --hl-radius: var(--edge-pill);
  position: relative; flex-shrink: 0;
  display: flex; gap: 4px; padding: 4px;
  overflow-x: auto; scrollbar-width: none;
}
.at-list::-webkit-scrollbar { display: none; }
.at-tab {
  position: relative; flex-shrink: 0;
  min-height: 40px; padding: 0 14px; border: none; background: none; cursor: pointer;
  border-radius: var(--edge-pill);
  color: var(--text-3); font: inherit; font-size: 15px; font-weight: 600;
  transition: color var(--dur-1) var(--ease-out);
}
.at-tab[aria-selected="true"] { color: var(--text-strong); }
.at-count { display: inline-flex; margin-left: 6px; color: var(--text-3); font-weight: 500; }
.at-tab:focus { outline: none; }
.at-tab:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* Dimmed, not hidden: the shape of the bar is a promise about what is coming. */
.at-tab:disabled { color: var(--text-faint); opacity: .55; cursor: default; }
.at-panels { position: relative; }
</style>
