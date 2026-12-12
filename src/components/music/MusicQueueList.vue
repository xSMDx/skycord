<script setup lang="ts">
/**
 * A music channel's Up next, shared by the channel card and the call flyout.
 *
 * Anyone can see it. Who can change it is the parent's call (`canControl`):
 * without control the only action left is Remove on songs you added yourself.
 * Reordering goes through each row's menu (Move up, Move down); Play next on a
 * song already waiting moves it, so the same song is never queued twice.
 *
 * Motion (applying-motion-taste): one shared surface glides to the hovered row;
 * a joining row slides in from the left, a leaving one squeezes out, and the
 * rows around it FLIP. The list's height just follows its rows.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { ListStart, ArrowUp, ArrowDown, X, Ellipsis, Pin, Music } from 'lucide-vue-next'
import ConfirmModal from '@/components/modals/ConfirmModal.vue'
import { openMenu, type MenuItem, type MenuAnchor } from '@/composables/useContextMenu'
import { moveMusic, removeMusic, clearMusic, type MusicChannelView, type MusicEntryView } from '@/composables/useMusic'
import { turnsText, playNextIndex } from '@/composables/musicControl'
import type { CallPerson } from '@/composables/callMusic'
import { clock } from '@/composables/useMusicLibrary'
import { useSharedHighlight, flipDeltas, closeUpSpring, springAnimate, tweenAnimate, PALETTE } from '@/motion'

const props = defineProps<{
  channel: MusicChannelView
  people: readonly CallPerson[]
  canControl: boolean
  me: string
  /** The card puts this list under an "Up next" tab, so its own title would say it twice. */
  hideTitle?: boolean
}>()

const listEl = ref<HTMLElement | null>(null)
const hl = useSharedHighlight(listEl, '.mq-row')

const turns = computed(() => turnsText(props.channel, props.people))
const adderName = (e: MusicEntryView): string | null =>
  props.people.find(p => p.id === e.addedBy)?.name ?? null
const canRemove = (e: MusicEntryView): boolean => props.canControl || e.addedBy === props.me

/** The actions this person has on a row, as menu items. Empty: no menu. */
const itemsFor = (e: MusicEntryView, i: number): MenuItem[] => {
  const q = props.channel.queue
  const items: MenuItem[] = []
  if (props.canControl) {
    const next = playNextIndex(q, e.id)
    if (next !== null) items.push({ label: 'Play next', icon: ListStart, onSelect: () => moveMusic(props.channel.id, e.id, next) })
    if (i > 0) items.push({ label: 'Move up', icon: ArrowUp, onSelect: () => moveMusic(props.channel.id, e.id, i - 1) })
    if (i < q.length - 1) items.push({ label: 'Move down', icon: ArrowDown, onSelect: () => moveMusic(props.channel.id, e.id, i + 1) })
  }
  if (canRemove(e)) {
    if (items.length) items.push({ sep: true })
    items.push({ label: 'Remove', icon: X, danger: true, onSelect: () => removeMusic(props.channel.id, e.id) })
  }
  return items
}
const hasActions = (e: MusicEntryView, i: number): boolean => itemsFor(e, i).length > 0

/**
 * Where a row menu opens. A click from the keyboard reports 0,0, so the menu
 * hangs off the control that was activated instead.
 */
const menuAnchor = (ev: MouseEvent): MenuAnchor => {
  const fromKeyboard = (ev.type === 'click' && ev.detail === 0) || (!ev.clientX && !ev.clientY)
  const from = ev.currentTarget instanceof HTMLElement ? ev.currentTarget.getBoundingClientRect() : null
  if (!fromKeyboard || !from) return ev
  return {
    clientX: from.left,
    clientY: from.bottom,
    preventDefault: () => ev.preventDefault(),
    stopPropagation: () => ev.stopPropagation(),
  }
}
const rowMenu = (ev: MouseEvent, e: MusicEntryView, i: number): void => {
  const items = itemsFor(e, i)
  if (!items.length) return
  openMenu(menuAnchor(ev), items)
}

// Clear asks first, naming what goes.
const confirming = ref(false)
const clearCopy = computed(() => {
  const n = props.channel.queue.length
  return {
    title: 'Clear Up next?',
    message: `This removes the ${n === 1 ? '1 song' : `${n} songs`} waiting in ${props.channel.name}. The song playing now keeps playing.`,
  }
})
const doClear = (): void => {
  confirming.value = false
  clearMusic(props.channel.id)
}

/*
 * Rows joining and leaving. The queue only ever arrives as a new list, so the
 * change is worked out from the ids: one that disappeared left (removed,
 * played, cleared), one that appeared joined, one that stayed but moved is
 * reordered. Keyed rows that leave are gone the moment Vue patches, so a leaving
 * row is cloned first and the clone is squeezed out where it stood, while the
 * rest FLIP from where they were seen. Opening another channel just swaps.
 */
let lastLeaveAt: number | null = null
const flying = new WeakMap<HTMLElement, Animation>()
const rowEls = (): HTMLElement[] => [...(listEl.value?.querySelectorAll<HTMLElement>('.mq-row') ?? [])]

