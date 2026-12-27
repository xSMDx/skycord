<script setup lang="ts">
import Skeleton from '@/components/ui/Skeleton.vue'
import { ref, watch, nextTick, computed, onMounted, onBeforeUnmount } from 'vue'
import { ChevronDown, CornerUpLeft, Pencil, Ellipsis } from 'lucide-vue-next'
import { useSharedHighlight, shouldType, flipDeltas, closeUpSpring, springAnimate, tweenAnimate } from '@/motion'
import { createScrollMemory, spotAt, type ScrollMemory, type Spot } from '@/composables/scrollMemory'
import MessageItem    from './MessageItem.vue'
import { useServers } from '@/composables/useServers'
import TypingIndicator from './TypingIndicator.vue'
import type { Message } from '@/types'

/** Fixed shapes, not random ones — a skeleton that reshuffles on each
 *  re-render draws the eye to itself instead of to the wait. */
const SK_GROUPS = [
  { k: 0, name: 96,  lines: ['62%', '38%'] },
  { k: 1, name: 74,  lines: ['81%'] },
  { k: 2, name: 118, lines: ['46%', '69%', '29%'] },
  { k: 3, name: 88,  lines: ['55%'] },
] as const

const props = withDefaults(
  defineProps<{ messages: Message[]; myId: string; typers: string[]; channelName: string; isDM: boolean; dmPartner?: { name: string; avatar: string | null }; group?: { name: string; avatar?: string | null }; loadingMsgs: boolean; serverId?: string | null; hasOlder?: boolean; live?: boolean; awayCount?: number; loadingOlder?: boolean; loadingNewer?: boolean; canSend?: boolean; canReact?: boolean; canReadHistory?: boolean
    /** Which conversation this is, by id: names repeat, and channelName is the server channel's even in a DM. */
    conversation?: string
    /** Where each conversation was left. Held by whoever outlives this list, so it survives a visit to Friends. */
    memory?: ScrollMemory }>(),
  // Vue reads a missing boolean as false; a list that is not told may do all.
  { canSend: true, canReact: true, canReadHistory: true },
)
const emit  = defineEmits<{
  react:         [msgId: number, emoji: string]
  openEmoji:     [msgId: number]
  edit:          [msg: Message]
  openCtx:       [e: MouseEvent, msg: Message]
  clickAuthor:   [authorId: string]
  reply:         [msg: Message]
  openReplyTree: [msg: Message]
  jumpToMessage: [dbId: string]
  groupJoined:   [group: any]
  serverJoined:  [server: any, channel: { id: string; name: string } | null]
  loadOlder:     []
  loadNewer:     []
  jumpToPresent: []
}>()

// Named rather than inline in the template: an object type written into a
// template attribute puts semicolons where the compiler expects expression
// separators, so the annotation has to live out here.
const onServerJoined = (s: any, ch: { id: string; name: string } | null) =>
  emit('serverJoined', s, ch)

const el          = ref<HTMLElement | null>(null)
const editingId   = ref<number | null>(null)
const editingText = ref('')

// Ids present the moment history finished loading for the current chat — these
// are excluded from the send/receive pop-in animation so opening a chat with 50
// messages doesn't animate all 50 in at once. Only ids that show up AFTER this
// snapshot (genuine new sends or incoming messages) get the animation.
const settledIds = ref<Set<number>>(new Set())

watch(() => props.loadingMsgs, (loading, wasLoading) => {
  if (wasLoading && !loading) {
    settledIds.value = new Set(props.messages.map(m => m.id))
  }
})
// Also capture on mount in case loadingMsgs starts false (e.g. server channel
// view, which doesn't go through the same REST loading flow as DMs)
if (!props.loadingMsgs) settledIds.value = new Set(props.messages.map(m => m.id))

const isNewMessage = (id: number) => !settledIds.value.has(id)

// Messages from others that arrive while you are looking type themselves out
// (owner-approved M-01; the rules are in src/motion/typing.ts). Read when a
// row mounts; a hidden tab does not type.
const pageVisible = ref(typeof document === 'undefined' || !document.hidden)
const onVisibility = () => { pageVisible.value = !document.hidden }
onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisibility))

// Interleave per-day date dividers with messages. A divider is emitted whenever
// the calendar day changes (and before the first message).
type Row =
  | { kind: 'divider'; key: string; label: string }
  | { kind: 'msg'; key: number; msg: Message; idx: number }
