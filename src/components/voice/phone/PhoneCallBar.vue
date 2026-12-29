<script setup lang="ts">
/**
 * The call you are in, at the bottom of a touch phone while the call screen is
 * folded away: faces, the call's name and time (which open the screen), the
 * microphone and Leave.
 *
 * It is one element at app level. The parent says how far above the bottom
 * edge it rests (`bottom`, see callBarPlace: the tabs, the composer, or in
 * between under a finger) and whether it shows. Coming and going it rides the
 * toast spring; out of the way of the keyboard 315/32, and the header's chip
 * stands in (PhoneCallChip). It says how high it is (`height`), so that room
 * is kept free under it.
 *
 * On a failed join it turns red with the reason and has no microphone; Leave
 * dismisses it.
 *
 * Whatever slides into its place as it goes must not get a second tap meant
 * for Leave: a shield stays there until the bar has gone, and 300ms at least.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-vue-next'
import Avatar from '@/components/ui/Avatar.vue'
import { barTakesPress } from '@/composables/callBarPlace'
import { formatElapsed } from '@/composables/phoneCallRules'
import { createSpring, PALETTE, type Spring, type SpringHandle } from '@/motion'
import type { AvatarCrop } from '@/types'

const props = defineProps<{
  shown: boolean
  keyboard: boolean
  /** Px above the bottom edge. */
  bottom: number
  /** A conversation is up: what a push or a pop moves the bar with. */
  conversation: boolean
  dragging: boolean
  name: string
  talking: boolean
  startedAt: number | null
  failure?: string | null
  people: { id: string; name: string; avatar: string; crop?: AvatarCrop | null }[]
  muted: boolean
  /** The server muted you, or there is no microphone to open. */
  micLocked: boolean
  micReason: string
}>()

const emit = defineEmits<{ open: []; mic: []; leave: []; height: [px: number] }>()

const KEYBOARD_SPRING: Spring = { stiffness: 315, damping: 32 }
const SHIELD_MS = 300
const FACES = 3

// What it says is kept while it goes: by then the call has no name.
const snapshot = () => ({
  name: props.name, talking: props.talking, failure: props.failure ?? null, people: props.people,
  muted: props.muted, micLocked: props.micLocked, micReason: props.micReason, startedAt: props.startedAt,
})
const held = shallowRef(snapshot())
// Read again as it comes back: what changed while the screen was up counts.
watch(() => (props.shown ? snapshot() : null), now => { if (now) held.value = now })

const present = computed(() => props.shown && !props.keyboard)

// ── Coming and going ────────────────────────────────────────────────────────
const bar = ref<HTMLElement | null>(null)
const drawn = ref(present.value)
/** 0 at rest, 1 a whole bar lower. */
let at = present.value ? 0 : 1
let spring: SpringHandle | null = null
/** Sliding: not yet where it was sent. */
let moving = false
const put = (y: number) => {
  at = y
  if (bar.value) bar.value.style.transform = y ? `translateY(${y * 100}%)` : ''
}
const slide = (to: 0 | 1, how: Spring) => {
  spring?.stop()
  const mine = createSpring(how, v => put(v as number), at, { restDelta: 0.002 })
  spring = mine
  moving = true
  if (!to) drawn.value = true
  void mine.to(to).then(() => {
    if (spring !== mine) return
    moving = false
    if (to && !present.value) drawn.value = false
  })
}
watch([() => props.shown, () => props.keyboard], ([shown, keyboard], [wasShown, wasKeyboard]) => {
  if (shown) left = false
  if (!shown && wasShown && !wasKeyboard) guard()
  const now = shown && !keyboard
  if (now === (wasShown && !wasKeyboard)) return
  slide(now ? 0 : 1, shown && keyboard !== wasKeyboard ? KEYBOARD_SPRING : PALETTE.toast)
}, { flush: 'post' })

