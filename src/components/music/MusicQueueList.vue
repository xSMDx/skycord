<script setup lang="ts">
/**
 * A music channel's Up next, shared by the channel card and the call flyout.
 *
 * Anyone can see it. Who can change it is the parent's call (`canControl`):
 * without control the only action left is Remove on songs you added yourself.
 * Reordering: with a mouse, a handle on each row picks the song up (the row
 * follows the pointer 1:1, the others make way, the drop settles on the tile
 * spring). The row menu's Move up and Move down stay as the keyboard and touch
 * path. Play next on a song already waiting moves it, so the same song is never
 * queued twice.
 *
 * Motion (applying-motion-taste): one shared surface glides to the hovered row;
 * a joining row slides in from the left, a leaving one squeezes out, and the
 * rows around it FLIP. The list's height just follows its rows.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ListStart, ArrowUp, ArrowDown, X, Ellipsis, Pin, GripVertical, Check } from 'lucide-vue-next'
import AutoplayTag from './AutoplayTag.vue'
import LibrarySelectionBar from './LibrarySelectionBar.vue'
import * as Sel from '@/composables/selectionModel'
import PingPongText from '@/components/ui/PingPongText.vue'
import SongCover from './SongCover.vue'
import Avatar from '@/components/ui/Avatar.vue'
import { personOf } from './historyReplay'
import ConfirmModal from '@/components/modals/ConfirmModal.vue'
import { openMenu, type MenuItem, type MenuAnchor } from '@/composables/useContextMenu'
import { moveMusic, removeMusic, clearMusic, clearMusicError, music, PAUSE_SETTLE_MS, type MusicChannelView, type MusicEntryView } from '@/composables/useMusic'
import { turnsText, playNextIndex } from '@/composables/musicControl'
import type { CallPerson } from '@/composables/callMusic'
import { clock } from '@/composables/useMusicLibrary'
import { useSharedHighlight, flipDeltas, closeUpSpring, springAnimate, tweenAnimate, createSpring, PALETTE, type SpringHandle } from '@/motion'
import { autoScrollSpeed, pitchOf, type Slot } from '@/composables/queueDrag'
import { canDrag, startsDrag, heldRaw, dropFor, shiftTargets, restFor, rebase, commitFor, classifyUpdate, predictedOrder, drawnBases, latches } from '@/motion/queueReorder'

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
const adders = computed(() => new Map(props.channel.queue.map(e => [e.id, personOf(e.addedBy, props.people)])))
const canRemove = (e: MusicEntryView): boolean => props.canControl || e.addedBy === props.me

/*
 * Picking several songs to take out together. Select beside Clear turns it on;
 * rows you may remove then carry a checkbox (in the grip's inset, so nothing
 * moves), a click on a row picks, and the library's bar holds the count,
 * Select all and Remove. Removal is the row menu's own, once per song: with
 * control that is anyone's, without it only the songs you added.
 */
