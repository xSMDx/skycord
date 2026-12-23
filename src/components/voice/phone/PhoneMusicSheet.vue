<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
/**
 * The call's music channels, as a phone sheet.
 *
 * The same panel as the desktop MusicFlyout, with the same contents and the
 * same actions — the channels with who is listening, tune in and out, pause
 * and resume, skip, add a track, start a channel, close one — laid out for a
 * thumb: each channel
 * a full-width card, every target at least 44px, and the verbs written out
 * rather than left as four-pixel glyphs, because a phone has no hover to
 * reveal them. The logic is callMusic's, shared with the flyout; only the
 * layout is here.
 *
 * It sits in the app's BottomSheet, so it drags to dismiss like every other
 * sheet. It ends with the way into the library, which is not ours to open: the
 * host decides what "Your library" shows and whether this stays up behind it.
 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { Pause, Play, Plus, SkipForward, X, Library, ChevronRight, ChevronLeft, Music2 } from 'lucide-vue-next'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import MusicChannelCard from '@/components/music/MusicChannelCard.vue'
import CoverWash from '@/components/music/CoverWash.vue'
import MusicSearch from '@/components/music/MusicSearch.vue'
import PingPongText from '@/components/ui/PingPongText.vue'
import SongCover from '@/components/music/SongCover.vue'
import { voice } from '@/composables/useVoice'
import { music, isPaused, canPauseOrResume, isPausePending, type MusicChannelView } from '@/composables/useMusic'
import { escapeStep, createPaneScroll, lostNote } from '@/components/music/searchPageLogic'
import { sheetHead, paneShift, searchOver, type SheetHead } from '@/components/music/phoneCard'
import { useCallMusic } from '@/composables/callMusic'
import { useMusicRights } from '@/composables/useMusicRights'
import { useChannelPush } from '@/composables/useChannelPush'
import { hideTip } from '@/composables/useTooltip'
import { canControlMusic, canSkipMusic, canCloseMusic } from '@/composables/musicControl'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; openLibrary: [] }>()

const {
  adding, name, url,
  listeners, canAdd,
  refusedAt, closing,
  openNew, cancelNew, submitNew, toggleListen,
  skipTrack, togglePause, closeChannel, disarm,
} = useCallMusic(() => voice.participants)

// Who may do what, and the card pushed in over the list: both shared with the
// desktop flyout, so the two cannot disagree.
const { me, manageMusic } = useMusicRights()
const { openId, inertList, listEl, cardEl, open: openCardPush, back, reset } = useChannelPush()

/** The open card's colour, drawn behind the whole sheet. */
const wash = shallowRef<{ image: string | null; end: HTMLElement | null }>({ image: null, end: null })

/*
 * Search over the whole sheet, for one channel. It is pushed in the way the
 * card is, so it is a second instance of the same push. From the list it parks
 * the list; from a card's Add it parks the card, which stays open under it.
 */
const searchPush = useChannelPush()
const { openId: searchId, open: openSearchPush } = searchPush
const searchEl = ref<{ hasText?: () => boolean; clear?: () => void } | null>(null)

