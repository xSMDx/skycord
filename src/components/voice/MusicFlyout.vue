<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
import PingPongText from '@/components/ui/PingPongText.vue'
import SongCover from '@/components/music/SongCover.vue'
import ConfirmModal from '@/components/modals/ConfirmModal.vue'
import { openMenu, menu } from '@/composables/useContextMenu'
import { createPushPark, nowLine, channelMenuItems, closeCopy, menuAnchorFor, opensRowMenu, openLinkForm, rowMenuShows, pauseDue, type LinkFormDeps, type OwnMenu } from './musicPanelLogic'
/**
 * Music channels, from the call bar.
 *
 * Several streams run inside one call and each member picks one, so the
 * question this panel answers is not "what is playing" but "what are my
 * friends listening to, and do I want to be in that". Everything below
 * follows from that: the rows lead with names rather than counts, and the
 * row you are on is the one wearing the selection ring.
 *
 * It lives in a CallFlyout like the mic and camera menus, because a music
 * channel is a call control and belongs with the others — not in the
 * sidebar, where it sat while this was being built and where it was a
 * second place to look during a call.
 */
import { ref, shallowRef, nextTick } from 'vue'
import { Pause, Play, Plus, SkipForward, X, Library, ChevronRight, Ellipsis, Music2 } from 'lucide-vue-next'
import CallFlyout from './CallFlyout.vue'
import MusicChannelCard from '@/components/music/MusicChannelCard.vue'
import CoverWash from '@/components/music/CoverWash.vue'
import { voice } from '@/composables/useVoice'
import { music, skipMusic, closeMusicChannel, pauseMusic, resumeMusic, clearMusicError, isPaused, canPauseOrResume, isPausePending, type MusicChannelView } from '@/composables/useMusic'
import { useCallMusic } from '@/composables/callMusic'
import { useMusicRights } from '@/composables/useMusicRights'
import { useChannelPush } from '@/composables/useChannelPush'
import { canControlMusic, canSkipMusic, canCloseMusic } from '@/composables/musicControl'

defineProps<{ dir?: 'down' | 'up' }>()
const emit = defineEmits<{ close: []; openLibrary: [] }>()

// The listeners line, the create and queue forms, the tune-in tap and
// Pause/Resume are callMusic's, shared with the phone sheet. Only the layout
// is here.
const {
  adding, name, url, queueFor, queueUrl,
  listeners, canAdd,
  openNew, cancelNew, submitNew, toggleQueue, submitQueue, toggleListen, togglePause,
} = useCallMusic(() => voice.participants)

// Who may do what, from the one place the card, the phone sheet and the rail
// also read it, and the card's push in and back.
const { me, manageMusic } = useMusicRights()
const { openId, inertList, listEl, cardEl, open, back } = useChannelPush()

/** The open card's search has text or results: the panel holds one height, so its field stays put. */
const searching = ref(false)

// The open card's colour, drawn behind the whole panel.
const wash = shallowRef<{ image: string | null; end: HTMLElement | null }>({ image: null, end: null })

// The list parked beside an open card is hidden once the push has finished,
// and shown before any move (the rule is in musicPanelLogic.ts).
const parked = ref(false)
const { openCard, goBack } = createPushPark({
  open, back,
  settled: async () => { await Promise.allSettled((listEl.value?.getAnimations() ?? []).map(a => a.finished)) },
  openId: () => openId.value,
  setParked: v => { parked.value = v },
})

/**
 * The row's actions as a menu, for a mouse (touch keeps its own icons): opened by
 * right-click and by the row's ⋯. Close only asks; the confirm closes.
 */
