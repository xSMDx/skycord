<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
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
import { Music2, Pause, Play, Plus, SkipForward, X, Library, ChevronRight } from 'lucide-vue-next'
import CallFlyout from './CallFlyout.vue'
import MusicChannelCard from '@/components/music/MusicChannelCard.vue'
import { voice } from '@/composables/useVoice'
import { music, skipMusic, closeMusicChannel, isPaused, canPauseOrResume, isPausePending } from '@/composables/useMusic'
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
</script>

<template>
  <CallFlyout :dir="dir" @close="emit('close')">
    <div class="mf-stage" :class="{ pushed: openId !== null }">
    <div
      ref="listEl" class="mf-pane"
      :inert="inertList || undefined" :aria-hidden="inertList ? 'true' : undefined"
    >
    <span class="fr-label">Music in this call</span>

    <ul v-if="music.channels.length" class="mf-list">
      <li v-for="c in music.channels" :key="c.id" class="mf-row" :class="{ on: music.listeningTo === c.id }">
        <div class="mf-tune">
        <!-- The row opens the channel's card; the pill beside it tunes you in. -->
        <button class="mf-open" :aria-label="`Open ${c.name}`" @click="open(c.id, $event.currentTarget as HTMLElement)">
          <!-- The song's cover where it has one; the glyph only for a link,
               which arrives with no art to show. -->
          <span class="mf-badge" :class="{ live: music.listeningTo === c.id, art: !!c.now?.cover }">
            <img v-if="c.now?.cover" :src="c.now.cover" alt="" />
            <Music2 v-else :size="14" :stroke-width="2.25" />
          </span>
          <span class="mf-lines">
            <span class="mf-name">{{ c.name }}</span>
            <!-- What is actually playing, which the row never used to say.
                 A library track carries its title; a pasted link has none,
                 so that case says so rather than showing a URL. -->
            <span class="mf-now">
              {{ isPaused(c) ? 'Paused · ' : '' }}{{ c.now?.title || (c.now ? 'A linked track' : 'Nothing playing') }}
            </span>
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
        <ChevronRight class="mf-chev" :size="14" :stroke-width="2.25" aria-hidden="true" />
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
      <MusicChannelCard :channel-id="openId" :people="voice.participants" @back="back" />
    </div>
    </div>
  </CallFlyout>
</template>

<style scoped>
/* Wider than the mic and camera menus, because this one carries three
   lines per row and a verb — at 236px the name, the track and the listeners
   all truncated to nothing. 284px held them beside three glyphs; Pause makes
   it four, and the extra 28 keep the lines the room they had. Set on the
   CONTENT, not on .fly: that element belongs to CallFlyout, so a scoped rule
   here never matches it. */
.mf-list { list-style: none; display: flex; flex-direction: column; gap: 4px; }

/* The list and an opened card side by side in one clipped stage. While a card is
   open the list is parked out of flow beside it, so the stage takes the card's
   height at once: nothing glides a height or a width. */
.mf-stage { position: relative; overflow: hidden; min-width: 312px; }
.mf-stage.pushed .mf-pane { position: absolute; top: 0; left: 0; width: 100%; transform: translateX(-100%); }
.mf-card { min-width: 0; }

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
.mf-chev { flex: none; color: var(--text-3); }
.mf-lines { display: flex; flex-direction: column; min-width: 0; gap: 1px; }

/* A filled square rather than a bare glyph: at three lines the row needs an
   anchor on the left, and it doubles as where "this one is live" is said. */
.mf-badge {
  flex-shrink: 0; display: grid; place-items: center;
  width: 32px; height: 32px; border-radius: var(--edge-sm);
  background: var(--bg-panel); color: var(--text-3);
}
.mf-badge.live { background: rgba(var(--accent-rgb), .18); color: var(--accent-text); }
/* With art the tint has nothing to show through, so "live" becomes a ring. */
.mf-badge.art { overflow: hidden; }
.mf-badge.art.live { box-shadow: 0 0 0 2px var(--active-ring); }
.mf-badge img { width: 100%; height: 100%; object-fit: cover; display: block; }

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

/* At rest the row reads name / track / listeners ... JOIN. The glyphs
   (three, four with Pause) arriving on hover keeps the verb from being one symbol among four,
   which is how it read when they all sat together. Space is reserved, so
   nothing jumps. Touch has no hover, so there they simply stay. */
.mf-acts {
  display: flex; align-items: center; gap: 1px; padding-right: 4px;
  opacity: 0; transition: opacity var(--dur-2) var(--ease-out);
}
.mf-row:hover .mf-acts, .mf-row:focus-within .mf-acts { opacity: 1; }
@media (hover: none) { .mf-acts { opacity: 1; } }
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
.mf-empty { padding: 2px 10px 8px; line-height: 1.5; width: 264px; }
.mf-err { margin: 2px 10px 6px; font-size: 12px; line-height: 1.45; color: var(--danger-text); }

/* The slider needs the row's full width, which the flex row does not give it. */
.mf-vol { display: grid; grid-template-columns: auto minmax(90px, 1fr); gap: 10px; }
.mf-vol-input { min-width: 0; }

@media (prefers-reduced-motion: reduce) {
  .mf-icon, .mf-go, .mf-cancel, .mf-input { transition: none; }
}
</style>