const removable = computed(() => props.channel.queue.filter(canRemove))
const selecting = ref(false)
const sel = ref<Sel.Selection>(Sel.createSelection())
const selectBtn = ref<HTMLButtonElement | null>(null)
/** What can be picked, in the order listed. */
const order = computed(() => removable.value.map(e => e.id))
const isPicked = (e: MusicEntryView): boolean => sel.value.ids.has(e.id)
const leaveSelection = (): void => {
  const focused = document.activeElement as HTMLElement | null
  if (focused?.closest('.lsb, .mq-check')) void nextTick(() => selectBtn.value?.focus())
  selecting.value = false
  sel.value = Sel.clear(sel.value)
}
const toggleSelecting = (): void => { if (selecting.value) leaveSelection(); else selecting.value = true }
const pickRow = (ev: MouseEvent, e: MusicEntryView): void => {
  if (!canRemove(e)) return
  selecting.value = true
  sel.value = ev.shiftKey ? Sel.range(sel.value, order.value, e.id) : Sel.toggle(sel.value, e.id)
}
/** A click on a row picks while picking (or with Shift, Ctrl or Cmd); a control inside stays its own. */
const onRowClick = (ev: MouseEvent, e: MusicEntryView): void => {
  if ((ev.target as HTMLElement).closest('button, a, input')) return
  if (!canRemove(e)) return
  if (selecting.value || ev.shiftKey || ev.metaKey || ev.ctrlKey) pickRow(ev, e)
}
const pickAll = (): void => { sel.value = Sel.selectAll(sel.value, order.value) }
const pickNone = (): void => { sel.value = Sel.clear(sel.value) }
const removePicked = (): void => {
  const rows = props.channel.queue.filter(e => sel.value.ids.has(e.id) && canRemove(e))
  if (!rows.length) return
  clearMusicError()
  for (const e of rows) removeMusic(props.channel.id, e.id)
  leaveSelection()
}
/** Escape leaves picking, from a row or the bar, before the panel around it does. */
const onSelectEscape = (ev: KeyboardEvent): void => {
  if (!selecting.value) return
  ev.preventDefault()
  ev.stopPropagation()
  leaveSelection()
}
watch(order, ids => { sel.value = Sel.retainVisible(sel.value, ids) })
watch(() => props.channel.id, () => leaveSelection())
watch(removable, list => { if (!list.length) leaveSelection() })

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
  // A right click while a song is held opens nothing; after the drop the menu works again.
  if (d?.phase === 'drag') return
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
  ([chId, ids], [prevCh, prevIds]) => {
    const list = listEl.value
    // Another channel: whatever was held belongs to the one that was left.
    if (d && chId !== prevCh) reset()
    if (!list || chId !== prevCh) return
    // The getter makes a new array on every music update. The same songs in the same order is no change at all.
    const split = (j: string): string[] => (j ? j.split('\u0000') : [])
    if (classifyUpdate(split(prevIds), split(ids)) === 'ignore') return
    if (d?.phase === 'drag') { queueChangedWhileDragging(); return }
    // The answer to a drop, still settling: finish the last of the way on the drop's own spring.
    const dropping = d !== null
    // Rows as they stand now, before Vue patches the new queue in.
    const rows = rowEls()
    const before = new Map(rows.map(r => [r.dataset.entryId!, r.getBoundingClientRect()]))
    const ghosts = new Map(rows.map(r => [r.dataset.entryId!, { node: r.cloneNode(true) as HTMLElement, top: r.offsetTop }]))
    const spring = closeUpSpring(lastLeaveAt, performance.now())
    void nextTick(() => {
      // The answer to a drop: the rows were held where the drop put them, and
      // the new order puts them there for real. Let go now, so FLIP below
      // starts from where they are seen and has nothing to replay.
      if (d) reset()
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
        if (dy) flying.set(kept[i], springAnimate(kept[i], [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], dropping ? PALETTE.tile : leaving ? spring : PALETTE.slide, { fill: 'none' }))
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

/*
 * Drag to reorder (owner pick "drag=A"). The handle picks a song up; the row
 * follows the pointer 1:1 by the `translate` property, the others make way on
 * the tile spring, and on release the row settles into its slot on the same
 * spring. The move is sent at release, by song id, with the target counted in
 * the queue as it stands then. The rows stay where the drop put them until the
 * server's answer arrives as the new list (or a safety timer runs out), so
 * nothing jumps and the answer does not replay the move.
 *
 * If the queue changes mid-drag the song is found again by id and the
 * geometry measured afresh; a song that is gone ends the drag quietly.
 */
const dragOk = computed(() => canDrag(props.canControl, props.channel.queue.length))
/** How long a dropped row waits for the server's answer: the project's own longest wait for one (a pause's). */
const WAIT_MS = PAUSE_SETTLE_MS

interface Drag {
  phase: 'drag' | 'settle'
  id: string
  ids: string[]
  from: number
  to: number
  rows: HTMLElement[]
  slots: Slot[]
  pitch: number
  /** Rows, ids and slots are in the order the list is drawn in; `base` is the translate that draws each row there (0 unless a drop was waiting). */
  base: number[]
  grabDy: number
  /** Whether this press has become a drag, and the scroller whose wheel is heard for that. */
  latched: boolean
  scroller: HTMLElement | null
  startY: number
  lastY: number
  /** Where the held row's translate is now. */
  heldY: number
  /** The order this drag's drop will make. */
  expected: string[]
  grip: HTMLElement
  pointerId: number
  springs: Map<string, SpringHandle>
  /** The held row's lift: 1 → 1.02 on the press spring (owner pick drag=A). */
  heldScale: SpringHandle | null
}
let d: Drag | null = null
const lifted = ref<string | null>(null)
const dragging = ref(false)
let raf = 0
let lastFrame = 0
let carry = 0
let safety: ReturnType<typeof setTimeout> | null = null

const place = (el: HTMLElement | undefined, y: number): void => {
  if (el) el.style.translate = y ? `0 ${y}px` : ''
}
const dataRows = (): HTMLElement[] => rowEls().filter(r => r.dataset.entryId)

const measure = (g: Drag): void => {
  const laid = dataRows()
  const laidIds = laid.map(r => r.dataset.entryId!)
  const tops = laid.map(r => r.offsetTop)
  g.rows = g.ids.map(id => laid[laidIds.indexOf(id)])
  g.slots = laid.map(r => ({ top: r.offsetTop, height: r.offsetHeight }))
  g.base = drawnBases(g.ids, laidIds, tops)
  g.pitch = g.slots.length > 1 ? pitchOf(g.slots, Math.min(g.from, g.slots.length - 1)) : 0
}
const springOf = (g: Drag, id: string, row: HTMLElement): SpringHandle => {
  let sp = g.springs.get(id)
  if (!sp) {
    sp = createSpring(PALETTE.tile, v => place(row, v as number), 0, { restDelta: 0.05 })
    g.springs.set(id, sp)
  }
  return sp
}
const scrollerOf = (el: HTMLElement | null): HTMLElement | null => {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if (o === 'auto' || o === 'scroll') return p
  }
  return null
}

/** Where the held row lands: a press that never became a drag is where it started. */
const landing = (g: Drag, listTop: number): { offset: number; to: number } => {
  const raw = heldRaw(g.lastY, listTop, g.grabDy, g.slots[g.from]?.top ?? 0)
  const at = dropFor(g.slots, g.from, raw)
  g.latched = latches(g.latched, g.startY, g.lastY)
  return g.latched ? at : { offset: at.offset, to: g.from }
}

/** Draw the held row under the pointer and step the others aside when it crosses into a new slot. */
const follow = (g: Drag): void => {
  const list = listEl.value
  if (!list || !g.slots[g.from]) return
  const { offset, to } = landing(g, list.getBoundingClientRect().top)
  g.heldY = g.base[g.from] + offset
  place(g.rows[g.from], g.heldY)
  if (to !== g.to) {
    g.to = to
    const targets = shiftTargets(g.rows.length, g.from, to, g.pitch)
    g.rows.forEach((r, i) => { if (i !== g.from) void springOf(g, g.ids[i], r).to(g.base[i] + targets[i]) })
  }
}

const tick = (now: number): void => {
  raf = 0
  const g = d
  const list = listEl.value
  if (!g || g.phase !== 'drag' || !list?.isConnected) return
  const sc = scrollerOf(list)
  if (sc) {
    // Not until it is a drag: a still press in the edge zone must move nothing.
    const v = g.latched ? autoScrollSpeed(g.lastY, sc.getBoundingClientRect(), list.getBoundingClientRect()) : 0
    // Capped, so a frame delayed by a busy tab does not fling the list.
    carry = v ? carry + (v * Math.min(50, now - lastFrame)) / 1000 : 0
    const step = Math.trunc(carry)
    if (step) { sc.scrollTop += step; carry -= step }
  }
  lastFrame = now
  follow(g)
  raf = requestAnimationFrame(tick)
}

const onMove = (e: PointerEvent): void => { if (d) d.lastY = e.clientY }
const onWheel = (e: WheelEvent): void => { if (d) d.latched = latches(d.latched, d.startY, d.lastY, e) }
const onEscape = (e: KeyboardEvent): void => {
  if (e.key !== 'Escape' || d?.phase !== 'drag') return
  // Heard before the surface's own Escape, which would close the whole room.
  e.preventDefault(); e.stopPropagation()
  cancel()
}
const onBlur = (): void => { if (d?.phase === 'drag') cancel() }

const unlisten = (): void => {
  if (raf) { cancelAnimationFrame(raf); raf = 0 }
  const g = d
  if (g) {
    g.grip.removeEventListener('pointermove', onMove)
    g.grip.removeEventListener('pointerup', onUp)
    g.grip.removeEventListener('pointercancel', onCancel)
    g.grip.removeEventListener('lostpointercapture', onLost)
    g.scroller?.removeEventListener('wheel', onWheel)
    try { g.grip.releasePointerCapture(g.pointerId) } catch { /* already released */ }
  }
  window.removeEventListener('keydown', onEscape, true)
  window.removeEventListener('blur', onBlur)
}

/** Let the drag go, leaving every row where it is drawn. */
const release = (): void => {
  unlisten()
  const g = d
  d = null
  if (g) {
    g.springs.forEach(sp => sp.stop())
    g.heldScale?.stop()
    g.rows.forEach(r => { r.style.scale = '' })
  }
  lifted.value = null
  dragging.value = false
  if (g) hl.hide()
}
const stopWaiting = (): void => {
  pendingAnswer = false
  if (safety) { clearTimeout(safety); safety = null }
}

/** End everything at once: no glide, every row back to where the list lays it. */
const reset = (): void => {
  stopWaiting()
  release()
  dataRows().forEach(r => place(r, 0))
}

/** Everything settles to `held` for the song and 0 for the rest, then the drag is over. */
const settle = (g: Drag, heldTo: number, offset: number, others: number[]): void => {
  g.phase = 'settle'
  dragging.value = false
  void g.heldScale?.to(1)
  const run: Promise<void>[] = []
  g.rows.forEach((r, i) => {
    const sp = springOf(g, g.ids[i], r)
    if (i === g.from) { sp.jump(g.base[i] + offset); run.push(sp.to(g.base[i] + heldTo)) } else run.push(sp.to(g.base[i] + others[i]))
  })
  void Promise.all(run).then(() => { if (d === g && !pendingAnswer) reset() })
}
let pendingAnswer = false

const onUp = (): void => {
  const g = d
  if (!g || g.phase !== 'drag') return
  unlisten()
  const list = listEl.value
  const { offset, to } = landing(g, list?.getBoundingClientRect().top ?? 0)
  // Counted in the order this drag sees (the queue's, or the one a waiting drop will make).
  const cm = commitFor(g.ids, g.id, to)
  if (!cm) {
    // Nothing sent. An earlier drop's wait, if there is one, carries on with the rows where they are.
    g.expected = g.ids
    settle(g, 0, offset, g.rows.map(() => 0))
    return
  }
  // Only a refusal of this queue is cleared, so the next one, even in the same words, is seen.
  if (music.errorChannelId === props.channel.id) clearMusicError()
  moveMusic(props.channel.id, cm.entryId, cm.toIndex)
  stopWaiting()
  pendingAnswer = true
  safety = setTimeout(() => { giveBack() }, WAIT_MS)
  g.expected = predictedOrder(g.ids, g.id, to)
  settle(g, restFor(g.slots, g.from, to), offset, shiftTargets(g.rows.length, g.from, to, g.pitch))
}
const onCancel = (): void => { if (d?.phase === 'drag') cancel() }
/** Capture is lost when the held row is moved in the list by another person's move: take it again while the handle is still there. */
const onLost = (e: PointerEvent): void => {
  const g = d
  if (g?.phase !== 'drag') return
  if (g.grip.isConnected) {
    try { g.grip.setPointerCapture(e.pointerId); return } catch { /* the pointer is gone */ }
  }
  cancel()
}

/** Give the song back: everything glides to where it started, nothing is sent. */
const cancel = (): void => {
  const g = d
  if (!g) return
  unlisten()
  g.expected = g.ids
  settle(g, 0, g.heldY - g.base[g.from], g.rows.map(() => 0))
}

/** The move was refused, or never answered: everything glides back on tile, as a cancel does. A late answer is a plain new list. */
const giveBack = (): void => {
  const g = d
  if (!g || !pendingAnswer) return
  stopWaiting()
  // A row grabbed during the wait is given back with the rest: what it was drawn on is not coming.
  if (g.phase === 'drag') {
    unlisten()
    springOf(g, g.ids[g.from], g.rows[g.from]).jump(g.heldY)
    dragging.value = false
    g.phase = 'settle'
  }
  const run: Promise<void>[] = []
  g.rows.forEach((r, i) => run.push(springOf(g, g.ids[i], r).to(0)))
  void g.heldScale?.to(1)
  void Promise.all(run).then(() => { if (d === g && !pendingAnswer) reset() })
}
watch(() => [music.error, music.errorChannelId] as const, ([error, channelId]) => {
  if (error && channelId === props.channel.id) giveBack()
})

const onGripDown = (ev: PointerEvent, id: string): void => {
  // The handles work while a drop waits for its answer or glides back.
  if (d?.phase === 'drag' || !dragOk.value || !startsDrag(ev)) return
  const queue = props.channel.queue.map(e => e.id)
  const grip = ev.currentTarget as HTMLElement | null
  const laid = dataRows()
  const list = listEl.value
  if (!grip || !list || !queue.includes(id) || laid.length !== queue.length) return
  ev.preventDefault()
  // While a drop waits, the list is drawn in the order that drop will make.
  const ids = d && pendingAnswer && d.expected.length === queue.length ? d.expected : queue
  const from = ids.indexOf(id)
  // Where every row is drawn now, read before anything that would move one.
  const listTop = list.getBoundingClientRect().top
  const drawn = new Map(laid.map(r => [r.dataset.entryId!, r.getBoundingClientRect().top - listTop - r.offsetTop]))
  const grabDy = ev.clientY - laid[queue.indexOf(id)].getBoundingClientRect().top
  release()
  const scroller = scrollerOf(list)
  // A FLIP still running would move the rows under the measuring.
  laid.forEach(r => { flying.get(r)?.cancel() })
  const g: Drag = {
    phase: 'drag', id, ids, from, to: from, rows: [], slots: [], pitch: 0, base: [],
    grabDy, latched: false, scroller, startY: ev.clientY, lastY: ev.clientY, heldY: 0, expected: ids,
    grip, pointerId: ev.pointerId, springs: new Map(), heldScale: null,
  }
  measure(g)
  d = g
  const rows = g.rows
  // Each row starts where it was drawn and springs to its place; the held one stays under the pointer.
  rows.forEach((r, i) => {
    const at = drawn.get(g.ids[i]) ?? 0
    if (i === from) { g.heldY = at; place(r, at); return }
    const sp = springOf(g, g.ids[i], r)
    sp.jump(at)
    void sp.to(g.base[i])
  })
  // The lift: 1 → 1.02 on the press spring, the one the preview ran (owner pick drag=A). No tilt.
  const heldRow = rows[from]
  g.heldScale = createSpring(PALETTE.press, v => { heldRow.style.scale = v === 1 ? '' : String(v) }, 1, { restDelta: 0.0005 })
  void g.heldScale.to(1.02)
  lifted.value = id
  dragging.value = true
  grip.setPointerCapture(ev.pointerId)
  grip.addEventListener('pointermove', onMove)
  grip.addEventListener('pointerup', onUp)
  grip.addEventListener('pointercancel', onCancel)
  grip.addEventListener('lostpointercapture', onLost)
  scroller?.addEventListener('wheel', onWheel, { passive: true })
  window.addEventListener('keydown', onEscape, true)
  window.addEventListener('blur', onBlur)
  carry = 0
  lastFrame = performance.now()
  raf = requestAnimationFrame(tick)
}

/** The queue changed while a song is held: find it again by id, measure afresh, or end quietly if it is gone. */
const queueChangedWhileDragging = (): void => {
  const g = d
  if (!g) return
  const ids = props.channel.queue.map(e => e.id)
  const at = rebase(ids, g.id)
  if (at < 0) { reset(); return }
  // Where every row is drawn, read before the list is patched.
  const listTop = listEl.value?.getBoundingClientRect().top ?? 0
  const was = new Map(g.rows.map((r, i) => [g.ids[i], r.getBoundingClientRect().top - listTop]))
  void nextTick(() => {
    if (d !== g || g.phase !== 'drag') return
    g.springs.forEach(sp => sp.stop())
    g.springs.clear()
    g.rows.forEach(r => place(r, 0))
    // The new list is the truth: an earlier drop is no longer waited for.
    stopWaiting()
    g.ids = ids
    g.expected = ids
    g.from = at
    g.to = at
    measure(g)
    const others = g.rows.flatMap((r, i) => {
      if (i === g.from) return []
      const sp = springOf(g, g.ids[i], r)
      const y = was.get(g.ids[i])
      sp.jump(y === undefined ? g.base[i] : y - r.offsetTop)
      return [{ sp, i }]
    })
    // The song, and nothing else, is still under the pointer.
    follow(g)
    // Each neighbour springs from where it was drawn to its place around the held one.
    const targets = shiftTargets(g.rows.length, g.from, g.to, g.pitch)
    others.forEach(({ sp, i }) => { void sp.to(g.base[i] + targets[i]) })
  })
}

/** While a song is held the shared highlight stays out of it: it would chase the held row. */
const blockHighlight = (e: Event): void => { if (d) e.stopImmediatePropagation() }
onMounted(() => listEl.value?.addEventListener('pointerover', blockHighlight, true))

// Nothing left to swap with, or no right to: the handle is gone, so the drag is over.
watch(dragOk, ok => { if (!ok && d) reset() })

onBeforeUnmount(() => { reset(); listEl.value?.removeEventListener('pointerover', blockHighlight, true) })
</script>

<template>
  <section class="mq" aria-label="Up next" @keydown.esc="onSelectEscape">
    <header class="mq-head">
      <div class="mq-titles">
        <h3 v-if="!hideTitle" class="mq-title">Up next</h3>
        <p v-if="turns" class="mq-turns">{{ turns }}</p>
      </div>
      <div class="mq-acts">
        <button
          v-if="removable.length" ref="selectBtn" v-press="0.97" class="mq-clear" :class="{ on: selecting }" type="button"
          :aria-pressed="selecting" @click="toggleSelecting"
        >Select</button>
        <button
          v-if="canControl && channel.queue.length"
          class="mq-clear" type="button" @click="confirming = true"
        >Clear</button>
      </div>
    </header>

    <div ref="listEl" class="mq-list" role="list">
      <div
        v-for="(e, i) in channel.queue" :key="e.id"
        class="mq-row" :class="{ lifted: lifted === e.id, dragging: dragging && lifted === e.id, picked: isPicked(e) }" role="listitem" data-pingpong :data-entry-id="e.id"
        @click="onRowClick($event, e)" @contextmenu.prevent="rowMenu($event, e, i)"
      >
        <span
          v-if="dragOk" class="mq-grip" v-show="!selecting" aria-hidden="true"
          @pointerdown="onGripDown($event, e.id)"
        ><GripVertical :size="16" :stroke-width="2.25" /></span>
        <button
          v-if="selecting && canRemove(e)" type="button" class="mq-check" role="checkbox"
          :aria-checked="isPicked(e)" :aria-label="`Select ${e.title ?? 'this song'}`" @click.stop="pickRow($event, e)"
        >
          <span class="mq-box" aria-hidden="true"><Check v-if="isPicked(e)" :size="12" :stroke-width="3" /></span>
        </button>
        <SongCover class="mq-art" :cover="null" :path="e.coverPath ?? null" :size="32" />
        <span class="mq-lines">
          <PingPongText class="mq-t" :text="e.title ?? 'Untitled'" />
          <PingPongText class="mq-a" :text="e.artist ?? ''" />
        </span>
        <AutoplayTag v-if="e.addedBy === null" class="mq-who" />
        <span v-else-if="adders.get(e.id)" class="mq-who"><Avatar :src="adders.get(e.id)!.src" :size="16" still /><span class="mq-whon">{{ adders.get(e.id)!.name }}</span></span>
        <Pin v-if="e.pinned" class="mq-pin" :size="14" :stroke-width="2.25" aria-label="Held in place" />
        <span v-if="e.durationSec" class="mq-d">{{ clock(e.durationSec) }}</span>
        <button
          v-if="hasActions(e, i)"
          class="mq-more" type="button" :aria-label="`Actions for ${e.title ?? 'this song'}`"
          @click="rowMenu($event, e, i)"
        ><Ellipsis :size="16" :stroke-width="2.25" /></button>
      </div>
    </div>

    <Transition name="mq-selbar">
      <LibrarySelectionBar
        v-if="selecting"
        :count="sel.ids.size" :total="removable.length" :in-playlist="true" :show-queue="false"
        remove-label="Remove from Up next" :progress="null"
        @remove="removePicked" @all="pickAll" @none="pickNone" @cancel="leaveSelection"
      />
    </Transition>

    <ConfirmModal
      v-if="confirming" :z="9000"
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
.mq-acts { flex: none; display: flex; align-items: center; gap: 2px; }
.mq-clear:hover { color: var(--text-strong); background: var(--hover); }
.mq-clear.on { color: var(--text-strong); background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
.mq-clear:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

/* One shared surface glides under the hovered row (useSharedHighlight). */
.mq-list { position: relative; display: flex; flex-direction: column; --hl-bg: var(--hover); --hl-radius: var(--edge-md); }
.mq-row {
  position: relative; z-index: 1; display: flex; align-items: center; gap: 10px;
  min-height: 48px; padding: 6px 8px 6px 28px; border-radius: var(--edge-md);
}
/* One inset for every viewer and queue length (screen B): the handle appears in that space, for those who may drag. Mouse only. */
.mq-grip {
  position: absolute; z-index: 2; left: 3px; top: 50%; translate: 0 -50%; display: grid; place-items: center;
  width: 14px; height: 32px; color: var(--text-3); cursor: grab; opacity: 0; touch-action: none; user-select: none;
}
.mq-row:hover .mq-grip, .mq-row.lifted .mq-grip { opacity: 1; }
.mq-row.dragging .mq-grip { cursor: grabbing; }
@media (hover: none) { .mq-grip { display: none; } }
/* A held row sits above the rest and lifts (the scale is a spring in the script). */
.mq-row.lifted { z-index: 5; background: var(--bg-chatbar); }
/* The fill and the cover tile are near the same in some themes: held, the tile keeps a hairline edge. */
.mq-row.lifted .mq-art { box-shadow: inset 0 0 0 1px var(--border); }
.mq-row.dragging { box-shadow: var(--shadow-md); }
.mq-art { border-radius: var(--edge-sm, 6px); }

/* Picking: a checkbox in the grip's inset, and the library's picked look (a ring over a neutral fill, a ticked box). */
.mq-check {
  position: absolute; z-index: 2; left: 2px; top: 50%; translate: 0 -50%; display: grid; place-items: center;
  width: 24px; height: 32px; padding: 0; border: 0; background: none; cursor: pointer;
}
.mq-check:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--edge-sm); }
.mq-box {
  display: grid; place-items: center; width: 16px; height: 16px;
  border: 2px solid var(--text-3); border-radius: var(--edge-sm);
  transition: background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
}
.mq-row.picked { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
.mq-row.picked .mq-box { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); }
@media (hover: hover) and (pointer: fine) { .mq-row:hover .mq-box { border-color: var(--text-1); } }
.mq-row.picked:hover .mq-box { border-color: var(--accent); }
/* The bar rises into place and drops away, shorter on the way out: the library bar's own. */
.mq-selbar-enter-from, .mq-selbar-leave-to { opacity: 0; transform: translateY(8px); filter: blur(var(--blur-pop)); }
.mq-selbar-enter-active { transition: opacity var(--dur-3) var(--ease-out), transform var(--dur-3) var(--ease-out), filter var(--dur-3) var(--ease-out); }
.mq-selbar-leave-active { transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in), filter var(--dur-exit) var(--ease-in); }
@media (prefers-reduced-motion: reduce) {
  .mq-selbar-enter-from, .mq-selbar-leave-to { transform: none; filter: none; }
  .mq-box { transition: none; }
}
@media (pointer: coarse) { .mq-check { width: 44px; height: 44px; left: -6px; } .mq-clear { min-height: 44px; } }
.mq-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mq-t { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.mq-a { font-size: 12px; color: var(--text-2); }
.mq-who { flex: none; display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text-2); }
.mq-whon { max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