const dayLabel = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
const rows = computed<Row[]>(() => {
  const out: Row[] = []
  let lastDay = ''
  props.messages.forEach((msg, idx) => {
    const day = new Date(msg.timestamp).toDateString()
    if (day !== lastDay) {
      lastDay = day
      out.push({ kind: 'divider', key: `d-${day}`, label: dayLabel(msg.timestamp) })
    }
    out.push({ kind: 'msg', key: msg.id, msg, idx })
  })
  return out
})

// Stack consecutive messages from the same author into one group (hides the
// repeated avatar/name) — but only when they're close in time, on the same day,
// and neither is a system log. Mirrors Discord's grouping.
const STACK_WINDOW_MS = 7 * 60 * 1000
const isConsecutive = (i: number) => {
  if (i <= 0) return false
  const cur = props.messages[i], prev = props.messages[i - 1]
  if (cur.kind === 'system' || prev.kind === 'system') return false
  if (cur.authorId !== prev.authorId) return false
  if (new Date(cur.timestamp).toDateString() !== new Date(prev.timestamp).toDateString()) return false
  return (cur.timestamp - prev.timestamp) < STACK_WINDOW_MS
}
const isOwn         = (m: Message) => m.authorId === props.myId

// ── Scroll anchoring ────────────────────────────────────────────────────────
// This used to scroll to the bottom on EVERY new message with no check for
// where you were, so reading history and having someone say something yanked you
// out of it mid-sentence. Now it only follows when you're already at the bottom;
// otherwise the new messages are counted and a jump pill appears.
const NEAR_BOTTOM_PX = 120   // "at the bottom" tolerance, so a stray pixel doesn't count as scrolled-up

const atBottom  = ref(true)
const missed    = ref(0)

const distanceFromBottom = () => {
  const n = el.value; if (!n) return 0
  return n.scrollHeight - n.scrollTop - n.clientHeight
}

/** Within this of the top, the next older page is asked for. */
const NEAR_TOP_PX = 300

/**
 * Set from asking for an older page until it lands or fails, so it is asked for
 * once, and so the reader is kept on their message when it lands above them.
 * Without that the browser keeps scrollTop, the new rows push everything down,
 * and you are thrown a page further back than you were reading.
 */
let olderAsked = false

const askForOlder = () => {
  const n = el.value
  if (n && n.scrollTop <= NEAR_TOP_PX && props.hasOlder && !props.loadingOlder && !olderAsked) {
    olderAsked = true
    emit('loadOlder')
  }
}

// ── Where the view is ───────────────────────────────────────────────────────
// A conversation opens at its newest message, or at the message you had
// scrolled up to. The list places itself once a conversation's rows are drawn,
// and from then on a scroll it did not make itself moves the remembered spot:
// its own placing says nothing about where you want to be.
const memory = props.memory ?? createScrollMemory()
const conversation = computed(() => props.conversation ?? '')

// Who may take another's link preview off. The conversation is "channel:<id>".
const { canInChannel } = useServers()
const canModerate = computed(() => !!props.serverId && canInChannel(props.serverId, conversation.value.replace(/^channel:/, '') || null, 'ManageMessages'))

/** The conversation whose rows are drawn and placed; null while one is arriving. */
let placed: string | null = null
/** Where the view was last put, or last seen. Anything else is someone scrolling it. */
let seenTop = 0
/** At the very newest message: stay there while anything above or below grows. */
let pinned = true
/** What you are reading, unless that is the newest: kept in place while a card or
 *  a picture above it comes, goes or loads. Not every browser does this itself. */
let held: Spot | null = null
/** The height of "Loading older messages…" when `held` was noted. It comes and goes
 *  above the rows and moves them, which is not a card changing. */
let heldLine = 0
const olderLine = ref<HTMLElement | null>(null)
const lineHeight = () => olderLine.value?.offsetHeight ?? 0
const hold = (spot: Spot | null) => { held = spot; heldLine = lineHeight() }
const PINNED_PX = 4

