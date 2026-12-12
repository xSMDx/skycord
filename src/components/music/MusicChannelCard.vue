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
 * Motion (applying-motion-taste):
 *   - a title or mode icon that changes crosses through a blur, out 150ms and
 *     in 300ms (the settings page timings, without the delay);
 *   - transport buttons press on the press recipe (v-press) and share one
 *     hover surface;
 *   - the skip count arrives on the badge spring and its digits roll;
 *   - the vote banner comes into focus and the content below it moves by FLIP
 *     transforms: nothing animates a height;
 *   - a face that joins slides in, hover lifts it, one tooltip names it, and
 *     the first render sits still.
 */
import { computed, ref, watch, nextTick, onBeforeUnmount } from 'vue'
import { ChevronLeft, Shuffle, SkipBack, SkipForward, Pause, Play, Repeat, Repeat1, Headphones, Music } from 'lucide-vue-next'
import AnimatedTabs, { type TabDef } from '@/components/ui/AnimatedTabs.vue'
import RollingNumber from '@/components/ui/RollingNumber.vue'
import SwapText from '@/components/ui/SwapText.vue'
import Avatar from '@/components/ui/Avatar.vue'
import MusicQueueList from './MusicQueueList.vue'
import { voice } from '@/composables/useVoice'
import { useAuth } from '@/composables/useAuth'
import { useServers } from '@/composables/useServers'
import { useApi } from '@/composables/useApi'
import {
  music, musicNow, channelElapsed, skipMusic, togglePauseMusic, previousMusic, setMusicShuffle, setMusicLoop,
  listenToMusic, canPauseOrResume, isPaused, isPausePending, type MusicChannelView,
} from '@/composables/useMusic'
import {
  canControlMusic, canSkipMusic, voteText, nextLoop, showVoteBanner, skipCount, skipPassNote, historyRow, type HistoryEntry,
} from '@/composables/musicControl'
import { listenersText, type CallPerson } from '@/composables/callMusic'
import { avatarFor } from '@/composables/useAvatar'
import { clock } from '@/composables/useMusicLibrary'
import { showTip, hideTip } from '@/composables/useTooltip'
import {
  useSharedHighlight, flipDeltas, closeUpSpring, springAnimate, tweenAnimate, createSpring, pageOut, pageIn, PAGE_OUT, PAGE_IN, PALETTE,
  type SpringHandle,
} from '@/motion'

const props = defineProps<{ channelId: string; people: readonly CallPerson[] }>()
const emit = defineEmits<{ back: [] }>()

// The channel can close under an open card. `chan` says so honestly, and every
// computed and watcher below reads it and returns a safe value when it is gone.
// `c` is the same channel for the template and the click handlers only: the
// template draws under v-if="live" and a handler fires from a drawn control.
const chan = computed(() => music.channels.find(x => x.id === props.channelId))
const live = computed(() => !!chan.value)
const c = computed(() => chan.value as MusicChannelView)
watch(live, now => { if (!now) emit('back') })

const { user } = useAuth()
const me = computed(() => user.value?.id ?? '')

// ── Who may control ─────────────────────────────────────────────────────────
const { channelsByServer, canInServer } = useServers()
/** The server that owns the call's voice channel; null for a DM or group call. */
const serverId = computed(() => {
  if (voice.activeKind !== 'channel' || !voice.activeConvId) return null
  for (const [sid, list] of Object.entries(channelsByServer.value)) {
    if (list.some(ch => ch.id === voice.activeConvId)) return sid
  }
  return null
})
const manageMusic = computed(() => canInServer(serverId.value, 'ManageMusic'))
const canControl = computed(() => !!chan.value && canControlMusic(chan.value, me.value, manageMusic.value))
const locked = computed(() => !canControl.value)

const listening = computed(() => music.listeningTo === props.channelId)
const joinLabel = computed(() => (listening.value ? 'Listening' : 'Join'))
const toggleListen = (): void => listenToMusic(listening.value ? null : c.value.id)