const closeAsk = ref<MusicChannelView | null>(null)
/** The add-a-link form, as the menu's item opens it. */
const linkForm: LinkFormDeps = {
  openFor: () => queueFor.value,
  open: id => { queueUrl.value = ''; queueFor.value = id },
  tick: () => nextTick(),
  focus: () => { listEl.value?.querySelector<HTMLInputElement>('.mf-inline .mf-input')?.focus() },
}
/** The row whose menu is showing keeps its ⋯. */
const ownMenu = shallowRef<OwnMenu | null>(null)
const channelMenu = (c: MusicChannelView) => {
  const ctl = canControlMusic(c, me.value, manageMusic.value)
  return channelMenuItems({
    name: c.name, paused: isPaused(c), pausable: canPauseOrResume(c), pausePending: isPausePending(c),
    canControl: ctl, canSkip: canSkipMusic(c, me.value, ctl), canClose: canCloseMusic(c, me.value, ctl),
  }, {
    pause: () => { if (!pauseDue(music.channels, c.id, true)) return; clearMusicError(); pauseMusic(c.id) },
    resume: () => { if (!pauseDue(music.channels, c.id, false)) return; clearMusicError(); resumeMusic(c.id) },
    skip: () => skipMusic(c.id, c.now?.id),
    add: () => { void openLinkForm(linkForm, c.id) },
    close: () => { closeAsk.value = c },
  })
}
const rowMenu = (ev: MouseEvent, c: MusicChannelView): void => {
  const items = channelMenu(c)
  if (!items.length) return
  openMenu(menuAnchorFor(ev), items)
  ownMenu.value = { id: c.id, items: menu.items }
}
const rowContext = (ev: MouseEvent, c: MusicChannelView): void => {
  if (opensRowMenu(matchMedia('(pointer: coarse)').matches, !!(ev.target as Element).closest('.mf-inline'))) rowMenu(ev, c)
}
const doClose = (): void => {
  const c = closeAsk.value
  closeAsk.value = null
  if (c) closeMusicChannel(c.id)
}

/** The row's second line: "<title> · <artist>", Paused in front while held. */
const rowLine = (c: MusicChannelView): string => nowLine(c.now, isPaused(c))
</script>

