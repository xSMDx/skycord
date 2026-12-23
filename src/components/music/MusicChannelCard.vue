<script setup lang="ts">
/**
 * One music channel in a call: what is playing, the transport, the skip vote,
 * shuffle and loop, who is listening, and the Up next and History lists
 * (screens B and D).
 *
 * Who may change it is musicControl's call (`canControlMusic`): people
 * listening, anyone in the call when the channel is open, or someone with
 * Manage music. Without control the transport, shuffle and loop are disabled
 * and Join is the way in. History exists only for a channel in a server: DM
 * and group calls keep none, so their card shows Up next alone.
 *
 * The phone sheet asks for `phone` (screen K): a big centred cover, Save and
 * Add in a row under the transport, no search field (Add asks the host for the
 * search page), and every target 44px. No other host passes it.
 *
 * Autoplay (screens B and K) is a row with a switch above the search, and on the
 * phone a button between Save and Add. Only where the server can do it: an
 * older one, or one with no source for it, sends no `autoplayable`.
 *
 * The top of the card is washed with the cover's main colour (useCoverTint;
 * owner's pick tint=A): a host that says so (`washHosted`: the call panel, the
 * phone sheet) is handed it and draws it from its own top, edge to edge. And the Up next tab says how many are waiting. A
 * History row that can be queued again shows the arrow at all times to someone
 * with control (replay=always): it is Play again, and the row has no menu. A
 * long title or artist slides there as it does everywhere (PingPongText).
 *
 * Motion (applying-motion-taste):
 *   - a new song's wash crosses on the cover swap's timings, opacity only;
 *   - the cover and a mode icon that change cross through a blur, out 150ms and
 *     in 300ms (the settings page timings, without the delay); the title and
 *     artist swap letter by letter (SwapText), and one that is too long for
 *     the card moves on hover (PingPongText);
 *   - the heart fills at once and bursts the icon-button particles (HeartButton);
 *   - transport buttons press on the press recipe (v-press) and share one
 *     hover surface;
 *   - the skip count arrives on the badge spring and its digits roll;
 *   - the vote banner comes into focus and the content below it moves by FLIP
 *     transforms: nothing animates a height;
 *   - one shared surface glides to the hovered History row, and its heart takes
 *     the time's place at once, as Up next's row controls appear;
 *   - a face that joins slides in, hover lifts it, one tooltip names it, and
 *     the first render sits still; past the cap "+N" is one more circle and
 *     its digits roll.
 */
import { computed, ref, watch, nextTick, onBeforeUnmount, onMounted, type Slots } from 'vue'
import { ChevronLeft, Shuffle, SkipBack, SkipForward, Pause, Play, Plus, Repeat, Repeat1, Headphones, Music, Undo2, Infinity as InfinityMark } from 'lucide-vue-next'
import AnimatedTabs, { type TabDef } from '@/components/ui/AnimatedTabs.vue'
import RollingNumber from '@/components/ui/RollingNumber.vue'
import SwapText from '@/components/ui/SwapText.vue'
import Avatar from '@/components/ui/Avatar.vue'
import PingPongText from '@/components/ui/PingPongText.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import AutoplayTag from './AutoplayTag.vue'
import MusicQueueList from './MusicQueueList.vue'
import MusicSearch from './MusicSearch.vue'
import SongCover from './SongCover.vue'
import CoverWash from './CoverWash.vue'
import { useCoverTint } from './useCoverTint'
import { replaySource, personOf, historyHeart, heartName } from './historyReplay'
import HeartButton from './HeartButton.vue'
import { phoneActions, faceCap, capFaces } from './phoneCard'
import { refusals } from './musicSearchWiring'
import { heartPlan, savedTrackOf, planKey, pressHeart, createHeartTracker, heartMemory, cardShowsRefusal, type HeartDeps, type HeartPlan } from './musicSearchLogic'
import { voice } from '@/composables/useVoice'
import { useMusicRights } from '@/composables/useMusicRights'
import { useApi } from '@/composables/useApi'
import {
  music, musicNow, channelElapsed, skipMusic, togglePauseMusic, previousMusic, setMusicShuffle, setMusicLoop, setMusicAutoplay,
  listenToMusic, clearMusicError, queueMusic, canPauseOrResume, isPaused, isPausePending, type MusicChannelView, type MusicSource,
} from '@/composables/useMusic'
import {
  canControlMusic, canSkipMusic, voteText, nextLoop, showVoteBanner, skipCount, skipPassNote, historyRow, autoplayText, type HistoryEntry,
} from '@/composables/musicControl'
import { listenersText, type CallPerson } from '@/composables/callMusic'
import { avatarFor } from '@/composables/useAvatar'
import {
  clock, library, loadLibrary, saveCatalog, likeTrack, importTrack, clearLibraryError,
} from '@/composables/useMusicLibrary'
import { useAuthedImage } from '@/composables/useAuthedImage'
import { pushToast } from '@/composables/useToasts'
import { showTip, hideTip } from '@/composables/useTooltip'
import {
  useSharedHighlight, flipDeltas, closeUpSpring, springAnimate, tweenAnimate, createSpring, pageOut, pageIn, PAGE_OUT, PAGE_IN, PALETTE,
  type SpringHandle,
} from '@/motion'