const rowOf = (dbId: string) => {
  const msg = props.messages.find(m => m.dbId === dbId)
  return msg ? el.value?.querySelector<HTMLElement>(`.msg[data-msg-id="${msg.id}"]`) ?? null : null
}
const viewSpot = () => {
  const n = el.value; if (!n) return null
  return spotAt(n.querySelectorAll<HTMLElement>('.msg[data-msg-id]'), row => ({
    id: props.messages.find(m => m.id === Number(row.dataset.msgId))?.dbId ?? null,
    top: row.offsetTop, height: row.offsetHeight,
  }), n.scrollTop)
}
/** Note where this conversation is being left. */
const remember = (spot?: Spot | null) => {
  if (placed !== conversation.value || props.loadingMsgs || !el.value?.clientHeight) return
  // The foot of a window back in history is not the newest message.
  const atEnd = props.live !== false && distanceFromBottom() <= NEAR_BOTTOM_PX
  memory.leave(conversation.value, atEnd ? null : spot === undefined ? viewSpot() : spot)
}
/** The list moving the view itself: not the person leaving for somewhere. */
const goTo = (top: number) => {
  const n = el.value; if (!n) return
  n.scrollTop = top
  seenTop = n.scrollTop
}
const reading = () => (pinned && props.live !== false ? null : viewSpot())
/** After the list has moved, or been moved to a message asked for. */
const moveDone = () => {
  const gap = distanceFromBottom()
  atBottom.value = gap <= NEAR_BOTTOM_PX
  pinned = gap <= PINNED_PX
  seenTop = el.value?.scrollTop ?? 0
  hold(reading())
  if (atBottom.value) missed.value = 0
}

const place = () => {
  const n = el.value; if (!n || props.loadingMsgs) return
  const spot = memory.spotOf(conversation.value)
  const row = spot ? rowOf(spot.id) : null
  if (spot && row) goTo(row.offsetTop - spot.offset)
  // Back in history with nothing remembered: a jump, which shows its own target.
  else if (props.live !== false) goTo(n.scrollHeight)
  placed = conversation.value
  moveDone()
  // The spot asked for, which the view may not reach until the rows have loaded.
  if (row) { hold(spot); askForOlder() }
}

const onScroll = () => {
  // A list still loading scrolls only because its rows left. Acting on that
  // asked for the next page of the window being replaced, which then landed on
  // the new one.
  if (placed !== conversation.value || props.loadingMsgs) return
  const wasAtBottom = atBottom.value
  const top = el.value?.scrollTop ?? 0
  const gap = distanceFromBottom()
  atBottom.value = gap <= NEAR_BOTTOM_PX
  // Only going up lets go of the bottom: a picture loading under it does not.
  if (gap <= PINNED_PX) pinned = true
  else if (top < seenTop) pinned = false
  const scrolled = top !== seenTop
  seenTop = top
  // Scrolling back down to the bottom clears the badge — you've seen them.
  if (atBottom.value && !wasAtBottom) missed.value = 0
  if (scrolled) { hold(reading()); remember(held ?? undefined) }
  askForOlder()
  if (atBottom.value && props.live === false && !props.loadingNewer) emit('loadNewer')
}

// An older page has landed above: keep the reader on the message they are on.
watch(() => props.messages[0]?.id, async () => {
  if (!olderAsked || placed !== conversation.value) return
  olderAsked = false
  // Read before the new rows are drawn: where the reader is now, which is not
  // where they were when the page was asked for if they scrolled while waiting.
  const spot = viewSpot()
  await nextTick()
  const row = spot ? rowOf(spot.id) : null
  if (spot && row) { goTo(row.offsetTop - spot.offset); hold(spot) }
  // The page may have changed what sits round the spot: note it as it is now.
  remember()
})
// The request finished without anything landing (an error, or nothing older).
watch(() => props.loadingOlder, loading => { if (!loading) olderAsked = false }, { flush: 'post' })

/**
 * Jump to the newest message.
 *
 * Deliberately INSTANT, by assigning scrollTop rather than scrollTo({behavior:
 * 'smooth'}). Smooth scrolling is animated on the rAF clock, so it silently
 * never advances in a throttled or backgrounded tab, and it can be interrupted
 * or disabled by prefers-reduced-motion. When that happens the user is left
 * where they were with the pill flicking back on — the one outcome this button
 * must never produce. Measured: the smooth version moved scrollTop 0 → 0.
 *
 * An instant assignment also means the single scroll event it emits already
 * reports the final position, so the handler agrees rather than fighting it.
 */
const scrollToBottom = async () => {
  await nextTick()
  const n = el.value; if (!n) return
  goTo(n.scrollHeight)
  moveDone()
  if (props.live !== false) memory.leave(conversation.value, null)
}

/**
 * Follow new messages only at the bottom of a LIVE window, and count only what
 * arrives at the bottom. An older page prepended above, or a newer page
 * appended to a window back in history, is not news — the last such page, the
 * one that makes the window live again, included.
 */