/* The list's scroll and height around a pane: see createPaneScroll. */
const stageMin = ref(0)
const bodyEl = (): HTMLElement | null => listEl.value?.closest<HTMLElement>('.bs-body') ?? null
const paneScroll = createPaneScroll({
  body: bodyEl,
  listHeight: () => listEl.value?.offsetHeight ?? 0,
  hold: px => { stageMin.value = px },
  slid: () => Promise.allSettled((listEl.value?.getAnimations() ?? []).map(a => a.finished)),
  tick: () => nextTick(),
})
const remember = () => paneScroll.open(openId.value !== null || searchId.value !== null)
/** Back is starting: the list's height and scroll return before it slides in. */
const restore = (): void => paneScroll.back()
watch([openId, searchId], ([card, search]) => {
  if (card === null && search === null) paneScroll.closed()
}, { flush: 'post' })
/* The card's scroll and height around a search opened on it, as the list's around any pane. */
const cardStageMin = ref(0)
const cardScroll = createPaneScroll({
  body: bodyEl,
  listHeight: () => cardEl.value?.offsetHeight ?? 0,
  hold: px => { cardStageMin.value = px },
  slid: () => Promise.allSettled((cardEl.value?.getAnimations() ?? []).map(a => a.finished)),
  tick: () => nextTick(),
})
watch(searchId, id => {
  if (id !== null || openId.value === null) return
  // Where the card's channel is gone the card goes too, and the list's own scroll is the one to have.
  if (music.channels.some(c => c.id === openId.value)) cardScroll.closed()
  else cardScroll.drop()
}, { flush: 'post' })
/** Set as a Back starts: the sheet's head is already the next one. */
const cardLeaving = ref(false)
const searchLeaving = ref(false)
watch(openId, id => { if (id === null) cardLeaving.value = false })
watch(searchId, id => { if (id === null) searchLeaving.value = false })
const openCard = async (id: string, from: HTMLElement): Promise<void> => {
  hideTip() // a tap raises the cut-off row's tooltip, which would cover the card's head
  cardLeaving.value = false
  const release = remember()
  await openCardPush(id, from)
  void release()
}
const backCard = (): void => {
  cardLeaving.value = true
  restore()
  back()
}

/** Said politely, once, when the pane closes because you may no longer add. */
const said = ref('')
/** Search for a channel: only one you may add to, with the last answer's refusal cleared. */
const startSearch = (c: MusicChannelView, from: HTMLElement): void => {
  if (!canControlMusic(c, me.value, manageMusic.value)) return
  music.error = ''
  said.value = ''
  searchLeaving.value = false
  // Reopened while still on its way out: the last Back's offset goes.
  if (searchPush.cardEl.value) searchPush.cardEl.value.style.marginTop = ''
  const overCard = searchOver(openId.value, c.id) === 'card'
  searchPush.listEl.value = overCard ? cardEl.value : listEl.value
  const release = overCard ? cardScroll.open(searchId.value !== null) : remember()
  void openSearchPush(c.id, from).then(release)
}
/** The card's Add: the same search, over the card. */
const addFromCard = (from: HTMLElement): void => {
  const c = music.channels.find(x => x.id === openId.value)
  if (c) startSearch(c, from)
}
// The search push's own "list" is chosen as it opens (startSearch): this runs on every redraw.
const setListEl = (el: unknown): void => { listEl.value = el as HTMLElement | null }
/** The channel being searched for; null once you may no longer add to it or it has closed. */
const setSearchPane = (el: unknown): void => { searchPush.cardEl.value = el as HTMLElement | null }
const searchChannel = computed(() => {
  const c = music.channels.find(x => x.id === searchId.value)
  return c && canControlMusic(c, me.value, manageMusic.value) ? c : null
})
watch(searchChannel, (c, before) => {
  if (c || searchId.value === null) return
  const id = searchId.value
  searchPush.reset()
  said.value = lostNote(before?.name ?? 'that channel', !music.channels.some(x => x.id === id))
  void nextTick(() => {
    // Opened on the card, which is still up: back to it.
    if (openId.value === id && music.channels.some(x => x.id === id)) {
      cardEl.value?.querySelector<HTMLElement>('.mc-back')?.focus({ preventScroll: true })
      return
    }
    const row = listEl.value?.querySelector<HTMLElement>(`[data-ch="${id}"]`)
      ?? listEl.value?.querySelector<HTMLElement>('button:not(:disabled)')
    row?.focus({ preventScroll: true })
  })
})
const closeSearch = (): void => {
  searchLeaving.value = true
  if (openId.value !== null) cardScroll.back()
  else restore()
  searchPush.back()
  // Read now: the restore above writes on the next tick.
  const pane = searchPush.cardEl.value, body = bodyEl(), from = body?.scrollTop ?? 0
  // The scroll comes back under the page that is leaving: draw it that much lower, so it does not jump.
  void nextTick(() => { if (pane && body) pane.style.marginTop = `${body.scrollTop - from}px` })
}

/** The head over the panes, and how far each is drawn from its place so none jumps as it changes. */
const head = computed(() => sheetHead({
  card: openId.value !== null, search: !!searchChannel.value,
  cardLeaving: cardLeaving.value, searchLeaving: searchLeaving.value,
}))
const shift = (own: SheetHead): { top: string } | undefined => {
  const px = paneShift(own, head.value)
  return px ? { top: px + 'px' } : undefined
}
const stageHeight = computed(() => Math.max(stageMin.value, cardStageMin.value))