const props = defineProps<{
  channelId: string
  people: readonly CallPerson[]
  /** The host draws the cover's colour, from `wash`; the card then draws none. */
  washHosted?: boolean
  /** The phone sheet's layout (screen K). */
  phone?: boolean
}>()
const emit = defineEmits<{
  back: []
  /** The phone's Add: the host opens the search page. `from` takes the focus on the way back. */
  add: [from: HTMLElement]
  /** The search has text or results (or no longer): a host may hold its height. */
  searching: [on: boolean]
  /** The colour to draw, or none, and the block it ends 28px below. */
  wash: [value: { image: string | null; end: HTMLElement | null }]
}>()

// The channel can close under an open card. `chan` says so honestly, and every
// computed and watcher below reads it and returns a safe value when it is gone.
// `c` is the same channel for the template and the click handlers only: the
// template draws under v-if="live" and a handler fires from a drawn control.
const chan = computed(() => music.channels.find(x => x.id === props.channelId))
const live = computed(() => !!chan.value)
const c = computed(() => chan.value as MusicChannelView)
watch(live, now => { if (!now) emit('back') })

// ── Who may control ─────────────────────────────────────────────────────────
// One source for the card, the flyout, the phone sheet and the rail.
const { me, manageMusic } = useMusicRights()
const canControl = computed(() => !!chan.value && canControlMusic(chan.value, me.value, manageMusic.value))
const locked = computed(() => !canControl.value)

const listening = computed(() => music.listeningTo === props.channelId)
const joinLabel = computed(() => (listening.value ? 'Listening' : 'Join'))
const toggleListen = (): void => { clearMusicError(); refusals.sent('card'); listenToMusic(listening.value ? null : c.value.id) }

const lockText = computed(() => {
  const ch = chan.value
  if (!ch) return ''
  const ids = ch.listeners
  const who = ids.length ? ` ${listenersText(ids, props.people)} ${ids.length === 1 ? 'is' : 'are'} listening.` : ''
  return `Join to control ${ch.name}.${who}`
})

// ── Transport, shuffle, loop ────────────────────────────────────────────────
const togglePause = (): void => { clearMusicError(); refusals.sent('card'); togglePauseMusic(c.value) }
const previous = (): void => { clearMusicError(); refusals.sent('card'); previousMusic(c.value.id) }
const toggleShuffle = (): void => { clearMusicError(); refusals.sent('card'); setMusicShuffle(c.value.id, !c.value.shuffle) }
const cycleLoop = (): void => { clearMusicError(); refusals.sent('card'); setMusicLoop(c.value.id, nextLoop(c.value.loop)) }
// Shown as the server says it, like shuffle: a refusal leaves the switch where it was.
const toggleAutoplay = (): void => { clearMusicError(); refusals.sent('card'); setMusicAutoplay(c.value.id, !c.value.autoplay) }
const autoplayLine = computed(() => (chan.value ? autoplayText(chan.value) : ''))
const autoplayId = computed(() => `mc-auto-${props.channelId}`)
const loopIcon = computed(() => (chan.value?.loop === 'song' ? Repeat1 : Repeat))
const loopLabel = computed(() => ({ off: 'Loop off', song: 'Looping this song', queue: 'Looping the queue' })[chan.value?.loop ?? 'off'])

const transportEl = ref<HTMLElement | null>(null)
useSharedHighlight(transportEl, '.mc-btn:not(:disabled)')

// An icon that changes: out into a 4px blur, then in out of it.
const blurOut = (el: Element, done: () => void): void => {
  tweenAnimate(el, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(4px)' }],
    { duration: PAGE_OUT.duration, easing: PAGE_OUT.easing, fill: 'forwards' }).finished.then(done, done)
}
const blurIn = (el: Element, done: () => void): void => {
  tweenAnimate(el, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }],
    { duration: PAGE_IN.duration, easing: PAGE_IN.easing, fill: 'backwards' }).finished.then(done, done)
}

// ── Cover, title and the heart on the playing song ──────────────────────────
// A private music db song's cover is behind the sign-in (useAuthedImage); a
// library song carries a small inline one. Without a picture: today's art.
const { src: catalogCover } = useAuthedImage(() => (chan.value?.now?.kind === 'catalog' ? chan.value.now.coverPath : null))
const coverSrc = computed(() => chan.value?.now?.cover ?? catalogCover.value)
const cardRoot = ref<HTMLElement | null>(null)
const wash = useCoverTint(coverSrc, cardRoot)
const titleText = computed(() => (chan.value?.now ? (chan.value.now.title ?? 'A linked track') : 'Nothing playing'))
const artistText = computed(() => chan.value?.now?.artist ?? '')

