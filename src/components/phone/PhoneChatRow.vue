<script setup lang="ts">
/**
 * A row of the phone's chat list, which a finger can swipe: to the left for
 * Mute and Pin, to the right to mark it read. Everything a swipe does is also
 * in the long-press menu.
 *
 * It only draws what it is given. Which row is open is the parent's to hold,
 * so there is never more than one: the row asks with `open` and follows the
 * prop. The rules of the gesture are in composables/rowSwipe.
 *
 * Longhands and `transform` in here: the Android app's Chromium 86 WebView
 * knows neither `inset` nor `translate`.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { Bell, BellOff, MailOpen, Phone, Pin, PinOff, ShieldCheck, UsersRound, Volume2 } from 'lucide-vue-next'
import Avatar from '@/components/ui/Avatar.vue'
import StatusDot from '@/components/ui/StatusDot.vue'
import UnreadBadge from '@/components/ui/UnreadBadge.vue'
import { createSpring, PALETTE } from '@/motion'
import { statusLabel } from '@/composables/usePresence'
import type { AvatarCrop } from '@/types'
import { REST, claim, fingerSpeed, inDeadEdge, keepSide, rowFrom, rowName, settle, type Side } from '@/composables/rowSwipe'

const props = defineProps<{
  id: string; name: string; time: string; who: string; line: string
  unread: number; mentions: number; muted: boolean; pinned: boolean
  typing: boolean; room: string | null; inCall: boolean; active: boolean; open: boolean
  /** A server's own messages: marked as one, with no Mute, no Pin and no swipe to the left. */
  server: boolean
  /** The face. Plain values, so a row nothing happened to is not drawn again. */
  shape: 'person' | 'group' | 'server'; src: string | null; crop: AvatarCrop | null; status: string | null
}>()
const emit = defineEmits<{ select: []; menu: [MouseEvent]; mute: []; pin: []; read: []; open: [boolean] }>()

const label = computed(() => rowName({ ...props, presence: props.status && statusLabel(props.status) }))
/** Nothing for the second line, as with a friend never written to: the name then stands alone, at the face's middle. */
const bare = computed(() => !props.typing && !props.who && !props.line && !props.room && !props.inCall
  && !props.pinned && !props.mentions && !props.unread)
const can = () => ({ read: props.unread > 0, act: !props.server })

/** The finger on the row, from the moment it lands. */
let gesture: {
  id: number; x0: number; y0: number
  /** Where the row was when it became this finger's. */
  base: number
  claimed: boolean
  samples: { x: number; t: number }[]
} | null = null

// ── drawing ─────────────────────────────────────────────────────────────────
const root = ref<HTMLElement | null>(null)
const main = ref<HTMLElement | null>(null)
/** Which side's buttons are showing. It stays while the row goes home, so a small overshoot cannot swap them. */
const side = ref<Side | null>(props.open ? 'acts' : null)
/** The side the row may not cross out of on its way back to its place. */
let wall: Side | null = null
/** Where the row is drawn, px from its place. */
let x = props.open ? REST : 0

const draw = (to: number) => {
  x = keepSide(to, wall)
  if (main.value) main.value.style.transform = x ? `translate3d(${x}px, 0, 0)` : ''
}
const spring = createSpring(PALETTE.tabs, v => draw(v as number), props.open ? REST : 0, { restDelta: 0.5 })

const goTo = (to: number, speed?: number) => {
  if (to === REST) side.value = 'acts'
  wall = to === REST ? null : side.value
  // Home and still: nothing is uncovered any more.
  void spring.to(to, speed).then(() => { if (x === 0 && !gesture?.claimed) side.value = null })
}

watch(() => props.open, open => {
  // Under a finger the row is the finger's: letting go decides.
  if (!gesture?.claimed) goTo(open ? REST : 0)
})

onMounted(() => draw(x))
onBeforeUnmount(() => { gesture = null; spring.stop() })