/** Escape, and Android's Back, one level at a time: text in the field, then the search, then the open channel, then the sheet. */
const onEscape = (): boolean => {
  const step = escapeStep({ paneOpen: searchId.value !== null, hasText: searchEl.value?.hasText?.() ?? false })
  if (step === 'clear') { searchEl.value?.clear?.(); return true }
  if (step === 'back') { closeSearch(); return true }
  if (openId.value !== null && !cardLeaving.value) { backCard(); return true }
  return false
}

/** A refusal belongs to the list only while the list is showing: parked, it is MusicSearch's to draw. */
const listError = computed(() => (searchId.value === null ? music.error : ''))

/** What a channel is playing, in one line: the title and artist, or what it lacks. */
const nowLine = (c: MusicChannelView): string => {
  const title = c.now?.title || (c.now ? 'A linked track' : 'Nothing playing')
  const artist = c.now?.title && c.now.artist ? ` · ${c.now.artist}` : ''
  return `${isPaused(c) ? 'Paused · ' : ''}${title}${artist}`
}

/**
 * A refusal with no card to sit in: it arrived before anything was sent from
 * here, or the channel it answered is gone. It is shown above the cards
 * rather than dropped.
 */
const orphaned = computed(() =>
  !!listError.value && refusedAt.value !== 'new' && !music.channels.some(c => c.id === refusedAt.value))

/**
 * Focus a field as the form around it opens, which also scrolls it into view.
 * The form replaces a row that may sit below a long list, and one that opened
 * off the bottom of the sheet, with the keyboard still down, would read as
 * nothing having happened. (The `autofocus` attribute is no help: a browser
 * honours it once per page load, not each time a form is drawn.)
 */
const vFocus = { mounted: (el: HTMLElement) => el.focus() }

/**
 * Bring a refusal into view as it appears. It is drawn in the card whose
 * button was tapped, and on a long list that card can be off-screen by the time
 * the server answers. `nearest` moves the list by no more than it has to, and
 * not at all when the card is already in view. Only on arrival: scrolling again
 * on every redraw would fight a thumb dragging the volume. Not from a parked
 * list: it sits beside the open card, and revealing it would scroll the card away.
 */
const vReveal = { mounted: (el: HTMLElement) => { if (!el.closest('[inert]')) el.scrollIntoView({ block: 'nearest' }) } }

// Closed means done with: a form left open, a refusal from last time, or a
// Close still armed would otherwise greet the next visit.
watch(() => props.open, o => { if (!o) { disarm(); cancelNew(); reset(); searchPush.reset() } })
</script>