// Four branches keyed on now.ref (musicSearchLogic.heartPlan): a private music
// db song is saved and liked, a link is imported and liked, one of my own
// uploads is liked, another member's upload has no heart.
const plan = computed(() => heartPlan(chan.value?.now ?? null, me.value))
/** The library song this plan is, by id (never by words), and whether it has a heart. */
const saved = computed(() => (plan.value ? savedTrackOf(plan.value, library.tracks, heartMemory) : null))
const fromLibrary = computed(() => !!saved.value?.liked)
const heartDeps: HeartDeps = {
  saveCatalog, likeTrack, importTrack,
  importError: () => { const m = library.error; clearLibraryError(); return m },
}
// One state per song, shared with History's hearts: an answer lands on the
// song that was pressed, never on the next one. No heart is disabled while it waits.
const hearts = createHeartTracker(
  (p, was, known) => pressHeart(p, was, known, heartDeps),
  message => pushToast(message, { tone: 'warn' }),
)
const liked = computed(() => (plan.value ? hearts.displayed(planKey(plan.value), fromLibrary.value) : false))
const heartLabel = computed(() => heartName(titleText.value, liked.value))
const toggleHeart = (): void => {
  const p = plan.value
  if (!p) return
  void hearts.press(planKey(p), p, fromLibrary.value, saved.value?.id ?? null)
}
// The same for a History row's song.
const savedRow = (p: HeartPlan) => savedTrackOf(p, library.tracks, heartMemory)
const rowLiked = (p: HeartPlan): boolean => hearts.displayed(planKey(p), !!savedRow(p)?.liked)
const toggleRowHeart = (p: HeartPlan): void => {
  const s = savedRow(p)
  void hearts.press(planKey(p), p, !!s?.liked, s?.id ?? null)
}
onMounted(() => {
  clearMusicError()
  if (!library.tracks.length && !library.loading) void loadLibrary()
})

// Under the phone's transport: Save and Add.
const actions = computed(() => phoneActions({ hasPlan: !!plan.value, canControl: canControl.value, autoplayable: !!chan.value?.autoplayable }))

// Search: only for someone who may control the channel. It wraps Up next and
// History, which it shows while the field is empty. The phone has Add instead.
const Bare = (_p: object, { slots }: { slots: Slots }) => slots.default?.()
const searchHost = computed(() => (canControl.value && !props.phone ? MusicSearch : Bare))
/** While the search has text or results the card is its header, the field and the results. */
const searching = ref(false)
const searchProps = computed(() => (canControl.value && !props.phone
  ? { mode: 'channel' as const, channelId: props.channelId, onActive: (v: boolean) => { searching.value = v } }
  : {}))
watch(canControl, can => { if (!can) searching.value = false })
watch(searching, on => emit('searching', on))
onBeforeUnmount(() => emit('searching', false))

// The wash goes as Back starts, so it does not stay over the list sliding in,
// and while the search has the pane.
const leaving = ref(false)
const goBack = (): void => { leaving.value = true; emit('back') }
const shownWash = computed(() => (searching.value || leaving.value ? null : wash.value))
const hero = ref<HTMLElement | null>(null)
watch([shownWash, hero], ([image, end]) => { if (props.washHosted) emit('wash', { image, end }) }, { immediate: true, flush: 'post' })
onBeforeUnmount(() => { if (props.washHosted) emit('wash', { image: null, end: null }) })

// ── Progress ────────────────────────────────────────────────────────────────
const elapsed = computed(() => (chan.value ? channelElapsed(chan.value, musicNow.value) : null))
const fraction = computed(() => {
  const d = chan.value?.now?.durationSec
  return d && elapsed.value !== null ? Math.min(1, elapsed.value / d) : 0
})
const addedBy = computed(() => personOf(chan.value?.now?.addedBy, props.people))

// Outside the block that gives way to a search: a refused Join still has to say so.
const cardError = computed(() => cardShowsRefusal(music.error, music.errorChannelId, props.channelId, refusals.owner.value))

// ── Skip and the vote ───────────────────────────────────────────────────────
const skip = (): void => { clearMusicError(); refusals.sent('card'); skipMusic(c.value.id, c.value.now?.id) }
const count = computed(() => (chan.value ? skipCount(chan.value) : null))
const voted = computed(() => !!chan.value?.vote?.voters.includes(me.value))
const banner = computed(() => !!chan.value && showVoteBanner(chan.value, me.value, canControl.value))
const bannerText = computed(() => (chan.value ? voteText(chan.value, props.people) : null))
/** Whose face the banner shows: the first name it says. */
const voter = computed(() => personOf(chan.value?.vote?.voters[0], props.people))
const passNote = computed(() => (chan.value ? skipPassNote(chan.value) : null))
const skippable = computed(() => !!chan.value && canSkipMusic(chan.value, me.value, canControl.value))

const BADGE_IN: Keyframe[] = [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }]
const badgeIn = (el: Element, done: () => void): void => {
  springAnimate(el, BADGE_IN, PALETTE.badge, { fill: 'backwards' }).finished.then(done, done)
}
const fadeOut = (el: Element, done: () => void): void => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: PAGE_OUT.duration, easing: PAGE_OUT.easing, fill: 'forwards' }).finished.then(done, done)
}

// The banner comes into focus (the settings page switch, no travel); the
// content below it is measured before and after and slides across by FLIP.
const bannerIn = (el: Element, done: () => void): void => { pageIn(el as HTMLElement, 0).finished.then(done, done) }
const bannerOut = (el: Element, done: () => void): void => { pageOut(el as HTMLElement).finished.then(done, done) }
const below = ref<HTMLElement | null>(null)
let topBefore = 0
watch(banner, () => { topBefore = below.value?.getBoundingClientRect().top ?? 0 }, { flush: 'pre' })
watch(banner, () => {
  const el = below.value
  if (!el) return
  const rect = (top: number) => ({ left: 0, top, width: 0, height: 0 })
  const [d] = flipDeltas([rect(topBefore)], [rect(el.getBoundingClientRect().top)])
  if (d.dy) springAnimate(el, [{ transform: `translateY(${d.dy}px)` }, { transform: 'none' }], PALETTE.slide, { fill: 'none' })
}, { flush: 'post' })