const lockText = computed(() => {
  const ch = chan.value
  if (!ch) return ''
  const ids = ch.listeners
  const who = ids.length ? ` ${listenersText(ids, props.people)} ${ids.length === 1 ? 'is' : 'are'} listening.` : ''
  return `Join to control ${ch.name}.${who}`
})

// ── Transport, shuffle, loop ────────────────────────────────────────────────
const togglePause = (): void => togglePauseMusic(c.value)
const previous = (): void => previousMusic(c.value.id)
const toggleShuffle = (): void => setMusicShuffle(c.value.id, !c.value.shuffle)
const cycleLoop = (): void => setMusicLoop(c.value.id, nextLoop(c.value.loop))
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

// ── Progress ────────────────────────────────────────────────────────────────
const elapsed = computed(() => (chan.value ? channelElapsed(chan.value, musicNow.value) : null))
const fraction = computed(() => {
  const d = chan.value?.now?.durationSec
  return d && elapsed.value !== null ? Math.min(1, elapsed.value / d) : 0
})
const addedByName = computed(() => {
  const id = chan.value?.now?.addedBy
  return props.people.find(p => p.id === id)?.name ?? null
})

// ── Skip and the vote ───────────────────────────────────────────────────────
const skip = (): void => skipMusic(c.value.id, c.value.now?.id)
const count = computed(() => (chan.value ? skipCount(chan.value) : null))
const voted = computed(() => !!chan.value?.vote?.voters.includes(me.value))
const banner = computed(() => !!chan.value && showVoteBanner(chan.value, me.value, canControl.value))
const bannerText = computed(() => (chan.value ? voteText(chan.value, props.people) : null))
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
const tabs: TabDef[] = [{ id: 'next', label: 'Up next' }, { id: 'history', label: 'History' }]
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

const historyRows = computed(() => history.value.map(e => historyRow(e, props.people, musicNow.value)))
</script>

<template>
  <section v-if="live" class="mc" :aria-label="`${c.name} music`">
    <header class="mc-head">
      <button v-press="0.94" type="button" class="mc-back" aria-label="Back to channels" @click="emit('back')">
        <ChevronLeft :size="18" :stroke-width="2.25" />
      </button>
      <h2 class="mc-name">{{ c.name }}</h2>
      <TransitionGroup :css="false" tag="div" class="mc-faces" role="list" @enter="faceIn" @leave="faceOut">
        <span
          v-for="f in faces" :key="f.id" class="mc-face" role="listitem" :aria-label="f.name"
          @pointerenter="faceEnter($event, f.name)" @pointerleave="faceLeave($event)"
        ><Avatar :src="f.src" :size="26" still /></span>
      </TransitionGroup>
      <button
        v-press="0.97" type="button" class="mc-join" :class="{ on: listening }"
        :aria-pressed="listening" @click="toggleListen"
      >
        <Headphones v-if="listening" :size="14" :stroke-width="2.25" />
        <SwapText :text="joinLabel" />
      </button>
    </header>

    <div class="mc-now">
      <span class="mc-cover" aria-hidden="true">
        <img v-if="c.now?.cover" :src="c.now.cover" alt="" />
        <Music v-else :size="28" :stroke-width="2" />
      </span>
      <Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">
        <div :key="c.now?.id ?? 'none'" class="mc-titles">
          <p class="mc-title">{{ c.now ? (c.now.title ?? 'A linked track') : 'Nothing playing' }}</p>
          <p v-if="c.now?.artist" class="mc-artist">{{ c.now.artist }}</p>
          <p v-if="c.now && addedByName" class="mc-by">Added by {{ addedByName }}</p>
        </div>
      </Transition>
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

    <p v-if="locked" class="mc-lock">
      <Headphones :size="14" :stroke-width="2.25" />
      <span>{{ lockText }}</span>
    </p>

    <div class="mc-main">
      <Transition :css="false" @enter="bannerIn" @leave="bannerOut">
        <div v-if="banner" class="mc-vote" role="status">
          <span class="mc-vote-text">{{ bannerText }}</span>
          <button v-press="0.97" type="button" class="mc-skiptoo" @click="skip">Skip too</button>
        </div>
      </Transition>

      <div ref="below" class="mc-below">
        <AnimatedTabs v-if="hasHistory" v-model="tab" :tabs="tabs" label="Channel lists" list-class="mc-tabs">
          <template #panel="{ id }">
            <template v-if="id === 'next'">
              <p v-if="passNote" class="mc-note">{{ passNote }}</p>
              <MusicQueueList :channel="c" :people="people" :can-control="canControl" :me="me" hide-title />
            </template>
            <div v-else class="mc-hist">
              <p v-if="historyError" class="mc-msg" role="alert">{{ historyError }}</p>
              <p v-else-if="!historyRows.length && !historyBusy" class="mc-msg">Nothing has played here yet.</p>
              <ul v-else class="mc-hist-list">
                <li v-for="(r, i) in historyRows" :key="i" class="mc-hrow">
                  <span class="mc-hlines">
                    <span class="mc-ht">{{ r.title }}</span>
                    <span class="mc-ha">{{ [r.artist, r.by].filter(Boolean).join(' · ') }}</span>
                  </span>
                  <span class="mc-hwhen">{{ r.when }}</span>
                </li>
              </ul>
            </div>
          </template>
        </AnimatedTabs>
        <template v-else>
          <p v-if="passNote" class="mc-note">{{ passNote }}</p>
          <MusicQueueList :channel="c" :people="people" :can-control="canControl" :me="me" hide-title />
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mc { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 12px; color: var(--text-1); }

