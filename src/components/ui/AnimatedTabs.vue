<script setup lang="ts">
/**
 * Tabs (owner-approved K-04, animate-ui's Tabs). A pill sits behind the tab
 * you are on and glides to the next on the tabs spring. The old panel fades
 * into a soft blur and the new one slides in from the side you moved toward
 * (the same page swap as Settings, src/motion/pages), and the panel area's
 * height glides to the new panel's. Arrow keys, Home and End move between
 * tabs; disabled tabs are skipped.
 *
 * `tabs` lists them, `v-model` is the selected id, and the `panel` slot draws
 * the panel for the id it is given. `list-class` / `panels-class` are hooks
 * for the parent's own layout (style them with :deep()).
 */
import { ref, computed, watch, nextTick } from 'vue'
import { useSharedHighlight, pageOut, pageIn, travelDirection, glideHeight, PALETTE } from '@/motion'

export type TabDef = { id: string; label: string; disabled?: boolean; title?: string }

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
        :disabled="t.disabled" :title="t.title"
        @click="select(t)"
      >{{ t.label }}</button>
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
.at-tab:focus { outline: none; }
.at-tab:focus-visible { outline: 2px solid var(--active-ring); outline-offset: 2px; }
/* Dimmed, not hidden: the shape of the bar is a promise about what is coming. */
.at-tab:disabled { color: var(--text-faint); opacity: .55; cursor: default; }
.at-panels { position: relative; }
</style>