// ── Listener faces ──────────────────────────────────────────────────────────
const faces = computed(() => (chan.value?.listeners ?? []).map(id => {
  const name = props.people.find(p => p.id === id)?.name ?? 'Someone'
  return { id, name, src: avatarFor(name) }
}))
// A crowd is a few faces and "+N", so the name and the pill stay in the card.
const narrowQuery = typeof matchMedia === 'function' ? matchMedia('(max-width: 359px)') : null
const narrow = ref(!!narrowQuery?.matches)
const onNarrow = (): void => { narrow.value = !!narrowQuery?.matches }
narrowQuery?.addEventListener('change', onNarrow)
onBeforeUnmount(() => narrowQuery?.removeEventListener('change', onNarrow))
const crowd = computed(() => capFaces(faces.value, faceCap({ phone: !!props.phone, narrow: narrow.value })))
const FACE_IN: Keyframe[] = [{ transform: 'translateX(-8px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }]
const faceIn = (el: Element, done: () => void): void => {
  springAnimate(el, FACE_IN, PALETTE.slide, { fill: 'backwards' }).finished.then(done, done)
}
// A face that leaves fades where it stands; once it is gone the faces beside
// it FLIP across the gap on the close-up spring (the flat one for a second
// leave right behind the first), as the Up next rows do.
let lastLeaveAt: number | null = null
const faceOut = (el: Element, done: () => void): void => {
  const sibs = [...(el.parentElement?.querySelectorAll<HTMLElement>('.mc-face') ?? [])].filter(f => f !== el)
  const before = sibs.map(f => f.getBoundingClientRect())
  fadeOut(el, () => {
    done()
    const spring = closeUpSpring(lastLeaveAt, performance.now())
    lastLeaveAt = performance.now()
    void nextTick(() => {
      const live = sibs.filter(f => f.isConnected)
      const kept = before.filter((_, i) => sibs[i].isConnected)
      flipDeltas(kept, live.map(f => f.getBoundingClientRect())).forEach(({ dx }, i) => {
        if (dx) springAnimate(live[i], [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], spring, { fill: 'none' })
      })
    })
  })
}
const lifts = new Map<HTMLElement, SpringHandle>()
const liftOf = (el: HTMLElement): SpringHandle => {
  let s = lifts.get(el)
  if (!s) {
    s = createSpring(PALETTE.lift, v => { el.style.translate = v === 0 ? '' : `0 ${v as number}px` }, 0)
    lifts.set(el, s)
  }
  return s
}
const faceEnter = (ev: PointerEvent, name: string): void => {
  if (ev.pointerType !== 'mouse') return
  const el = ev.currentTarget as HTMLElement
  void liftOf(el).to(-3)
  showTip(el, name, 'top')
}
const faceLeave = (ev: PointerEvent): void => {
  void lifts.get(ev.currentTarget as HTMLElement)?.to(0)
  hideTip()
}
onBeforeUnmount(() => {
  lifts.forEach(s => s.stop())
  lifts.clear()
  hideTip()
})

// ── Tabs and History ────────────────────────────────────────────────────────
const tab = ref('next')
/** DM and group calls keep no history, so they get no tabs. */
const hasHistory = computed(() => voice.activeKind === 'channel')
const queued = computed(() => chan.value?.queue.length ?? 0)
const tabs = computed<TabDef[]>(() => [
  { id: 'next', label: 'Up next', count: queued.value, countNoun: 'song' },
  { id: 'history', label: 'History' },
])
watch(hasHistory, has => { if (!has) tab.value = 'next' })

const history = ref<HistoryEntry[]>([])
const historyBusy = ref(false)
const historyError = ref('')
const { getMusicHistoryApi } = useApi()
let historyRequest = 0
const loadHistory = async (): Promise<void> => {
  if (voice.activeKind !== 'channel' || !voice.activeConvId) return
  const mine = ++historyRequest
  historyBusy.value = true
  historyError.value = ''
  try {
    const res = await getMusicHistoryApi(voice.activeConvId)
    if (mine === historyRequest) history.value = res.entries
  } catch {
    if (mine === historyRequest) historyError.value = 'Could not load History. Try again later.'
  } finally {
    if (mine === historyRequest) historyBusy.value = false
  }
}
// Fetched each time the tab opens, not on every state change.
watch(() => tab.value, t => { if (t === 'history') void loadHistory() })

const historyRows = computed(() => history.value.map(e => ({
  ...historyRow(e, props.people, musicNow.value),
  who: personOf(e.addedBy, props.people),
  again: replaySource(e, me.value),
  plan: historyHeart(e, me.value),
  cover: e.cover ?? null,
  coverPath: e.coverPath ?? null,
})))

const histEl = ref<HTMLElement | null>(null)
useSharedHighlight(histEl, '.mc-hrow')

const replay = (source: MusicSource): void => { clearMusicError(); refusals.sent('card'); queueMusic(props.channelId, source, 'end') }
</script>

<template>
  <section v-if="live" ref="cardRoot" class="mc" :class="{ phone }" :aria-label="`${c.name} music`">
    <!-- The header and what is playing: the wash sits behind this block and
         ends a little below it, under the transport. -->
    <div ref="hero" class="mc-hero">
    <CoverWash v-if="!washHosted" :image="shownWash" />
    <header class="mc-head">
      <button v-press="0.94" type="button" class="mc-back" aria-label="Back to channels" @click="goBack">
        <ChevronLeft :size="18" :stroke-width="2.25" />
      </button>
      <h2 class="mc-name">{{ c.name }}</h2>
      <TransitionGroup :css="false" tag="div" class="mc-faces" role="list" @enter="faceIn" @leave="faceOut">
        <span
          v-for="f in crowd.shown" :key="f.id" class="mc-face" role="listitem" :aria-label="f.name"
          @pointerenter="faceEnter($event, f.name)" @pointerleave="faceLeave($event)"
        ><Avatar :src="f.src" :size="26" still /></span>
        <span v-if="crowd.more" key="more" class="mc-face mc-more" role="listitem" :aria-label="`and ${crowd.more} more`">
          <span aria-hidden="true">+<RollingNumber :value="crowd.more" :spring="PALETTE.digit" /></span>
        </span>
      </TransitionGroup>
      <button
        v-press="0.97" type="button" class="mc-join" :class="{ on: listening }"
        :aria-pressed="listening" @click="toggleListen"
      >
        <Headphones v-if="listening" :size="14" :stroke-width="2.25" />
        <SwapText :text="joinLabel" />
      </button>
    </header>

    <Transition :css="false" @enter="bannerIn" @leave="bannerOut">
      <div v-if="!searching" class="mc-top">
      <div class="mc-now" data-pingpong>
        <Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">
          <SongCover
            :key="c.now?.id ?? 'none'" class="mc-cover" :size="phone ? 168 : 72"
            :cover="c.now?.cover ?? null" :path="c.now?.kind === 'catalog' ? c.now.coverPath ?? null : null"
          ><Music :size="28" :stroke-width="2" /></SongCover>
        </Transition>
        <div class="mc-titles">
          <PingPongText :text="titleText" class="mc-title"><SwapText :text="titleText" /></PingPongText>
          <PingPongText v-if="artistText" :text="artistText" class="mc-artist"><SwapText :text="artistText" /></PingPongText>
          <p v-if="c.now && addedBy" class="mc-by">Added by <Avatar :src="addedBy.src" :size="14" still /><span class="mc-byn">{{ addedBy.name }}</span></p>
          <AutoplayTag v-if="c.now?.addedBy === null" class="mc-by" />
        </div>
        <HeartButton v-if="plan && !phone" :liked="liked" :label="heartLabel" @toggle="toggleHeart" />
      </div>

      <div class="mc-bar">
        <span class="mc-time">{{ elapsed !== null ? clock(elapsed) : '' }}</span>
        <span class="mc-track"><span class="mc-fill" :style="{ transform: 'scaleX(' + fraction + ')' }" /></span>
        <span class="mc-time">{{ c.now?.durationSec ? clock(c.now.durationSec) : '' }}</span>
      </div>

      <div ref="transportEl" class="mc-transport">
        <button
          v-press="0.94" type="button" class="mc-btn" :disabled="locked" :aria-pressed="c.shuffle"
          aria-label="Shuffle" @click="toggleShuffle"
        >
          <Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">
            <Shuffle :key="c.shuffle ? 'on' : 'off'" :class="{ on: c.shuffle }" :size="18" :stroke-width="2.25" />
          </Transition>
        </button>
        <button
          v-press="0.94" type="button" class="mc-btn" :disabled="locked || !c.previous"
          aria-label="Previous song" @click="previous"
        ><SkipBack :size="18" :stroke-width="2.25" /></button>
        <button
          v-press="0.94" type="button" class="mc-play" :disabled="locked || !canPauseOrResume(c) || isPausePending(c)"
          :aria-label="isPaused(c) ? 'Resume for everyone' : 'Pause for everyone'" @click="togglePause"
        >
          <Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">
            <Play v-if="isPaused(c)" key="play" :size="20" :stroke-width="2.25" />
            <Pause v-else key="pause" :size="20" :stroke-width="2.25" />
          </Transition>
        </button>
        <button
          v-press="0.94" type="button" class="mc-btn mc-skip" :disabled="!skippable"
          :aria-pressed="voted" aria-label="Skip" @click="skip"
        >
          <SkipForward :size="18" :stroke-width="2.25" />
          <Transition :css="false" @enter="badgeIn" @leave="fadeOut">
            <span v-if="count" class="mc-badge" aria-hidden="true">
              <RollingNumber :value="count.votes" :spring="PALETTE.digit" />/<RollingNumber :value="count.needed" :spring="PALETTE.digit" />
            </span>
          </Transition>
        </button>
        <button
          v-press="0.94" type="button" class="mc-btn" :disabled="locked" :aria-pressed="c.loop !== 'off'"
          :aria-label="loopLabel" @click="cycleLoop"
        >
          <Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">
            <component :is="loopIcon" :key="c.loop" :class="{ on: c.loop !== 'off' }" :size="18" :stroke-width="2.25" />
          </Transition>
        </button>
      </div>

      <p v-if="locked && !phone" class="mc-lock">
        <Headphones :size="14" :stroke-width="2.25" />
        <span>{{ lockText }}</span>
      </p>
      </div>
    </Transition>

    <p v-if="cardError" class="mc-err" role="alert">{{ music.error }}</p>
    </div>

    <!-- The phone's buttons and its lock note sit below the block the wash
         ends under. -->
    <div v-if="phone && (actions.save || actions.autoplay || actions.add)" class="mc-actions">
      <!-- A control's name starts with the word on it. -->
      <HeartButton v-if="actions.save" class="mc-save" :liked="liked" :label="liked ? `Saved. ${heartLabel}` : heartLabel" @toggle="toggleHeart">
        <SwapText :text="liked ? 'Saved' : 'Save'" />
      </HeartButton>
      <button
        v-if="actions.autoplay" v-press="0.97" type="button" class="mc-autob" :disabled="locked"
        :aria-pressed="!!c.autoplay" @click="toggleAutoplay"
      ><InfinityMark :size="18" :stroke-width="2.25" />Autoplay</button>
      <button
        v-if="actions.add" v-press="0.97" type="button" class="mc-add" :aria-label="`Add a song to ${c.name}`"
        @click="emit('add', $event.currentTarget as HTMLElement)"
      ><Plus :size="16" :stroke-width="2.25" />Add</button>
    </div>
    <p v-if="phone && locked" class="mc-lock">
      <Headphones :size="14" :stroke-width="2.25" />
      <span>{{ lockText }}</span>
    </p>

    <div class="mc-main">
      <Transition :css="false" @enter="bannerIn" @leave="bannerOut">
        <div v-if="banner && !searching" class="mc-vote" role="status">
          <Avatar v-if="voter" :src="voter.src" :size="20" still />
          <span class="mc-vote-text">{{ bannerText }}</span>
          <button v-press="0.97" type="button" class="mc-skiptoo" @click="skip">Skip too</button>
        </div>
      </Transition>

      <Transition :css="false" @enter="bannerIn" @leave="bannerOut">
        <div v-if="c.autoplayable && !phone && !searching" class="mc-auto" data-pingpong>
          <InfinityMark class="mc-auto-mark" :class="{ on: c.autoplay }" :size="18" :stroke-width="2.25" aria-hidden="true" />
          <div class="mc-auto-lines">
            <span class="mc-auto-t" aria-hidden="true">Autoplay</span>
            <PingPongText :id="autoplayId" class="mc-auto-s" :text="autoplayLine"><SwapText :text="autoplayLine" /></PingPongText>
          </div>
          <ToggleSwitch
            :model-value="!!c.autoplay" label="Autoplay" :aria-describedby="autoplayId" :disabled="locked"
            @update:model-value="toggleAutoplay"
          />
        </div>
      </Transition>

      <div ref="below" class="mc-below">
        <component :is="searchHost" v-bind="searchProps">
          <AnimatedTabs v-if="hasHistory" v-model="tab" :tabs="tabs" label="Channel lists" list-class="mc-tabs">
            <template #panel="{ id }">
              <template v-if="id === 'next'">
                <p v-if="passNote" class="mc-note">{{ passNote }}</p>
                <MusicQueueList :channel="c" :people="people" :can-control="canControl" :me="me" hide-title />
              </template>
              <div v-else class="mc-hist">
                <p v-if="historyError" class="mc-msg" role="alert">{{ historyError }}</p>
                <p v-else-if="!historyRows.length && !historyBusy" class="mc-msg">Nothing has played here yet.</p>
                <ul v-else ref="histEl" class="mc-hist-list">
                  <li v-for="(r, i) in historyRows" :key="i" class="mc-hrow" data-pingpong>
                    <SongCover :cover="r.cover" :path="r.coverPath" :size="32" />
                    <span class="mc-hlines">
                      <PingPongText class="mc-ht" :text="r.title" />
                      <span class="mc-ha">
                        <PingPongText v-if="r.artist" class="mc-hart" :text="r.artist" />
                        <template v-if="r.who">
                          <span v-if="r.artist" aria-hidden="true">·</span>
                          <Avatar :src="r.who.src" :size="14" still />
                          <span class="mc-hwho">{{ r.who.name }}</span>
                        </template>
                        <template v-else-if="r.autoplay">
                          <span v-if="r.artist" aria-hidden="true">·</span>
                          <AutoplayTag class="mc-hwho" />
                        </template>
                      </span>
                    </span>
                    <!-- The heart takes the time's place in the same cell (mouse and keyboard only). -->
                    <span class="mc-hend" :class="{ hearted: r.plan && !phone }">
                      <span class="mc-hwhen">{{ r.when }}</span>
                      <HeartButton
                        v-if="r.plan && !phone" class="mc-hheart" :liked="rowLiked(r.plan)"
                        :label="heartName(r.title, rowLiked(r.plan))" @toggle="toggleRowHeart(r.plan)"
                      />
                    </span>
                    <template v-if="canControl">
                      <button
                        v-if="r.again" v-press="0.94" type="button" class="mc-again"
                        :aria-label="`Play ${r.title} again`" @click="replay(r.again)"
                      ><Undo2 :size="16" :stroke-width="2.25" /></button>
                      <span v-else class="mc-again" aria-hidden="true" />
                    </template>
                  </li>
                </ul>
              </div>
            </template>
          </AnimatedTabs>
          <template v-else>
            <p v-if="passNote" class="mc-note">{{ passNote }}</p>
            <MusicQueueList :channel="c" :people="people" :can-control="canControl" :me="me" hide-title />
          </template>
        </component>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mc { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 12px; color: var(--text-1); }
.mc-hero { position: relative; display: flex; flex-direction: column; gap: 14px; min-width: 0; }

.mc-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mc-back {
  flex: none; display: grid; place-items: center; width: 32px; height: 32px; border: 0; padding: 0;
  border-radius: var(--edge-pill); background: none; color: var(--text-2); cursor: pointer;
}
.mc-name { flex: 1; min-width: 0; margin: 0; font-size: 15px; font-weight: 700; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-faces { flex: none; display: flex; align-items: center; }
.mc-face { display: block; width: 26px; height: 26px; margin-left: -8px; border-radius: 50%; box-shadow: 0 0 0 2px var(--bg-panel); }
.mc-face:first-child { margin-left: 0; }
.mc-more {
  position: relative; display: grid; place-items: center; width: auto; min-width: 26px; padding: 0 3px; box-sizing: border-box;
  border-radius: var(--edge-pill); background: var(--bg-raised); color: var(--text-2);
  font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums;
}
.mc-more > span { display: inline-flex; align-items: center; }
.mc-join {
  flex: none; display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border: 0;
  border-radius: var(--edge-pill); background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.mc-join.on { background: rgba(var(--accent-rgb), .16); color: var(--accent-text); }

.mc-top { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.mc-now { display: flex; align-items: center; gap: 14px; min-width: 0; }
.mc-titles { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mc-titles p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-title, .mc-artist { display: block; min-width: 0; }
.mc-title { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.mc-artist { font-size: 13px; color: var(--text-2); }
.mc-by { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text-3); }
.mc-byn { min-width: 0; overflow: hidden; text-overflow: ellipsis; }

.mc-bar { display: flex; align-items: center; gap: 10px; }
.mc-time { flex: none; min-width: 34px; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--text-3); }
.mc-time:last-child { text-align: right; }
.mc-track { position: relative; flex: 1; height: 4px; overflow: hidden; border-radius: var(--edge-pill); background: var(--hover); }
/* The fill is a full-width bar scaled from its left edge: no width to animate. */
.mc-fill { position: absolute; inset: 0; border-radius: inherit; background: var(--text-strong); transform-origin: left center; transform: scaleX(0); }

/* One shared surface glides under the hovered button (useSharedHighlight). */
.mc-transport {
  position: relative; display: flex; align-items: center; justify-content: center; gap: 10px;
  --hl-bg: var(--hover); --hl-radius: var(--edge-pill);
}
.mc-btn, .mc-play {
  position: relative; z-index: 1; display: grid; place-items: center; border: 0; padding: 0; cursor: pointer;
  border-radius: var(--edge-pill);
}
.mc-btn { width: 40px; height: 40px; background: none; color: var(--text-2); }
.mc-btn[aria-pressed="true"] { color: var(--text-strong); }
.mc-btn :deep(svg.on) { color: var(--accent-text); }
.mc-play { width: 52px; height: 52px; background: var(--text-strong); color: var(--bg-panel); }
.mc-btn:disabled, .mc-play:disabled { opacity: .45; cursor: default; }
.mc-btn:focus-visible, .mc-play:focus-visible, .mc-back:focus-visible, .mc-join:focus-visible, .mc-skiptoo:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.mc-badge {
  position: absolute; top: -2px; right: -4px; display: inline-flex; align-items: center; padding: 1px 6px;
  border-radius: var(--edge-pill); background: var(--accent); color: var(--text-on-accent);
  font-size: 11px; font-weight: 700; line-height: 1.3; font-variant-numeric: tabular-nums;
}

.mc-err { margin: 0; font-size: 11.5px; line-height: 1.45; color: var(--danger-text); padding: 2px; }
.mc-lock { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; font-size: 13px; color: var(--text-2); }

.mc-main { position: relative; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.mc-vote {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 8px 8px 12px; border-radius: var(--edge-md); background: rgba(var(--accent-rgb), .12);
  font-size: 13px; color: var(--text-1);
}
.mc-vote-text { flex: 1; min-width: 0; }
.mc-skiptoo {
  flex: none; padding: 6px 12px; border: 0; border-radius: var(--edge-pill);
  background: var(--hover); color: var(--text-strong); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
}
.mc-auto { display: flex; align-items: center; gap: 12px; padding: 0 6px; min-width: 0; }
.mc-auto-mark { flex: none; color: var(--text-3); }
.mc-auto-mark.on { color: var(--accent-text); }
.mc-auto-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.mc-auto-t { font-size: 14px; font-weight: 600; color: var(--text-strong); }
.mc-auto-s { display: block; min-width: 0; font-size: 12px; color: var(--text-2); }
.mc-below { min-width: 0; }
.mc-below :deep(.mc-tabs) { padding: 0 0 8px; }
.mc-below :deep(.at-tab) { min-height: 32px; padding: 0 12px; font-size: 13px; }
.mc-note { margin: 0 4px 6px; font-size: 12px; color: var(--text-2); }

.mc-msg { margin: 8px 4px; font-size: 13px; color: var(--text-2); }
/* One shared surface glides under the hovered row (useSharedHighlight). */
.mc-hist-list { position: relative; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; --hl-bg: var(--hover); --hl-radius: var(--edge-md); }
.mc-hrow { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 8px; }
.mc-hlines { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mc-ht, .mc-hwho { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-ht { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.mc-ha { display: flex; align-items: center; gap: 4px; min-width: 0; font-size: 12px; color: var(--text-2); }
/* The long artist is what gives way (and slides): the name beside it stays whole. */
.mc-hart { min-width: 0; }
.mc-hwho { flex: none; max-width: 45%; }
/* The time, and for a mouse the heart over it: one cell as wide as the wider of the two, so nothing shifts. */
.mc-hend { flex: none; display: grid; justify-items: end; align-items: center; }
.mc-hend > * { grid-area: 1 / 1; }
.mc-hwhen { font-size: 12px; color: var(--text-3); }
/* Not on touch: there the row is the time alone. */
.mc-hend .mc-hheart { display: none; }
@media (hover: hover) and (pointer: fine) {
  .mc-hend .mc-hheart { display: grid; position: relative; opacity: 0; }
  .mc-hrow:hover .mc-hheart, .mc-hrow:focus-within .mc-hheart { opacity: 1; }
  .mc-hrow:hover .hearted .mc-hwhen, .mc-hrow:focus-within .hearted .mc-hwhen { opacity: 0; }
}
/* The arrow is always there, at the row's right end. A row with nothing to
   replay keeps its place empty, so the times line up. */
.mc-again {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; padding: 0;
  border-radius: var(--edge-md); background: none; color: var(--text-2); cursor: pointer;
}
span.mc-again { cursor: default; }
button.mc-again:hover { color: var(--text-strong); }
.mc-again:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
@media (max-width: 768px), (hover: none) {
  .mc-again { width: 40px; height: 40px; }
}

/* The phone sheet (screen K). All under .mc.phone: the panel has none of it. */
.mc.phone { padding: 0 4px 12px; }
.mc.phone .mc-now { flex-direction: column; gap: 4px; padding: 6px 0 0; }
.mc.phone .mc-cover { margin-bottom: 6px; border-radius: var(--edge-lg); box-shadow: var(--shadow-sm); }
.mc.phone .mc-cover :deep(svg) { width: 56px; height: 56px; }
/* A phone on its side: a smaller cover, so play and pause show without scrolling. */
@media (max-height: 500px) {
  .mc.phone .mc-cover { --sc-size: 96px; }
}
.mc.phone .mc-titles { flex: none; align-self: stretch; gap: 4px; }
/* PingPongText writes its side inline; a title too long to fit still starts at its start. */
.mc.phone .mc-title, .mc.phone .mc-artist { text-align: center !important; }
.mc.phone .mc-title { font-size: 19px; }
.mc.phone .mc-by { justify-content: center; }
/* 18px apart where there is room; on a narrow phone the gap gives way first. */
.mc.phone .mc-transport { justify-content: space-between; gap: 0; width: 100%; max-width: 320px; margin: 0 auto; }
.mc.phone .mc-btn { width: 48px; height: 48px; }
.mc.phone .mc-play { width: 56px; height: 56px; }

.mc.phone .mc-actions { display: flex; gap: 8px; }
.mc.phone .mc-save, .mc.phone .mc-autob, .mc.phone .mc-add {
  flex: 1 1 0; min-width: 0; width: auto; height: 44px; display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 0 8px; border: 0; border-radius: var(--edge-md); background: var(--sheet-fill, var(--hover));
  color: var(--text-1); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
}
.mc.phone .mc-save.liked { color: var(--accent-text); }
.mc.phone .mc-autob[aria-pressed="true"] { background: rgba(var(--accent-rgb), .16); color: var(--accent-text); }
.mc.phone .mc-autob:disabled { opacity: .45; cursor: default; }
/* Three words side by side: on the narrowest phones the space around them gives way. */
@media (max-width: 359px) {
  .mc.phone .mc-actions { gap: 6px; }
  .mc.phone .mc-save, .mc.phone .mc-autob, .mc.phone .mc-add { gap: 5px; padding: 0 4px; font-size: 13px; }
}
.mc.phone .mc-add:focus-visible, .mc.phone .mc-autob:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* Every target 44px, the lists' own included. */
.mc.phone .mc-back { width: 44px; height: 44px; }
.mc.phone .mc-join, .mc.phone .mc-skiptoo { min-width: 44px; min-height: 44px; justify-content: center; }
.mc.phone .mc-again { width: 44px; height: 44px; }
.mc.phone :deep(.at-tab) { min-width: 44px; min-height: 44px; }
.mc.phone :deep(.mq-more) { width: 44px; height: 44px; }
.mc.phone :deep(.mq-clear) { min-width: 44px; min-height: 44px; }
.mc.phone :deep(.mq-head) { align-items: center; }
</style>