watch(
  () => [props.messages.length, props.messages[props.messages.length - 1]?.id, props.live] as const,
  async ([len, lastId], [prevLen, prevLastId, wasLive]) => {
    // Rows that arrive with a conversation are not arrivals; place() has those.
    if (placed !== conversation.value || props.loadingMsgs || lastId === prevLastId) return
    if (props.live === false) return
    if (wasLive === false) {
      // Nothing scrolls, so say here that there is more below now.
      pinned = false
      await nextTick()
      atBottom.value = distanceFromBottom() <= NEAR_BOTTOM_PX
      return
    }
    if (atBottom.value) { await scrollToBottom(); return }
    // Held in place. Count what arrived so the pill can say how much.
    if (len > (prevLen ?? 0)) missed.value += len - (prevLen ?? 0)
  },
)

// Another conversation, or this one loading again: its rows are about to change.
watch([conversation, () => props.loadingMsgs], () => {
  placed = null
  held = null
  olderAsked = false
  missed.value = 0
}, { flush: 'pre' })
// …and once they are drawn, go to where it was left.
watch([conversation, () => props.loadingMsgs], place, { flush: 'post' })
onMounted(place)

// Pictures, GIFs and cards arrive after the rows do, and the composer or a
// call bar changes the list's height: neither may push the view off its place.
const rowsBox = ref<HTMLElement | null>(null)
let hidden = false
const holdPlace = () => {
  const n = el.value; if (!n) return
  // Hidden behind a call stage: browsers need not keep the scroll position.
  if (!n.clientHeight) { hidden = true; return }
  if (hidden) { hidden = false; place(); return }
  if (placed !== conversation.value) return
  if (pinned && props.live !== false) goTo(n.scrollHeight)
  // A view that is not where it was last seen has been moved already: by the
  // browser holding the same place, or by a scroll that is about to be noted.
  else if (held && n.scrollTop === seenTop) {
    const row = rowOf(held.id)
    const top = row ? row.offsetTop - held.offset - (lineHeight() - heldLine) : seenTop
    if (Math.abs(top - seenTop) > 1) goTo(top)
  }
}
let sizes: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !el.value || !rowsBox.value) return
  sizes = new ResizeObserver(holdPlace)
  sizes.observe(el.value)
  sizes.observe(rowsBox.value)
})
onBeforeUnmount(() => sizes?.disconnect())

const startEdit = (msg: Message) => { editingId.value = msg.id; editingText.value = msg.content }

/*
 * Hover (owner-approved M-02): one tint surface glides to whichever message the
 * pointer is over, and one action bar rides on it, so the bar slides from row
 * to row instead of fading out and back in. Mouse and trackpad only (the
 * surface ignores touch; touch keeps the long-press sheet). The keyboard keeps
 * each row's own bar, revealed by :focus-visible in MessageItem.
 *
 * The bar is its own element above the rows, not a child of the surface: the
 * surface sits under the rows, so a bar inside it would be covered. It acts on
 * the row the surface is on (`current`), not on a hover id, because moving
 * onto the bar leaves the row.
 */
const bar = ref<HTMLElement | null>(null)
const placeBar = ([x, y, w]: number[]) => {
  const b = bar.value, n = el.value
  if (!b || !n) return
  // The surface has been put away: the bar goes with it, taking no room.
  if (!w) { b.style.transform = ''; return }
  // Above the row's top edge, as before, unless that would put it above the
  // visible top of the list; then just inside the row.
  const top = y - 16 < n.scrollTop ? y + 2 : y - 16
  b.style.transform = `translate(${x + w - 10}px, ${top}px) translateX(-100%)`
}
const hl = useSharedHighlight(el, '.msg', { onFrame: placeBar })
const barMsg = computed(() => {
  const id = Number(hl.current.value?.getAttribute('data-msg-id'))
  return Number.isFinite(id) ? props.messages.find(m => m.id === id) ?? null : null
})
// Kept through the fade-out, so the bar does not empty while it disappears.
const barFor = ref<Message | null>(null)
watch(barMsg, m => { if (m) barFor.value = m })
const barShown = computed(() => !!barMsg.value && editingId.value !== barMsg.value.id)
// Rows can move under the surface: a page loads above, a message is deleted, a
// reaction is added to a row above, an image grows. While the surface is up,
// any change in the list re-measures it (once a frame), or lets go when its row
// is gone. A new conversation, or a reload of this one, drops it at once: left
// where it was, it kept a short chat as tall as the long one before it.
watch([conversation, () => props.loadingMsgs], () => {
  hl.hide()
  el.value?.querySelectorAll('.msg-ghost').forEach(ghost => ghost.remove())
})
let refreshQueued = false
const queueRefresh = () => {
  if (refreshQueued) return
  refreshQueued = true
  requestAnimationFrame(() => { refreshQueued = false; hl.refresh() })
}
const onMediaLoad = () => { if (hl.current.value) queueRefresh() }
onMounted(() => el.value?.addEventListener('load', onMediaLoad, true))
onBeforeUnmount(() => el.value?.removeEventListener('load', onMediaLoad, true))
watch(hl.current, (row, _old, onCleanup) => {
  const list = el.value
  if (!row || !list) return
  const mo = new MutationObserver(queueRefresh)
  mo.observe(list, { childList: true, subtree: true, characterData: true })
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(queueRefresh)
  ro?.observe(row)
  onCleanup(() => { mo.disconnect(); ro?.disconnect() })
})
/*
 * Deleting a message (owner-approved M-08): the row squeezes out (scale .92 +
 * blur + fade, 160ms) out of the flow, and the rows below close the gap on the
 * close-up spring, or flat during a run of deletions (closeUpSpring).
 *
 * Rows are keyed <template v-for> fragments, which Vue removes on the spot
 * without a TransitionGroup leave. So the row leaves as a snapshot: before the
 * update, it is cloned and the rows below it are measured; after it, the clone
 * is laid back where the row stood and squeezed out, and the rows below spring
 * up from where they were. A channel switch or a page swap removes many rows
 * at once: those just go.
 */