// ── the finger ──────────────────────────────────────────────────────────────
/** The click a drag may leave behind is not a tap. */
let swallow = false

const onDown = (e: PointerEvent) => {
  // A second finger changes nothing.
  if (!e.isPrimary) return
  swallow = false
  // A first finger down proves the one before it is gone, though its end was
  // never reported. A row it left mid-drag goes back to where it rested.
  if (gesture?.claimed) goTo(props.open ? REST : 0)
  gesture = null
  if (e.pointerType === 'mouse') return
  const box = root.value!.getBoundingClientRect()
  if (inDeadEdge(e.clientX, box.left, box.right)) return
  gesture = { id: e.pointerId, x0: e.clientX, y0: e.clientY, base: 0, claimed: false, samples: [{ x: e.clientX, t: e.timeStamp }] }
}

const onMove = (e: PointerEvent) => {
  if (!gesture || e.pointerId !== gesture.id) return
  const dx = e.clientX - gesture.x0
  const dy = e.clientY - gesture.y0
  gesture.samples.push({ x: e.clientX, t: e.timeStamp })
  if (!gesture.claimed) {
    const owner = claim(dx, dy, props.open || x < 0, can())
    if (owner === 'undecided') return
    if (owner === 'scroll') { gesture = null; return }
    gesture.claimed = true
    // It may be on its way somewhere: catch it where it is.
    wall = null
    spring.jump(x)
    gesture.base = x
    try { root.value!.setPointerCapture(e.pointerId) } catch { /* a pointer that already left */ }
  }
  const at = rowFrom(gesture.base, dx, can())
  if (at !== 0) side.value = at > 0 ? 'read' : 'acts'
  spring.jump(at)
}

const onUp = (e: PointerEvent) => {
  if (!gesture || e.pointerId !== gesture.id) return
  const { claimed, samples } = gesture
  gesture = null
  if (!claimed) return
  swallow = true
  samples.push({ x: e.clientX, t: e.timeStamp })
  const speed = fingerSpeed(samples, e.timeStamp)
  const result = settle(x, speed, can())
  // Before the read, which takes away what `can` goes by.
  goTo(result.to, speed)
  if (result.read) emit('read')
  const open = result.to === REST
  if (open !== props.open) emit('open', open)
}

/** The browser took the pointer back: the row returns to where it rested. */
const onCancel = (e: PointerEvent) => {
  if (!gesture || e.pointerId !== gesture.id) return
  const { claimed } = gesture
  gesture = null
  if (claimed) goTo(props.open ? REST : 0)
}

const onClick = (e: MouseEvent) => {
  // detail 0 is a keyboard's click, which no drag made.
  if (!swallow || e.detail === 0) return
  swallow = false
  e.preventDefault()
  e.stopPropagation()
}

const onTap = () => {
  if (props.open) emit('open', false)
  else emit('select')
}

const onMenu = (e: MouseEvent) => {
  // A finger that is dragging the row is not holding it for a menu.
  if (gesture?.claimed) { e.preventDefault(); e.stopPropagation(); return }
  gesture = null
  emit('menu', e)
  if (props.open) emit('open', false)
}
</script>