watch(
  () => [props.channel.id, props.channel.queue.map(e => e.id).join('\u0000')] as const,
  ([chId], [prevCh]) => {
    const list = listEl.value
    if (!list || chId !== prevCh) return
    // Rows as they stand now, before Vue patches the new queue in.
    const rows = rowEls()
    const before = new Map(rows.map(r => [r.dataset.entryId!, r.getBoundingClientRect()]))
    const ghosts = new Map(rows.map(r => [r.dataset.entryId!, { node: r.cloneNode(true) as HTMLElement, top: r.offsetTop }]))
    const spring = closeUpSpring(lastLeaveAt, performance.now())
    void nextTick(() => {
      const nowRows = rowEls()
      const nowIds = new Set(nowRows.map(r => r.dataset.entryId!))
      const gone = [...ghosts.keys()].filter(id => !nowIds.has(id))
      const leaving = gone.length > 0
      if (leaving) lastLeaveAt = performance.now()
      for (const id of gone) {
        const { node, top } = ghosts.get(id)!
        node.removeAttribute('data-entry-id')
        node.setAttribute('aria-hidden', 'true')
        node.querySelectorAll('button').forEach(b => b.setAttribute('tabindex', '-1'))
        Object.assign(node.style, { position: 'absolute', top: `${top}px`, left: '0', right: '0', margin: '0', pointerEvents: 'none' })
        list.appendChild(node)
        const done = () => node.remove()
        tweenAnimate(node, [
          { transform: 'none', opacity: 1, filter: 'blur(0px)' },
          { transform: 'scale(.92)', opacity: 0, filter: 'blur(4px)' },
        ], { duration: 160, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' }).finished.then(done, done)
      }
      // Whatever a running move was showing is cancelled so the layout is measured clean.
      nowRows.forEach(r => flying.get(r)?.cancel())
      const kept = nowRows.filter(r => before.has(r.dataset.entryId!))
      const deltas = flipDeltas(
        kept.map(r => before.get(r.dataset.entryId!)!),
        kept.map(r => r.getBoundingClientRect()),
      )
      deltas.forEach(({ dy }, i) => {
        if (dy) flying.set(kept[i], springAnimate(kept[i], [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], leaving ? spring : PALETTE.slide, { fill: 'none' }))
      })
      for (const r of nowRows) {
        if (before.has(r.dataset.entryId!)) continue
        flying.set(r, springAnimate(r, [{ transform: 'translateX(-28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.slide, { fill: 'none' }))
      }
      hl.refresh()
    })
  },
  { flush: 'pre' },
)
</script>

<template>
  <section class="mq" aria-label="Up next">
    <header class="mq-head">
      <div class="mq-titles">
        <h3 v-if="!hideTitle" class="mq-title">Up next</h3>
        <p v-if="turns" class="mq-turns">{{ turns }}</p>
      </div>
      <button
        v-if="canControl && channel.queue.length"
        class="mq-clear" type="button" @click="confirming = true"
      >Clear</button>
    </header>

    <div ref="listEl" class="mq-list" role="list">
      <div
        v-for="(e, i) in channel.queue" :key="e.id"
        class="mq-row" role="listitem" :data-entry-id="e.id"
        @contextmenu.prevent="rowMenu($event, e, i)"
      >
        <span class="mq-art" aria-hidden="true"><Music :size="16" :stroke-width="2.25" /></span>
        <span class="mq-lines">
          <span class="mq-t">{{ e.title ?? 'Untitled' }}</span>
          <span class="mq-a">{{ e.artist ?? '' }}</span>
        </span>
        <span v-if="adderName(e)" class="mq-who">{{ adderName(e) }}</span>
        <Pin v-if="e.pinned" class="mq-pin" :size="14" :stroke-width="2.25" aria-label="Held in place" />
        <span v-if="e.durationSec" class="mq-d">{{ clock(e.durationSec) }}</span>
        <button
          v-if="hasActions(e, i)"
          class="mq-more" type="button" :aria-label="`Actions for ${e.title ?? 'this song'}`"
          @click="rowMenu($event, e, i)"
        ><Ellipsis :size="16" :stroke-width="2.25" /></button>
      </div>
    </div>

    <ConfirmModal
      v-if="confirming"
      :title="clearCopy.title" :message="clearCopy.message" confirm-label="Clear" danger
      @confirm="doClear" @close="confirming = false"
    />
  </section>
</template>

<style scoped>
.mq { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.mq-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 0 4px; }
.mq-titles { min-width: 0; }
.mq-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-strong); }
.mq-turns { margin: 2px 0 0; font-size: 12px; color: var(--text-2); }
.mq-clear {
  flex: none; border: 0; background: none; padding: 4px 8px; border-radius: var(--edge-md);
  font: inherit; font-size: 12px; font-weight: 600; color: var(--text-2); cursor: pointer;
}
.mq-clear:hover { color: var(--text-strong); background: var(--hover); }
.mq-clear:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

/* One shared surface glides under the hovered row (useSharedHighlight). */
.mq-list { position: relative; display: flex; flex-direction: column; --hl-bg: var(--hover); --hl-radius: var(--edge-md); }
.mq-row {
  position: relative; z-index: 1; display: flex; align-items: center; gap: 10px;
  min-height: 48px; padding: 6px 8px; border-radius: var(--edge-md);
}
.mq-art {
  flex: none; display: grid; place-items: center; width: 32px; height: 32px;
  border-radius: var(--edge-sm, 6px); background: var(--bg-raised); color: var(--text-3);
}
.mq-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mq-t, .mq-a { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mq-t { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.mq-a { font-size: 12px; color: var(--text-2); }
.mq-who { flex: none; max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text-2); }
.mq-pin { flex: none; color: var(--text-3); }
.mq-d { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--text-3); }

/* Actions ride on the lit row: they appear with it, at once. */
.mq-more {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; padding: 0;
  border-radius: var(--edge-md); background: none; color: var(--text-2); cursor: pointer;
  opacity: 0;
}
.mq-row:hover .mq-more, .mq-row:focus-within .mq-more { opacity: 1; }
@media (hover: none) { .mq-more { opacity: 1; } }
.mq-more:hover { color: var(--text-strong); }
.mq-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
</style>