// ── Travelling with the pane ────────────────────────────────────────────────
// Only a push, a pop or a finger let go moves it on a curve: a composer that
// grows under it takes it along at once.
const travelling = ref(false)
let travelTimer: ReturnType<typeof setTimeout> | undefined
watch([() => props.conversation, () => props.dragging], ([, dragging], [, wasDragging]) => {
  if (dragging && !wasDragging) return
  travelling.value = true
  clearTimeout(travelTimer)
  travelTimer = setTimeout(() => { travelling.value = false }, 500)
})

// ── Presses ─────────────────────────────────────────────────────────────────
const shielded = ref(false)
let shieldTimer: ReturnType<typeof setTimeout> | undefined
const guard = () => {
  shielded.value = true
  clearTimeout(shieldTimer)
  shieldTimer = setTimeout(() => { shielded.value = false }, SHIELD_MS)
}
/** Leave was pressed: nothing more is taken until the bar has gone. */
let left = false
const press = (act: () => void) => {
  if (barTakesPress({ shown: props.shown, keyboard: props.keyboard, moving, left })) act()
}
const onLeave = () => press(() => {
  left = true
  guard()
  emit('leave')
})

// ── Its clock and its height ────────────────────────────────────────────────
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
watch(() => props.shown, shown => {
  clearInterval(clock)
  if (!shown) return
  now.value = Date.now()
  clock = setInterval(() => { now.value = Date.now() }, 1000)
}, { immediate: true })
const time = computed(() => (held.value.startedAt === null ? 'Connecting…' : formatElapsed(now.value - held.value.startedAt)))

const faces = computed(() => held.value.people.slice(0, FACES))
const more = computed(() => held.value.people.length - faces.value.length)

/** As high as it has been drawn: what Leave holds behind it. */
const high = ref(52)
let sizes: ResizeObserver | null = null
onMounted(() => {
  put(at)
  if (typeof ResizeObserver === 'undefined' || !bar.value) return
  // 0 is a bar put away.
  sizes = new ResizeObserver(() => {
    const px = bar.value?.offsetHeight ?? 0
    if (px) high.value = px
    emit('height', px)
  })
  sizes.observe(bar.value)
})
onBeforeUnmount(() => {
  sizes?.disconnect()
  spring?.stop()
  clearInterval(clock)
  clearTimeout(shieldTimer)
  clearTimeout(travelTimer)
  emit('height', 0)
})
</script>

<template>
  <div class="pcb-place" :class="{ travel: travelling && !props.dragging }" :style="{ '--rest': `${props.bottom}px` }">
    <div v-show="drawn" ref="bar" class="pcb" :class="{ failed: !!held.failure, away: props.keyboard }" :role="held.failure ? 'status' : undefined">
      <button type="button" class="pcb-open" :aria-label="`Return to call: ${held.name}, ${held.failure ?? time}`" @click="press(() => emit('open'))">
        <span v-if="faces.length && !held.failure" class="pcb-faces" aria-hidden="true">
          <span v-for="p in faces" :key="p.id" class="pcb-face"><Avatar still :src="p.avatar" alt="" :crop="p.crop" /></span>
          <span v-if="more > 0" class="pcb-face pcb-more">+{{ more }}</span>
        </span>
        <Volume2 v-else class="pcb-lone" :size="20" aria-hidden="true" />
        <span class="pcb-text">
          <span class="pcb-name">{{ held.name }}</span>
          <span class="pcb-sub">
            <span v-if="!held.failure" class="pcb-dot" :class="{ talking: held.talking }" aria-hidden="true" />
            <span class="pcb-time">{{ held.failure ?? time }}</span>
          </span>
        </span>
      </button>
      <button
        v-if="!held.failure" v-press="0.94" type="button" class="pcb-btn pcb-mic" :class="{ off: held.muted || held.micLocked }"
        :aria-pressed="held.muted || held.micLocked" :aria-label="held.micLocked ? held.micReason : held.muted ? 'Unmute' : 'Mute'"
        :disabled="held.micLocked" @click="press(() => emit('mic'))"
      ><component :is="held.muted || held.micLocked ? MicOff : Mic" :size="22" aria-hidden="true" /></button>
      <button v-press="0.94" type="button" class="pcb-btn pcb-leave" aria-label="Leave call" @click="onLeave"><PhoneOff :size="21" aria-hidden="true" /></button>
    </div>
    <div v-if="shielded || (drawn && !props.shown)" class="pcb-shield" :style="{ height: `${high}px` }" aria-hidden="true" @click.stop />
  </div>