<template>
  <div
    ref="root" class="pc-row" :data-chat="props.id"
    @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp"
    @pointercancel="onCancel" @lostpointercapture.self="onCancel"
    @click.capture="onClick" @contextmenu="onMenu"
  >
    <button
      ref="main" type="button" class="pc-main" :class="{ active: props.active }"
      :aria-label="label" :aria-current="props.active ? 'true' : undefined" @click="onTap"
    >
      <span class="pc-face">
        <template v-if="props.shape === 'person'">
          <Avatar still :src="props.src ?? ''" :alt="props.name" :crop="props.crop" />
          <StatusDot class="pr-dot" :status="props.status" />
        </template>
        <Avatar still v-else-if="props.shape === 'server'" :src="props.src ?? ''" :alt="props.name" :crop="props.crop" square />
        <span v-else class="pc-grp">
          <Avatar still v-if="props.src" :src="props.src" :alt="props.name" />
          <UsersRound v-else :size="22" :stroke-width="2.25" />
        </span>
      </span>
      <span class="pc-body">
        <span class="pc-top">
          <span class="pc-name" :class="{ muted: props.muted }">{{ props.name }}</span>
          <ShieldCheck v-if="props.server" class="pc-srv" :size="14" :stroke-width="2.25" />
          <BellOff v-if="props.muted" class="pc-bell" :size="14" />
          <span class="pc-time" :class="{ fresh: props.unread > 0 && !props.muted }">{{ props.time }}</span>
        </span>
        <span v-if="!bare" class="pc-bottom">
          <span class="pc-line" :class="{ fresh: props.unread > 0 }">
            <template v-if="props.typing">typing<span class="pc-tdots"><span class="pc-tdot" /><span class="pc-tdot pc-t2" /><span class="pc-tdot pc-t3" /></span></template>
            <template v-else>{{ props.who }}{{ props.line }}</template>
          </span>
          <span v-if="props.room" class="pc-room"><Volume2 :size="14" /><span class="pc-room-name">{{ props.room }}</span></span>
          <Phone v-if="props.inCall" class="pc-call" :size="15" />
          <Pin v-if="props.pinned && props.unread === 0" class="pc-pin-mark" :size="15" />
          <span v-if="props.mentions > 0" class="pc-at">@</span>
          <UnreadBadge :count="props.unread" :muted="props.muted" :cap="99" />
        </span>
      </span>
    </button>

    <div class="pc-under pc-under-read" :class="{ shown: side === 'read' }" :inert="side === 'read' ? undefined : true">
      <button type="button" class="pc-read" @click="emit('read'); emit('open', false)">
        <MailOpen :size="20" /><span>Read</span>
      </button>
    </div>
    <div v-if="!server" class="pc-under pc-under-acts" :class="{ shown: side === 'acts' }" :inert="props.open ? undefined : true">
      <button type="button" class="pc-mute" @click="emit('mute'); emit('open', false)">
        <component :is="props.muted ? Bell : BellOff" :size="20" /><span>{{ props.muted ? 'Unmute' : 'Mute' }}</span>
      </button>
      <button type="button" class="pc-pin" @click="emit('pin'); emit('open', false)">
        <component :is="props.pinned ? PinOff : Pin" :size="20" /><span>{{ props.pinned ? 'Unpin' : 'Pin' }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* The row's own fill is behind everything, for the few px a spring runs past.
   pan-y: the list scrolls, sideways is the row's. */
.pc-row {
  position: relative; overflow: hidden; flex-shrink: 0;
  background: var(--bg-raised);
  touch-action: pan-y;
  content-visibility: auto;
  contain-intrinsic-size: 66px;
  contain-intrinsic-size: auto 66px;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
}

/* Opaque, so the buttons never shine through. The press veil is the app's own
   (style.css), and there is no hover look: a phone has none. */
.pc-main {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 12px;
  width: 100%; min-height: 66px; padding: 8px 14px 8px 16px; border: 0;
  background-color: var(--bg-raised);
  color: inherit; font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pc-main.active { background-image: linear-gradient(var(--hover), var(--hover)); }
/* The row clips, so the focus ring goes inside. */
.pc-main:focus-visible, .pc-under button:focus-visible { outline-offset: -2px !important; }

.pc-face { position: relative; flex: none; width: 48px; height: 48px; }
.pc-grp {
  display: flex; align-items: center; justify-content: center; overflow: hidden;
  width: 48px; height: 48px; border-radius: 50%; flex-shrink: 0;
  background: linear-gradient(135deg, var(--accent), #7b68ee); color: var(--text-strong);
}
/* The dot's holes show the surface under it. */
.pr-dot { position: absolute; right: -1px; bottom: -1px; width: 13px; height: 13px; border-radius: 50%; border: 2.5px solid var(--bg-raised); background: var(--bg-raised); }
/* The open row and a pressed one have a veil over the fill; the ring takes it too. */
.pc-main.active .pr-dot { border-color: transparent; background-image: linear-gradient(var(--hover), var(--hover)); }
.pc-main:active .pr-dot { border-color: transparent; background-image: linear-gradient(var(--press-veil), var(--press-veil)); }
.pc-main.active:active .pr-dot { background-image: linear-gradient(var(--press-veil), var(--press-veil)), linear-gradient(var(--hover), var(--hover)); }
.pc-body { flex: 1; min-width: 0; display: flex; flex-direction: column; }

.pc-top { display: flex; align-items: center; gap: 4px; }
.pc-name, .pc-line, .pc-room-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-name { font-size: 16px; line-height: 20px; font-weight: 600; color: var(--text-strong); }
.pc-name.muted { color: var(--text-2); }
.pc-srv { flex-shrink: 0; color: var(--text-3); }
.pc-bell { flex-shrink: 0; color: var(--text-3); }
.pc-time { flex-shrink: 0; margin-left: auto; padding-left: 4px; font-size: 12px; color: var(--text-3); }
.pc-time.fresh { color: var(--accent-text); font-weight: 600; }

.pc-bottom { display: flex; align-items: center; gap: 6px; margin-top: 2px; min-height: 20px; font-size: 14px; line-height: 20px; color: var(--text-3); }
.pc-line { flex: 1 1 0; }
.pc-line.fresh { color: var(--text-1); }
.pc-room { display: flex; align-items: center; gap: 3px; min-width: 0; max-width: 40%; font-size: 13px; font-weight: 600; color: var(--green-text); }
.pc-room svg, .pc-call, .pc-pin-mark { flex-shrink: 0; }
.pc-at { flex-shrink: 0; font-weight: 700; color: var(--accent-text); }

/* An offset between the three dots of one loop, written in the shorthand. */
.pc-tdots { display: inline-flex; gap: 3px; margin-left: 4px; vertical-align: middle; }
.pc-tdot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: .35; animation: pc-tdot 1.2s var(--ease-inout) infinite; }
.pc-t2 { animation: pc-tdot 1.2s var(--ease-inout) .16s infinite; }
.pc-t3 { animation: pc-tdot 1.2s var(--ease-inout) .32s infinite; }
@keyframes pc-tdot {
  0%, 60%, 100% { opacity: .35; }
  30% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .pc-tdot { animation: none; opacity: 1 }
}
:global(:root[data-motion="off"] .pc-tdot) { animation: none; opacity: 1 }

/* Uncovered by the row; they do not move. Only the side the row is moved from
   is visible, which also keeps the other out of reach where `inert` is not known. */
.pc-under { position: absolute; top: 0; bottom: 0; left: 0; display: flex; visibility: hidden; }
.pc-under.shown { visibility: visible; }
.pc-under button {
  display: flex; align-items: center; justify-content: center;
  border: 0; border-radius: 0; font-family: inherit;
  -webkit-tap-highlight-color: transparent;
}
.pc-under-read { width: 50%; }
.pc-under .pc-read { width: 100%; gap: 8px; justify-content: flex-start; padding: 0 0 0 24px; background: var(--accent); color: var(--text-on-accent); font-size: 13px; font-weight: 600; }
/* Mute's colour runs on to the left, under a row pulled past the two buttons. */
.pc-under-acts { right: 0; justify-content: flex-end; background: var(--bg-chatbar); }
.pc-mute, .pc-pin { flex-direction: column; gap: 4px; width: 72px; padding: 0; font-size: 12px; font-weight: 600; }
.pc-mute { background: var(--bg-chatbar); color: var(--text-1); }
.pc-pin { background: var(--accent); color: var(--text-on-accent); }
</style>