.mc-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mc-back {
  flex: none; display: grid; place-items: center; width: 32px; height: 32px; border: 0; padding: 0;
  border-radius: var(--edge-pill); background: none; color: var(--text-2); cursor: pointer;
}
.mc-name { flex: 1; min-width: 0; margin: 0; font-size: 15px; font-weight: 700; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-faces { flex: none; display: flex; align-items: center; }
.mc-face { display: block; width: 26px; height: 26px; margin-left: -8px; border-radius: 50%; box-shadow: 0 0 0 2px var(--bg-panel); }
.mc-face:first-child { margin-left: 0; }
.mc-join {
  flex: none; display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border: 0;
  border-radius: var(--edge-pill); background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.mc-join.on { background: rgba(var(--accent-rgb), .16); color: var(--accent-text); }

.mc-now { display: flex; align-items: center; gap: 14px; min-width: 0; }
.mc-cover {
  flex: none; display: grid; place-items: center; width: 72px; height: 72px; overflow: hidden;
  border-radius: var(--edge-md); background: var(--bg-raised); color: var(--text-3);
}
.mc-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mc-titles { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mc-titles p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-title { font-size: 17px; font-weight: 700; color: var(--text-strong); }
.mc-artist { font-size: 13px; color: var(--text-2); }
.mc-by { font-size: 12px; color: var(--text-3); }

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

.mc-lock { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; font-size: 13px; color: var(--text-2); }

.mc-main { position: relative; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.mc-vote {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 8px 8px 12px; border-radius: var(--edge-md); background: rgba(var(--accent-rgb), .12);
  font-size: 13px; color: var(--text-1);
}
.mc-vote-text { min-width: 0; }
.mc-skiptoo {
  flex: none; padding: 6px 12px; border: 0; border-radius: var(--edge-pill);
  background: var(--hover); color: var(--text-strong); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
}
.mc-below { min-width: 0; }
.mc-below :deep(.mc-tabs) { padding: 0 0 8px; }
.mc-below :deep(.at-tab) { min-height: 32px; padding: 0 12px; font-size: 13px; }
.mc-note { margin: 0 4px 6px; font-size: 12px; color: var(--text-2); }

.mc-msg { margin: 8px 4px; font-size: 13px; color: var(--text-2); }
.mc-hist-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.mc-hrow { display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 8px; }
.mc-hlines { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mc-ht, .mc-ha { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mc-ht { font-size: 13px; font-weight: 600; color: var(--text-strong); }
.mc-ha { font-size: 12px; color: var(--text-2); }
.mc-hwhen { flex: none; font-size: 12px; color: var(--text-3); }
</style>