<template>
  <BottomSheet :open="open" title="Music in this call" :headless="head === 'none'" :height="0.92" :escape-guard="onEscape" @close="emit('close')">
    <template #backdrop>
      <CoverWash hosted :image="head === 'none' ? wash.image : null" :end="wash.end" />
    </template>
    <!-- With search open the pane's own heading takes the sheet title's place. -->
    <template #head>
      <div v-if="head === 'search' && searchChannel" class="pms-headline pms-search-head">
        <button type="button" class="pms-back" v-press="0.94" :aria-label="openId ? `Back to ${searchChannel.name}` : 'Back to channels'" @click="closeSearch">
          <ChevronLeft :size="20" :stroke-width="2.25" />
        </button>
        <span class="pms-search-title">Add to {{ searchChannel.name }}</span>
      </div>
      <div v-else class="pms-headline">Music in this call</div>
    </template>
    <div class="pms-stage" :class="{ pushed: openId !== null || searchId !== null }" :style="stageHeight ? { minHeight: stageHeight + 'px' } : undefined">
    <!-- Search, in place of the list or the card: the field with its results. -->
    <div v-if="searchId && searchChannel" :ref="setSearchPane" class="pms-card-pane pms-search-pane" :style="shift('search')">
      <MusicSearch ref="searchEl" mode="channel" :channel-id="searchId" autofocus />
    </div>
    <div
      :ref="setListEl" class="pms pms-pane" :style="shift('title')"
      :inert="inertList || searchPush.inertList.value || undefined"
      :aria-hidden="inertList || searchPush.inertList.value ? 'true' : undefined"
    >
      <ul v-if="music.channels.length" class="pms-list">
        <li v-for="c in music.channels" :key="c.id" class="pms-ch" :class="{ on: music.listeningTo === c.id }" data-pingpong>
          <div class="pms-row">
          <!-- The row opens the channel's card; the pill beside it tunes you in. -->
          <button
            type="button" class="pms-open" :data-ch="c.id" :aria-label="`Open ${c.name}`"
            @click="openCard(c.id, $event.currentTarget as HTMLElement)"
          >
            <!-- The song's cover where it has one; the glyph only for a link,
                 which arrives with no art to show. -->
            <span class="pms-badge">
              <SongCover
                class="mf-badge" :cover="c.now?.cover ?? null" :path="c.now?.coverPath ?? null"
                :size="32" :live="music.listeningTo === c.id"
              ><Music2 :size="14" :stroke-width="2.25" /></SongCover>
            </span>
            <span class="pms-lines">
              <!-- The verb shares the name's line, so the two lines under it
                   keep the whole width: the track and the listeners are what
                   a row is chosen by, and they were the ones being cut off. -->
              <span class="pms-top">
                <PingPongText class="pms-name" :text="c.name" />
              </span>
              <!-- What is actually playing. A library track carries its title;
                   a pasted link has none, so that case says so rather than
                   showing a URL. -->
              <PingPongText class="pms-now" :text="nowLine(c)" />
              <span class="pms-who">
                {{ listeners(c.listeners) }}<template v-if="c.queued"> · {{ c.queued }} queued</template>
              </span>
            </span>
          </button>
          <button
            type="button"
            class="pms-tune"
            :aria-pressed="music.listeningTo === c.id"
            :aria-label="music.listeningTo === c.id ? `Stop listening to ${c.name}` : `Listen to ${c.name}`"
            @click="toggleListen(c.id)"
          ><span class="pms-join">{{ music.listeningTo === c.id ? 'Listening' : 'Join' }}</span></button>
          </div>

          <div class="pms-acts" :class="{ arming: closing === c.id }">
            <!-- Pause while it plays, Resume while it is held: one control,
                 for everyone, beside Skip. Only where the music service can,
                 so on an older server the row is the three it always was. -->
            <button
              v-if="canPauseOrResume(c)" type="button" class="pms-act" :class="{ pending: isPausePending(c) }"
              :aria-label="isPaused(c) ? `Resume for everyone in ${c.name}` : `Pause for everyone in ${c.name}`"
              :aria-busy="isPausePending(c)" :aria-disabled="isPausePending(c)"
              :disabled="!canControlMusic(c, me, manageMusic)"
              @click="togglePause(c.id)"
            >
              <component :is="isPaused(c) ? Play : Pause" :size="16" :stroke-width="2.25" />
              <span>{{ isPaused(c) ? 'Resume' : 'Pause' }}</span>
            </button>
            <button
              type="button" class="pms-act" :aria-label="`Skip the track in ${c.name}`"
              :disabled="!canSkipMusic(c, me, canControlMusic(c, me, manageMusic))"
              @click="skipTrack(c.id)"
            >
              <SkipForward :size="16" :stroke-width="2.25" />
              <span>Skip</span>
            </button>
            <button
              type="button" class="pms-act" :aria-label="`Add a track to ${c.name}`"
              :disabled="!canControlMusic(c, me, manageMusic)"
              @click="startSearch(c, $event.currentTarget as HTMLElement)"
            >
              <Plus :size="16" :stroke-width="2.25" />
              <span>Add</span>
            </button>
            <!-- Closing stops it for everyone listening and drops its queue, so
                 it is red before the tap rather than only on hover, and takes
                 two: the first arms it and says so, the second closes. -->
            <button
              type="button" class="pms-act danger" :class="{ armed: closing === c.id }"
              :aria-label="closing === c.id ? `Tap again to close ${c.name} for everyone` : `Close ${c.name} for everyone`"
              :disabled="!canCloseMusic(c, me, canControlMusic(c, me, manageMusic))"
              @click="closeChannel(c.id)"
            >
              <X :size="16" :stroke-width="2.25" />
              <span>{{ closing === c.id ? 'Tap again to close' : 'Close' }}</span>
            </button>
          </div>

          <!-- A refusal sits in the card whose button was tapped, not below
               every card where a long list would leave it off-screen. -->
          <p v-if="listError && refusedAt === c.id" v-reveal class="pms-err" role="alert">{{ music.error }}</p>


          <!-- Only on the channel you can hear, and in its own card: a volume
               control for silence is furniture, and one in a row of its own
               would sit apart from the thing it turns down. Separate from call
               volume, because turning the music down to hear someone is the
               commonest thing anyone will do here. The sheet follows a finger
               down it, so the slider keeps its moves to itself. -->
          <label v-if="music.listeningTo === c.id" class="pms-vol">
            <span>Music volume</span>
            <SpringSlider v-model="music.volume" class="pms-vol-input"
                   min="0" max="1" step="0.01" aria-label="Music volume" @pointermove.stop />
          </label>
        </li>
      </ul>

      <p v-else-if="!adding" class="pms-empty">
        Nothing playing. Start a channel and anyone in the call can tune in.
      </p>

      <p v-if="orphaned" v-reveal class="pms-err pms-err-loose" role="alert">{{ music.error }}</p>

      <div class="pms-card">
        <form v-if="adding" class="pms-new" @submit.prevent="submitNew">
          <label class="pms-label" for="pms-name">Name</label>
          <input id="pms-name" v-model="name" v-focus class="pms-input" maxlength="32" placeholder="Chill" />
          <label class="pms-label" for="pms-url">Link to an audio file</label>
          <input
            id="pms-url" v-model="url" class="pms-input" placeholder="https://…/track.mp3"
            inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false"
          />
          <div class="pms-new-acts">
            <button type="button" class="pms-cancel" @click="cancelNew">Cancel</button>
            <button type="submit" class="pms-go" :disabled="!canAdd">Start</button>
          </div>
        </form>
        <button v-else type="button" class="pms-link" @click="openNew">
          <Plus class="pms-ic" :size="18" :stroke-width="2.25" />
          <span class="pms-grow">New music channel</span>
        </button>

        <p v-if="listError && refusedAt === 'new'" v-reveal class="pms-err" role="alert">{{ music.error }}</p>

        <button type="button" class="pms-link" @click="disarm(); emit('openLibrary')">
          <Library class="pms-ic" :size="18" :stroke-width="2.25" />
          <span class="pms-grow">Your library</span>
          <ChevronRight class="pms-chev" :size="16" :stroke-width="2.25" />
        </button>
      </div>
    </div>

    <!-- The opened channel, in flow while open so the sheet is as tall as the
         card; the list is parked beside it. -->
    <div
      v-if="openId" ref="cardEl" class="pms-card-pane pms-card-host" :class="{ parked: searchId !== null }" :style="shift('none')"
      :inert="searchPush.inertList.value || undefined" :aria-hidden="searchPush.inertList.value ? 'true' : undefined"
    >
      <MusicChannelCard :channel-id="openId" :people="voice.participants" phone wash-hosted @wash="wash = $event" @back="backCard" @add="addFromCard" />
    </div>
    </div>
    <p class="pms-sr" role="status" aria-live="polite">{{ said }}</p>
  </BottomSheet>