let lastDeleteAt: number | null = null
const closing = new WeakMap<HTMLElement, Animation>()
let switching = false
const convKey = computed(() => conversation.value)
watch(convKey, () => { switching = true; nextTick(() => { switching = false }) }, { flush: 'pre' })
watch(() => props.messages.map(m => m.id), (now, prev) => {
  const list = el.value
  if (!list || switching || !prev || props.loadingMsgs) return
  const kept = new Set(now)
  const gone = prev.filter(id => !kept.has(id))
  if (!gone.length || gone.length > 3) return
  const view = list.getBoundingClientRect()
  const leaving = gone
    .map(id => list.querySelector<HTMLElement>(`.msg[data-msg-id="${id}"]`))
    .filter((r): r is HTMLElement => !!r)
    .map(row => ({ ghost: row.cloneNode(true) as HTMLElement, top: row.offsetTop }))
  // The rows on screen that may move: everything still there after the update.
  const rows = [...list.querySelectorAll<HTMLElement>('.msg')]
    .filter(r => !gone.includes(Number(r.dataset.msgId)) && r.getBoundingClientRect().top < view.bottom + 200)
  const before = rows.map(r => r.getBoundingClientRect())
  const spring = closeUpSpring(lastDeleteAt, performance.now())
  lastDeleteAt = performance.now()
  nextTick(() => {
    for (const { ghost, top } of leaving) {
      ghost.classList.add('msg-ghost')
      ghost.removeAttribute('data-msg-id')
      ghost.removeAttribute('tabindex')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { position: 'absolute', top: `${top}px`, left: '0', right: '0', margin: '0', pointerEvents: 'none' })
      list.appendChild(ghost)
      tweenAnimate(ghost, [
        { transform: 'none', opacity: 1, filter: 'blur(0px)' },
        { transform: 'scale(.92)', opacity: 0, filter: 'blur(4px)' },
      ], { duration: 160, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' }).finished.then(() => ghost.remove(), () => ghost.remove())
    }
    // `before` is where each row was SEEN, a close-up still running from a
    // deletion just before included. Cancel that and measure the layout, so the
    // new spring starts from what is on screen instead of jumping.
    rows.forEach(r => closing.get(r)?.cancel())
    flipDeltas(before, rows.map(r => r.getBoundingClientRect())).forEach(({ dy }, i) => {
      if (dy && rows[i].isConnected) closing.set(rows[i], springAnimate(rows[i], [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], spring, { fill: 'none' }))
    })
  })
}, { flush: 'pre' })

const startEditExternal = (msg: Message) => startEdit(msg)

/**
 * Scroll a loaded message into the middle of the view and flash it. Returns
 * false when it is not in the list, so the caller can load around it first.
 */
const revealMessage = async (dbId: string): Promise<boolean> => {
  // First: called straight after a window is loaded around the message, and the
  // list does not have those rows until it is redrawn.
  await nextTick()
  const target = props.messages.find(m => m.dbId === dbId)
  if (!target) return false
  const node = el.value?.querySelector<HTMLElement>(`[data-msg-id="${target.id}"]`)
  if (!node) return false
  node.scrollIntoView({ block: 'center' })
  // A jump you asked for is where you are now.
  moveDone()
  remember()
  node.classList.add('msg-flash')
  setTimeout(() => node.classList.remove('msg-flash'), 1200)
  return true
}
defineExpose({ scrollToBottom, startEditExternal, revealMessage })

const saveEdit  = () => {
  if (editingId.value === null || !editingText.value.trim()) return
  const msg = props.messages.find(m => m.id === editingId.value)
  if (msg) emit('edit', { ...msg, content: editingText.value.trim() })
  editingId.value = null; editingText.value = ''
}
const cancelEdit = () => { editingId.value = null; editingText.value = '' }
</script>
<template>
  <!-- Wrapper so the jump pill can sit OVER the scroller rather than scroll
       away with it. The scroller keeps its own class and ref. -->
  <div class="ml-wrap">
  <div class="ml" ref="el" @scroll.passive="onScroll">
    <div v-if="loadingOlder" ref="olderLine" class="ml-older" role="status">Loading older messages…</div>
    <!-- Only at the real beginning. Above a window that starts partway back it
         would announce "the very beginning" over messages that are not. -->
    <div v-if="!loadingMsgs && !hasOlder" class="welcome">
      <template v-if="isDM && dmPartner">
        <div class="dm-av"><Avatar :src="dmPartner.avatar ?? ''" :alt="dmPartner.name" :crop="(dmPartner as any).avatarCrop" /></div>
        <h3>{{ dmPartner.name }}</h3>
        <p>This is the beginning of your direct message history with <strong>{{ dmPartner.name }}</strong>.</p>
      </template>
      <template v-else-if="group">
        <div class="dm-av group-av">
          <Avatar v-if="group.avatar" :src="group.avatar" :alt="group.name" />
          <svg v-else width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </div>
        <h3>{{ group.name }}</h3>
        <p>Welcome to the beginning of the <strong>{{ group.name }}</strong> group.</p>
      </template>
      <template v-else>
        <div class="ch-icon"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/></svg></div>
        <h3>Welcome to #{{ channelName }}!</h3>
        <p>This is the very beginning of the <strong>#{{ channelName }}</strong> channel.</p>
      </template>
    </div>

    <!-- A spinner says "something is happening somewhere". This says "a
         conversation is arriving, and it will look like this" — the layout is
         already right when the messages land, so nothing jumps. -->
    <div v-if="loadingMsgs" class="ml-sk" role="status" aria-label="Loading messages">
      <div v-for="g in SK_GROUPS" :key="g.k" class="ml-sk-g">
        <Skeleton circle :h="40" />
        <div class="ml-sk-body">
          <div class="ml-sk-head">
            <Skeleton :w="g.name" :h="14" />
            <Skeleton :w="46" :h="10" :dim="0.6" />
          </div>
          <Skeleton v-for="(ln, i) in g.lines" :key="i" :w="ln" :h="12" :dim="0.85" />
        </div>
      </div>
    </div>
    <div v-else-if="messages.length===0 && !isDM" class="empty ml-empty">
      <p v-if="!canReadHistory">You can't read earlier messages in this channel.</p>
      <p v-else>No messages yet.<template v-if="canSend"> Say something! 👋</template></p>
    </div>

    <!-- v-if, not v-show: the outgoing channel's rows must leave the DOM, or
         the skeleton renders above stale content from wherever you just were. -->
    <!-- One box round the rows, so a row that grows late can be seen to. -->
    <div ref="rowsBox" class="ml-rows">
    <TransitionGroup v-if="!loadingMsgs" :name="messages.length ? 'msg-pop' : ''" tag="div" class="msg-list-inner">
      <template v-for="row in rows" :key="row.key">
        <div v-if="row.kind === 'divider'" class="day-divider"><span>{{ row.label }}</span></div>
        <MessageItem
          v-else
          :msg="row.msg" :idx="row.idx"
          :consecutive="isConsecutive(row.idx)"
          :isOwn="isOwn(row.msg)"
          :isEditing="editingId===row.msg.id"
          :editText="editingText"
          :myId="myId"
          :serverId="serverId"
          :can-send="canSend"
          :can-react="canReact"
          :can-moderate="canModerate"
          :typeIn="shouldType(row.msg, { settledIds, myId, channelVisible: pageVisible })"
          :class="{ 'msg-no-anim': !isNewMessage(row.msg.id) }"
          @react="(msgId,emoji) => emit('react',msgId,emoji)"
          @openEmoji="(msgId) => emit('openEmoji',msgId)"
          @edit="startEdit($event)"
          @editChange="editingText=$event"
          @editSave="saveEdit"
          @editCancel="cancelEdit"
          @openCtx="(e,msg) => emit('openCtx',e,msg)"
          @clickAuthor="(id) => emit('clickAuthor',id)"
          @reply="(msg) => emit('reply',msg)"
          @openReplyTree="(msg) => emit('openReplyTree',msg)"
          @jumpToMessage="(dbId) => emit('jumpToMessage',dbId)"
          @groupJoined="(g) => emit('groupJoined',g)"
          @serverJoined="onServerJoined"
        />
      </template>
    </TransitionGroup>
    </div>

    <TypingIndicator :typers="typers" />
    <!-- The one action bar, riding the hover surface (see placeBar). Its
         buttons are out of the tab order: the keyboard uses each row's own. -->
    <div ref="bar" class="ml-bar" :class="{ shown: barShown }" @click.stop>
      <template v-if="barFor">
        <button v-if="canReact" class="ap" tabindex="-1" @click.stop="emit('openEmoji', barFor.id)" v-tip="'React'">😀</button>
        <button v-if="canSend" class="ap" tabindex="-1" @click.stop="emit('reply', barFor)" v-tip="'Reply'"><CornerUpLeft :size="16" :stroke-width="1.5"/></button>
        <button v-if="isOwn(barFor) && canSend" class="ap" tabindex="-1" @click.stop="startEdit(barFor)" v-tip="'Edit'"><Pencil :size="16" :stroke-width="1.5"/></button>
        <button class="ap" tabindex="-1" @click.stop="emit('openCtx', $event, barFor)" v-tip="'More'"><Ellipsis :size="16" :stroke-width="1.5"/></button>
      </template>
    </div>
  </div>

    <Transition name="jump">
      <!-- Back in history, the way home is a reload of the present, not a
           scroll — the newest messages are not in the list at all. -->
      <div v-if="live === false" class="ml-away" role="status">
        <span class="ml-away-text">
          You're viewing older messages<template v-if="awayCount"> · {{ awayCount }} new</template>
        </span>
        <button class="ml-away-btn" @click="emit('jumpToPresent')">
          Jump to present <ChevronDown :size="14" :stroke-width="2.25" />
        </button>
      </div>
      <button v-else-if="!atBottom" class="ml-jump" @click="scrollToBottom()">
        <span v-if="missed">{{ missed }} new message{{ missed === 1 ? '' : 's' }}</span>
        <span v-else>Jump to present</span>
        <ChevronDown :size="14" :stroke-width="2.25" />
      </button>
    </Transition>
  </div>
</template>
<style scoped>
*{box-sizing:border-box;margin: 0;padding: 0}img{display:block;width:100%;height:100%;object-fit:cover}
/* min-height:0 — without it the flex child refuses to shrink and the scroller
   never actually scrolls. */
.ml-wrap{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.ml{flex:1;overflow: hidden auto;padding: 8px 0 0;display:flex;flex-direction:column;position:relative}
/* The hover surface (useSharedHighlight): the old per-row tint, full width. */
.ml{--hl-bg: var(--hover); --hl-radius: 0}
/* Same look as the per-row bar in MessageItem; it rides the surface. */
.ml-bar{
  position:absolute;left:0;top:0;z-index:10;
  background:var(--bg-panel);border:1px solid var(--border);border-radius: var(--edge-lg);
  display:none;gap: 1px;padding: 4px;box-shadow:var(--shadow-sm);
  opacity:0;pointer-events:none;
  transition: opacity var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine){
  .ml-bar{display:flex}
  .ml-bar.shown{opacity:1;pointer-events:auto}
}
.ap{width:28px;height:28px;border-radius: var(--edge-md);display:flex;align-items:center;justify-content:center;color:var(--text-3);font-size:16px;background:none;border:none;cursor:pointer;transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out)}
.ap:hover{background:var(--hover-strong);color:var(--text-1)}
.ap:active{transform:scale(.9)}
.ml-older{padding: 10px 16px;font-size:13px;color:var(--text-3);text-align:center}
/* A bar, not a pill: while you are back in history it stays for as long as you
   are there, so it sits across the foot of the list instead of floating. */
.ml-away{
  position:absolute;left:16px;right:16px;bottom:10px;z-index:5;
  display:flex;align-items:center;justify-content:space-between;gap: 12px;
  padding: 8px 8px 8px 14px;border-radius: var(--edge-lg);
  background:var(--bg-floor);box-shadow:var(--shadow-sm);
  font-size:13px;color:var(--text-1);
}
.ml-away-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ml-away-btn{
  display:flex;align-items:center;gap: 6px;flex:none;
  padding: 6px 12px;border-radius: var(--edge-md);border:none;cursor:pointer;
  background:var(--accent);color:var(--text-on-accent);font:inherit;font-weight:600;
}
.ml-jump{
  position:absolute;left:50%;transform:translateX(-50%);bottom:12px;z-index:5;
  display:flex;align-items:center;gap: 8px;
  padding: 8px 14px;border-radius: var(--edge-pill);border:none;cursor:pointer;
  background:var(--accent);color:var(--text-on-accent);
  font:inherit;font-size:13px;font-weight:600;
  box-shadow:var(--shadow-sm);
}
.ml-jump:hover{filter:brightness(1.08)}
/* The jump pill floats up 20px on a spring with a little bounce and drops 8px
   away quickly (owner-approved M-04). The away bar is anchored left and right,
   so it moves without the pill's -50% centring. */
.jump-enter-active{transition: opacity var(--dur-2) var(--ease-out), transform var(--spring-float-rise-dur) var(--spring-float-rise)}
.jump-leave-active{transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in)}
.ml-jump.jump-enter-from{opacity:0;transform:translateX(-50%) translateY(20px)}
.ml-jump.jump-leave-to{opacity:0;transform:translateX(-50%) translateY(8px)}
.ml-away.jump-enter-from{opacity:0;transform:translateY(20px)}
.ml-away.jump-leave-to{opacity:0;transform:translateY(8px)}
.welcome{padding: 20px 16px 16px;border-bottom:1px solid var(--divider);margin-bottom: 8px}
.ch-icon{width:52px;height:52px;border-radius: var(--edge-xl);background:var(--accent);color:var(--text-on-accent);display:flex;align-items:center;justify-content:center;margin-bottom: 12px}
.ch-icon svg{stroke:var(--text-on-accent)}
.dm-av{width:64px;height:64px;border-radius: 50%;overflow:hidden;margin-bottom: 14px;border:3px solid var(--bg-panel)}
.group-av{display:flex;align-items:center;justify-content:center;background:var(--accent);color:var(--text-on-accent);border:none}
.group-av svg{width:30px;height:30px;stroke:var(--text-on-accent)}
.welcome h3{font-size:26px;font-weight:800;color: var(--text-strong);margin-bottom: 4px}
.welcome p{font-size:14px;color:var(--text-3)}
.welcome strong{color: var(--text-strong)}
.ml-loading,.ml-empty{ display:flex;align-items:center;gap: 10px;padding: 24px 16px; }
.ml-sk{padding: 16px 16px 8px;display:flex;flex-direction:column;gap: 18px}
.ml-sk-g{display:flex;gap: 14px;align-items:flex-start}
.ml-sk-body{flex:1;min-width:0;display:flex;flex-direction:column;gap: 8px}
.ml-sk-head{display:flex;align-items:center;gap: 8px;margin-bottom: 1px}
.spin{animation:spin .8s linear infinite;flex-shrink:0}
.ml::-webkit-scrollbar{width:4px}.ml::-webkit-scrollbar-track{background:transparent}.ml::-webkit-scrollbar-thumb{background:var(--track);border-radius: 2px}