<template>
  <CallFlyout :dir="dir" :width="372" layered-escape @close="emit('close')" :hold="openId !== null && searching">
    <template #backdrop>
      <CoverWash hosted :image="openId ? wash.image : null" :end="wash.end" />
    </template>
    <div class="mf-stage" :class="{ pushed: openId !== null }">
    <div
      ref="listEl" class="mf-pane" :class="{ parked: parked }"
      :inert="inertList || undefined" :aria-hidden="inertList ? 'true' : undefined"
    >
    <span class="fr-label">Music in this call</span>

    <ul v-if="music.channels.length" class="mf-list">
      <li v-for="c in music.channels" :key="c.id" class="mf-row" data-pingpong :class="{ on: music.listeningTo === c.id, 'menu-open': rowMenuShows(ownMenu, menu, c.id) }"
          @contextmenu="rowContext($event, c)">
        <div class="mf-tune">
        <!-- The row opens the channel's card; the pill beside it tunes you in. -->
        <button class="mf-open" :aria-label="`Open ${c.name}`" @click="openCard(c.id, $event.currentTarget as HTMLElement)">
          <!-- The song's cover where it has one; the glyph for a link, which
               arrives with no art to show. -->
          <SongCover
            class="mf-badge" :cover="c.now?.cover ?? null" :path="c.now?.coverPath ?? null"
            :size="32" :live="music.listeningTo === c.id"
          ><Music2 :size="14" :stroke-width="2.25" /></SongCover>
          <span class="mf-lines">
            <PingPongText class="mf-name" :text="c.name" />
            <!-- What is actually playing, which the row never used to say.
                 A library or private music db song carries its title and
                 artist; a pasted link has none, so that case says so rather
                 than showing a URL. -->
            <PingPongText class="mf-now" :text="rowLine(c)" />
            <span class="mf-who">
              {{ listeners(c.listeners) }}<template v-if="c.queued"> · {{ c.queued }} queued</template>
            </span>
          </span>
        </button>
        <button
          class="mf-join"
          :aria-pressed="music.listeningTo === c.id"
          :aria-label="music.listeningTo === c.id ? `Stop listening to ${c.name}` : `Listen to ${c.name}`"
          @click="toggleListen(c.id)"
        >{{ music.listeningTo === c.id ? 'Listening' : 'Join' }}</button>
        <!-- A mouse sees the chevron at rest and a ⋯ in its place while the row is
             hovered, holds keyboard focus or has its menu open; nothing here
             sits over the pill. -->
        <span class="mf-end">
          <ChevronRight class="mf-chev" :size="14" :stroke-width="2.25" aria-hidden="true" />
          <button
            v-if="channelMenu(c).length" class="mf-more" :aria-label="`More actions for ${c.name}`"
            aria-haspopup="menu" @click="rowMenu($event, c)"
          ><Ellipsis :size="16" :stroke-width="2.25" /></button>
        </span>
        </div>

        <div class="mf-acts">
          <!-- Pause while it plays, Resume while it is held: one control,
               for everyone, beside Skip. Only where the music service can. -->
          <button
            v-if="canPauseOrResume(c)" class="mf-icon" :class="{ pending: isPausePending(c) }"
            :aria-label="isPaused(c) ? `Resume for everyone in ${c.name}` : `Pause for everyone in ${c.name}`"
            :aria-busy="isPausePending(c)" :aria-disabled="isPausePending(c)"
            :disabled="!canControlMusic(c, me, manageMusic)"
            @click="togglePause(c.id)"
          >
            <component :is="isPaused(c) ? Play : Pause" :size="14" :stroke-width="2.25" />
          </button>
          <button
            class="mf-icon" :aria-label="`Skip the track in ${c.name}`"
            :disabled="!canSkipMusic(c, me, canControlMusic(c, me, manageMusic))"
            @click="skipMusic(c.id, c.now?.id)"
          >
            <SkipForward :size="14" :stroke-width="2.25" />
          </button>
          <button
            class="mf-icon" :aria-label="`Add a track to ${c.name}`"
            :disabled="!canControlMusic(c, me, manageMusic)"
            @click="toggleQueue(c.id)"
          >
            <Plus :size="14" :stroke-width="2.25" />
          </button>
          <button
            class="mf-icon danger" :aria-label="`Close ${c.name} for everyone`"
            :disabled="!canCloseMusic(c, me, canControlMusic(c, me, manageMusic))"
            @click="closeMusicChannel(c.id)"
          >
            <X :size="14" :stroke-width="2.25" />
          </button>
        </div>

        <form v-if="queueFor === c.id && canControlMusic(c, me, manageMusic)" class="mf-inline" @submit.prevent="submitQueue(c.id)">
          <input v-model="queueUrl" class="mf-input" placeholder="https://…/next.mp3"
                 :aria-label="`Link to add to ${c.name}`" autofocus />
          <button type="submit" class="mf-go" :disabled="!queueUrl.trim()">Add</button>
        </form>
      </li>
    </ul>

    <p v-else-if="!adding" class="empty mf-empty">
      Nothing playing. Start a channel and anyone in the call can tune in.
    </p>

    <form v-if="adding" class="mf-new" @submit.prevent="submitNew">
      <label class="mf-label" for="mf-name">Name</label>
      <input id="mf-name" v-model="name" class="mf-input" maxlength="32" placeholder="Chill" autofocus />
      <label class="mf-label" for="mf-url">Link to an audio file</label>
      <input id="mf-url" v-model="url" class="mf-input" placeholder="https://…/track.mp3" />
      <div class="mf-new-acts">
        <button type="button" class="mf-cancel" @click="cancelNew">Cancel</button>
        <button type="submit" class="mf-go" :disabled="!canAdd">Start</button>
      </div>
    </form>
    <button v-else class="fr mf-add" @click="openNew">
      <span>New music channel</span>
      <Plus :size="14" :stroke-width="2.25" />
    </button>

    <div class="fr-sep" />
    <!-- The flyout is for the call; the room is for everything else. Saying
         so here is the only way anyone finds the library at all. -->
    <button class="fr mf-lib" @click="emit('openLibrary'); emit('close')">
      <span>Your music</span>
      <Library :size="14" :stroke-width="2.25" />
    </button>

    <p v-if="music.error" class="mf-err" role="alert">{{ music.error }}</p>

    <!-- Only while you can hear something: a volume control for silence is
         furniture. Separate from call volume, because turning the music down
         to hear someone is the commonest thing anyone will do here. -->
    <template v-if="music.listeningTo">
      <div class="fr-sep" />
      <label class="fr static mf-vol">
        <span>Music volume</span>
        <SpringSlider v-model="music.volume" class="fr-slider mf-vol-input"
               min="0" max="1" step="0.01" aria-label="Music volume" />
      </label>
    </template>
    </div>

    <!-- The opened channel. In flow while open, so the flyout is as tall as the
         card; the list is parked beside it. -->
    <div v-if="openId" ref="cardEl" class="mf-card">
      <MusicChannelCard :channel-id="openId" :people="voice.participants" wash-hosted @wash="wash = $event" @searching="searching = $event" @back="goBack" />
    </div>
    </div>
    <ConfirmModal
      v-if="closeAsk" :z="9000"
      :title="closeCopy(closeAsk.name).title" :message="closeCopy(closeAsk.name).message"
      :confirm-label="closeCopy(closeAsk.name).confirm" danger
      @confirm="doClose" @close="closeAsk = null"
    />
  </CallFlyout>