</template>

<style scoped>
/* Groups are 16px apart, as on the call sheet this opens from; the rows inside
   a group are separated by hairlines rather than by space or by fills. */
.pms { display: flex; flex-direction: column; gap: 16px; padding-bottom: 4px; }

/* The list and an opened card in one clipped stage; the list is parked beside
   the card while it is open, so nothing glides a height or a width. */
/* The sheet is --bg-raised, so a field or tile of that fill has no box on it:
   inside the sheet they take the fill its own cards use. */
.pms-stage { position: relative; overflow: hidden; --sheet-fill: var(--hover); }
.pms-stage.pushed .pms-pane { position: absolute; top: 0; left: 0; width: 100%; transform: translateX(-100%); }
.pms-card-pane { min-width: 0; }
/* `top` is the shift while the head comes and goes (shift): no layout, only where a pane is drawn. */
.pms-pane, .pms-card-pane { position: relative; }
.pms-card-host.parked { position: absolute; top: 0; left: 0; width: 100%; transform: translateX(-100%); }
/* One height for the head in both states, so opening a pane does not drop the sheet's content. */
.pms-headline { display: flex; align-items: center; min-height: 44px; }
.pms-search-head { gap: 4px; margin-left: -8px; }
.pms-sr {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
.pms-back {
  flex: none; display: grid; place-items: center; min-width: 44px; min-height: 44px;
  border: none; border-radius: var(--edge-pill); background: none; color: var(--text-1); cursor: pointer;
}
.pms-search-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.pms-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }

/* One card per channel. Clipped, so the press response on its rows follows
   the corners. */
.pms-ch {
  border-radius: var(--edge-xl); background: var(--hover); overflow: hidden;
  transition: background var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
}
.pms-ch > * + * { border-top: 1px solid var(--divider); }
/*
 * Selection is a neutral fill under a hairline ring, never an accent tint:
 * the accent on this sheet already means "do this" (Start, Add), and the
 * channel you are on must not read as one more thing to press — see
 * DESIGN.md, "selection is a ring, not a fill".
 */
.pms-ch.on { background: var(--hover-strong); box-shadow: inset 0 0 0 1px var(--active-ring); }

.pms-row { display: flex; align-items: center; }
.pms-open {
  display: flex; align-items: center; gap: 12px;
  flex: 1; width: 100%; min-width: 0; min-height: 64px; padding: 12px 8px 12px 16px;
  border: none; background: none; color: var(--text-1);
  font-family: inherit; text-align: left; cursor: pointer;
}
.pms-tune {
  flex: none; min-width: 44px; min-height: 44px; margin-right: 12px; padding: 0 14px;
  display: grid; place-items: center;
  border: none; border-radius: var(--edge-pill); background: var(--bg-panel);
  font-family: inherit; cursor: pointer;
}
.pms-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pms-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.pms-top .pms-name { flex: 1; min-width: 0; }

/* The anchor on the left, and where "this one is live" is said. 44px: it is
   the cover, and a cover smaller than that is not worth drawing. */
.pms-badge { flex: none; display: grid; place-items: center; }
/* The cover is the flyout's own, drawn at the phone's 44px. */
.pms-badge :deep(.mf-badge) { width: 44px; height: 44px; border-radius: var(--edge-lg); }
.pms-badge :deep(.mf-badge svg) { width: 20px; height: 20px; }

/* Three steps down from the sheet's own 16px title, by size, weight and tone:
   the name must not compete with it, and the listeners are the quietest line. */
.pms-name, .pms-now, .pms-who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pms-name { font-size: 15px; line-height: 20px; font-weight: 600; color: var(--text-1); }
.pms-now { font-size: 14px; line-height: 20px; color: var(--text-2); }
.pms-who { font-size: 13px; line-height: 18px; color: var(--text-3); }

/* The verb. Quiet at rest so a list of channels does not shout, and it is the
   word that tells you the card is a thing you can do. */
.pms-join {
  flex: none;
  font-size: 12px; line-height: 16px; font-weight: 700; letter-spacing: .3px; text-transform: uppercase;
  color: var(--text-3);
  transition: color var(--dur-2) var(--ease-out);
}
.pms-ch.on .pms-join { color: var(--accent-text); }

/* Pause, skip, add, close: one row, edge to edge and divided by hairlines,
   not filled chips inside a filled card. The whole share is the target.
   (Three, without Pause, on a server that cannot pause.) */
.pms-acts { display: flex; }
.pms-act {
  flex: 1 1 0; min-width: 44px; min-height: 48px;
  display: flex; align-items: center; justify-content: center; gap: 6px;
  padding: 0 8px; border: none; background: none; color: var(--text-2);
  font-family: inherit; font-size: 14px; line-height: 20px; font-weight: 600;
  cursor: pointer;
  transition: opacity var(--dur-2) var(--ease-out);
}
/* A pause on its way: dimmed like a disabled control and deaf to the pointer,
   after a beat, so an answer that comes at once never flickers it. */