/* New message pop-in — only applies to genuinely new sends/receives via the
   msg-no-anim escape hatch set by MessageList for anything present at the
   moment a chat's history finished loading (see settledIds in the script). */
.msg-list-inner { display: contents; }
/* Laid out as the list itself is, so the rows sit as they did without it. */
.ml-rows{display:flex;flex-direction:column;flex-shrink:0}

/* Per-day date divider */
.day-divider{display:flex;align-items:center;margin: 14px 16px 6px;height:0}
.day-divider::before,.day-divider::after{content:'';flex:1;height:1px;background:var(--divider)}
.day-divider span{padding: 0 10px;font-size:11px;font-weight:700;color:var(--text-3);white-space:nowrap}
/* The highest-frequency animation in the app — every message that arrives, in
   every channel, all day. It earns an entrance (it explains where the message
   came from and stops the list changing under you without warning) but not a
   personality.
   Two things changed. The curve was cubic-bezier(.34,1.56,.64,1): the 1.56
   overshoots, so each message BOUNCED past its resting place and settled back.
   Charming once, noise by the hundredth, and it is the one animation nobody in
   a busy channel can look away from. And the fade ran at --dur-3 (240ms), the
   band for popovers and panels; a message is neither. */
/* A new row rises 10px into place (owner-approved M-01, the pass-1 rise); a
   message from someone else then types itself out (v-type-out). */
.msg-pop-enter-active { transition: opacity var(--dur-3) var(--ease-out), transform var(--dur-3) var(--ease-out); }
.msg-pop-enter-from { opacity: 0; transform: translateY(10px); }
.msg-no-anim.msg-pop-enter-active { transition:none; }
.msg-no-anim.msg-pop-enter-from   { opacity: 1; transform: none; }
</style>