</template>

<style scoped>
/* One width, 372 px for the whole panel (asked of CallFlyout), list and card
   alike and the same when a channel opens. */
.mf-list { list-style: none; display: flex; flex-direction: column; gap: 4px; }

/* The list and an opened card side by side in one clipped stage. While a card is
   open the list is parked out of flow beside it, so the stage takes the card's
   height at once: nothing glides a height or a width. */
.mf-stage { position: relative; overflow: hidden; }
.mf-stage.pushed .mf-pane { position: absolute; top: 0; left: 0; width: 100%; transform: translateX(-100%); }
.mf-card { min-width: 0; }
/* Out of sight once the push is done; see openCard. */
.mf-pane.parked { visibility: hidden; }

.mf-row {
  display: flex; align-items: center; flex-wrap: wrap;
  border-radius: var(--edge-md);
}
/*
 * Selection is a neutral fill under a hairline ring, never an accent tint.
 * The accent in this flyout already means hover, and a row that is both
 * selected and hovered must still read as one thing — see DESIGN.md,
 * "selection is a ring, not a fill".
 */
.mf-row.on { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }

.mf-tune { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding-right: 6px; }
.mf-open {
  flex: 1; min-width: 0;
  display: flex; align-items: center; gap: 10px;
  text-align: left; padding: 9px 10px;
  background: none; border: none; cursor: pointer;
  border-radius: var(--edge-md);
}
.mf-chev { flex: none; pointer-events: none; color: var(--text-3); transition: opacity var(--dur-2) var(--ease-out); }
.mf-lines { display: flex; flex-direction: column; min-width: 0; gap: 1px; }