.pms-act.pending { opacity: .5; pointer-events: none; transition-delay: var(--dur-1); }
.pms-act:disabled { opacity: .4; cursor: default; }
.pms-act + .pms-act { border-left: 1px solid var(--divider); }
.pms-act svg { flex: none; }
.pms-act span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pms-act.danger { color: var(--danger-text); }
/* Armed: filled on the danger role, as the hang-up button is, and wider, not
   taller, because "Tap again to close" does not fit in a third of the row. It
   grows leftwards from the edge the thumb is on. Instant: it answers a tap. */
.pms-act.armed { flex: 3 1 0; background: var(--danger); color: var(--text-on-danger); }
/* While it is armed the others give it their words and shrink to their
   glyphs, still 48px: beside "Tap again to close", four labelled buttons cut
   to "Res…" on a 360px card. For the three seconds it lasts, the row's
   question is Close, not the rest. A class on the row rather than :has(),
   which the oldest WebView the phone app runs on does not have. */
.pms-acts.arming .pms-act:not(.armed) { flex: 0 0 48px; padding: 0; }
.pms-acts.arming .pms-act:not(.armed) span { display: none; }

.pms-input {
  flex: 1; width: 100%; min-width: 0; min-height: 44px; padding: 0 12px;
  background: var(--bg-input); color: var(--text-1);
  border: 1px solid transparent; border-radius: var(--edge-lg);
  /* 16px: a smaller size makes some phone browsers zoom the page on focus. */
  font-size: 16px; font-family: inherit; outline: none;
  transition: border-color var(--dur-2) var(--ease-out);
}
.pms-input:focus { border-color: var(--accent); }

.pms-go, .pms-cancel {
  min-width: 44px; min-height: 44px; padding: 0 18px;
  border: none; border-radius: var(--edge-lg);
  font-size: 15px; font-weight: 600; font-family: inherit; cursor: pointer;
}
.pms-go { background: var(--accent); color: var(--text-on-accent); }
.pms-go:disabled { opacity: .5; cursor: default; }
.pms-cancel { background: var(--bg-input); color: var(--text-2); }

.pms-empty { margin: 0; padding: 4px 4px 0; font-size: 15px; line-height: 22px; color: var(--text-2); }
/* In a card, a refusal is a row of it, set off by the hairline like the rest. */
.pms-err { margin: 0; padding: 12px 16px; font-size: 14px; line-height: 20px; color: var(--danger-text); }
.pms-err-loose { padding: 0 4px; }

/* The rows that are not a channel: start one, the library. One rounded group,
   each row a full-width target. */
.pms-card { border-radius: var(--edge-xl); background: var(--hover); overflow: hidden; }

.pms-link {
  display: flex; align-items: center; gap: 12px;
  width: 100%; min-height: 52px; padding: 0 16px;
  border: none; background: none; color: var(--text-1);
  font-family: inherit; font-size: 15px; line-height: 20px; text-align: left;
  cursor: pointer;
}
.pms-grow { flex: 1; min-width: 0; }
.pms-ic { flex: none; color: var(--text-2); }
.pms-chev { flex: none; color: var(--text-3); }
/* The hairline between those rows. After .pms-link, whose `border: none`
   weighs the same once scoped and, declared later, took the line off "Your
   library". */
.pms-card > * + * { border-top: 1px solid var(--divider); }

.pms-new { display: flex; flex-direction: column; gap: 6px; padding: 16px; }
.pms-new-acts { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }
.pms-label {
  font-size: 12px; line-height: 16px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .4px; color: var(--text-3);
}

/* The slider needs the row's full width, which the flex rows do not give it. */
.pms-vol {
  display: grid; grid-template-columns: auto minmax(90px, 1fr); align-items: center; gap: 16px;
  min-height: 52px; padding: 0 16px;
  font-size: 15px; line-height: 20px; color: var(--text-1);
}
.pms-vol-input { width: 100%; min-width: 0; min-height: 44px; margin: 0; accent-color: var(--accent); cursor: pointer; }

@media (prefers-reduced-motion: reduce) {
  .pms-ch, .pms-join, .pms-input, .pms-act { transition: none; }
}
</style>