</template>

<style scoped>
/* Over the app's panes and the pages in them (details 40, pinned 100), under
   everything that opens over the app: from the emoji sheet's scrim (499) up.
   callBarStack.test reads the numbers. It takes no presses itself: only the bar and the shield. */
.pcb-place {
  position: fixed; right: 0; bottom: 0; left: 0; z-index: 400; height: 0;
  transform: translateY(calc(-1 * max(env(safe-area-inset-bottom, 0px), var(--rest, 0px))));
}
.pcb-place.travel { transition: transform var(--dur-4) var(--ease-out); }
.pcb, .pcb-shield { position: absolute; right: 0; bottom: 0; left: 0; }
.pcb.away { pointer-events: none; }

/* The mock's green-tinted ground, opaque in every theme. */
.pcb {
  display: flex; align-items: center; min-height: 52px;
  padding-left: env(safe-area-inset-left, 0px); padding-right: calc(6px + env(safe-area-inset-right, 0px));
  background: linear-gradient(rgba(var(--green-rgb), .16), rgba(var(--green-rgb), .16)), var(--bg-panel);
  color: var(--text-strong);
  -webkit-user-select: none; user-select: none;
}
.pcb-open {
  flex: 1; display: flex; align-items: center; gap: 10px;
  min-width: 0; min-height: 52px; margin: 0; padding: 0 4px 0 14px; border: 0;
  background: none; color: inherit; font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pcb-open:focus-visible { outline-offset: -2px !important; }
.pcb-faces { flex: none; display: flex; }
.pcb-face {
  flex: none; width: 28px; height: 28px; margin-left: -8px; border-radius: 50%; overflow: hidden;
  background: var(--bg-deep); box-shadow: 0 0 0 2px var(--bg-panel);
}
.pcb-face:first-child { margin-left: 0; }
.pcb-more { display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; color: var(--text-1); }
.pcb-lone { flex: none; }
.pcb-text { display: flex; flex-direction: column; min-width: 0; }
.pcb-name, .pcb-time { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pcb-name { font-size: 14px; font-weight: 600; line-height: 18px; }
.pcb-sub { display: flex; align-items: center; gap: 6px; min-width: 0; line-height: 16px; }
.pcb-time { font-size: 12px; color: var(--green-text); font-variant-numeric: tabular-nums; }
.pcb-dot {
  flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--green);
  opacity: .4; transform: scale(.75);
  transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out);
}
.pcb-dot.talking { opacity: 1; transform: none; }

.pcb-btn {
  flex: none; display: flex; align-items: center; justify-content: center;
  width: 44px; height: 44px; margin: 0; padding: 0; border: 0; border-radius: var(--edge-xl);
  background: none; color: var(--text-1);
  -webkit-tap-highlight-color: transparent;
}
.pcb-mic.off, .pcb-leave { color: var(--danger-text); }
.pcb-btn:disabled { opacity: .5; }

/* A join that failed is no call going on: the connection strip's red. */
.pcb.failed { background: var(--danger-hover); color: var(--text-on-danger-hover); }
.pcb.failed .pcb-time, .pcb.failed .pcb-leave { color: inherit; }
.pcb.failed .pcb-time { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

@media (prefers-reduced-motion: reduce) {
  .pcb-dot { transition: none; }
}
</style>