.mf-now {
  font-size: 11.5px; color: var(--text-2);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* The verb. Quiet at rest so a list of channels does not shout, and it is
   the word that tells you the row is a thing you can do. */
.mf-join {
  flex-shrink: 0; margin-left: auto; padding: 5px 10px; border: none; cursor: pointer;
  border-radius: var(--edge-pill); background: var(--bg-panel);
  font-size: 10.5px; font-weight: 700; letter-spacing: .3px; text-transform: uppercase; font-family: inherit;
  color: var(--text-3);
}
.mf-row.on .mf-join { color: var(--accent-text); }
@media (hover: hover) and (pointer: fine) {
  .mf-row:hover .mf-join { color: var(--text-1); }
  .mf-row.on:hover .mf-join { color: var(--accent-text); }
}
.mf-join:active { transform: scale(0.97); }
.mf-name {
  font-size: 13.5px; font-weight: 500; color: var(--text-1);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mf-who {
  font-size: 11.5px; color: var(--text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* At rest the row reads cover / name / track / listeners ... JOIN, chevron,
   and the text has the width up to the pill. A mouse sees no action icons: they
   are in the row's menu (right-click, or the ⋯ that takes the chevron's place
   on hover, keyboard focus or while that menu is open). Without hover (touch) they keep a line of their own, as
   the coarse block says. */
.mf-acts { display: flex; align-items: center; gap: 1px; padding-right: 4px; }
.mf-end { flex: none; display: grid; place-items: center; width: 14px; }
.mf-end > * { grid-area: 1 / 1; }
.mf-more { display: none; }
@media (hover: hover) and (pointer: fine) {
  .mf-acts { display: none; }
  .mf-end { width: 26px; }
  .mf-more {
    display: grid; place-items: center; width: 26px; height: 26px;
    border: none; background: none; cursor: pointer; color: var(--text-2); border-radius: var(--edge-sm);
    opacity: 0; transition: opacity var(--dur-2) var(--ease-out), background var(--dur-2) var(--ease-out);
  }
  .mf-more:hover { background: var(--hover); color: var(--text-1); }
  .mf-more:active { transform: scale(0.94); }
  /* Keyboard focus, not :focus-within, which a click also matches. Only the top
     line is asked: a text field always counts as focus-visible, so the link
     form would hold the ⋯ lit. A row with no ⋯ keeps its chevron. */
  .mf-row:hover .mf-more, .mf-tune:has(:focus-visible) .mf-more, .mf-row.menu-open .mf-more { opacity: 1; }
  .mf-row:hover .mf-end:has(.mf-more) .mf-chev, .mf-tune:has(:focus-visible) .mf-end:has(.mf-more) .mf-chev,
  .mf-row.menu-open .mf-chev { opacity: 0; }
}
.mf-icon {
  display: grid; place-items: center; width: 26px; height: 26px;
  border: none; background: none; cursor: pointer; color: var(--text-3);
  border-radius: var(--edge-sm);
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out),
              opacity var(--dur-2) var(--ease-out);
}
/* A pause on its way: dimmed like a disabled control and deaf to the pointer,
   after a beat, so an answer that comes at once never flickers it. */
.mf-icon:disabled { opacity: .4; cursor: default; pointer-events: none; }
.mf-icon.pending { opacity: .5; pointer-events: none; transition-delay: var(--dur-1); }
@media (hover: hover) and (pointer: fine) {
  .mf-icon:hover { background: var(--hover); color: var(--text-1); }
  /* Closing a channel stops it for everyone listening, not just you. It sits
     two pixels from skip, so it says what it is before the click, not after. */
  .mf-icon.danger:hover {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger-text);
  }
}
.mf-icon:active { transform: scale(0.94); }
/* A finger, not a cursor: a touch laptop or a tablet gets this flyout too
   (the phone call screen is for phones). 44px glyphs, and four of them do not
   fit beside three lines of text, so they take a row of their own under the
   row they act on, at its right edge. */
@media (pointer: coarse) {
  .mf-icon { width: 44px; height: 44px; }
  .mf-tune { flex-basis: 100%; }
  .mf-acts { margin-left: auto; padding: 0 4px 4px; }
}

.mf-inline { flex: 1 0 100%; display: flex; gap: 6px; padding: 0 8px 8px; }
.mf-new { display: flex; flex-direction: column; gap: 5px; padding: 4px 8px 8px; }
.mf-new-acts { display: flex; gap: 6px; justify-content: flex-end; margin-top: 2px; }
.mf-label {
  font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .4px; color: var(--text-3);
}
.mf-input {
  width: 100%; min-width: 0; padding: 7px 9px;
  background: var(--bg-input); color: var(--text-1);
  border: 1px solid transparent; border-radius: var(--edge-md);
  font-size: 13px; font-family: inherit; outline: none;
  transition: border-color var(--dur-2) var(--ease-out);
}
.mf-input:focus { border-color: var(--accent); }

.mf-go, .mf-cancel {
  padding: 6px 12px; border: none; border-radius: var(--edge-md);
  font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer;
  transition: background var(--dur-2) var(--ease-out);
}
.mf-go { background: var(--accent); color: var(--text-on-accent); }
.mf-go:disabled { opacity: .5; cursor: default; }
.mf-cancel { background: var(--bg-input); color: var(--text-2); }
@media (hover: hover) and (pointer: fine) {
  .mf-go:hover:not(:disabled) { background: var(--accent-hover); }
  .mf-cancel:hover { background: var(--hover); color: var(--text-1); }
}
.mf-go:active:not(:disabled), .mf-cancel:active { transform: scale(0.97); }

.mf-add, .mf-lib { color: var(--text-2); }
.mf-empty { padding: 2px 10px 8px; line-height: 1.5; }
.mf-err { margin: 2px 10px 6px; font-size: 12px; line-height: 1.45; color: var(--danger-text); }

/* The slider needs the row's full width, which the flex row does not give it. */
.mf-vol { display: grid; grid-template-columns: auto minmax(90px, 1fr); gap: 10px; }
.mf-vol-input { min-width: 0; }

@media (prefers-reduced-motion: reduce) {
  .mf-icon, .mf-go, .mf-cancel, .mf-input, .mf-more, .mf-chev { transition: none; }
}
</style>
