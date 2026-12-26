<script setup lang="ts">
import { computed, reactive, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { MicOff, Monitor, MonitorPlay, MonitorOff, Minimize2, Maximize2 } from 'lucide-vue-next'
import VideoTile from './VideoTile.vue'
import StreamWatchers from './StreamWatchers.vue'
import type { GroupOccupant } from './VoiceAvatarGroup.vue'
import { colorForUsername } from '@/composables/useAvatar'
import { voiceSettings } from '@/composables/useVoiceSettings'
import { keyFor, media, type VideoTrackInfo } from '@/composables/useVoiceMedia'
import { getRoom, participantName } from '@/composables/voiceRoom'
import { userPref, joinedStreams, chosenStream, joinStream, leaveStream, currentCallRoom } from '@/composables/useVoice'
import { streamWatchers } from '@/composables/useSocket'
import { watchersFor, facesOf } from '@/composables/streamWatchers'
import { springAnimate, tweenAnimate, PALETTE } from '@/motion'
import { visibleTiles, type TileCandidate } from '@/composables/callLimits'
import { perf } from '@/composables/usePerformance'

/** Dialling state of a tile that belongs to someone who hasn't joined yet. */
type RingState = 'ringing' | 'no-answer'

const props = defineProps<{
  // `ring` = we're calling this person and they haven't picked up. Their tile
  // is dimmed so it reads as "waiting on them" rather than as a participant who
  // is simply silent. 'ringing' adds the pulsing rings; 'no-answer' is the same
  // tile after the ring gives up — the call stays open, so they can still join.
  tiles:  { id: string; name: string; avatar: string; speaking: boolean; muted: boolean; serverMuted?: boolean; ring?: RingState }[]
  videos: VideoTrackInfo[]
  // Show the filmstrip of non-focused tiles in spotlight. False in compact
  // spotlight (chat visible) → focused tile only; true in expand/fullscreen.
  showFilmstrip?: boolean
}>()

// The stage stays presentational: it reports WHICH tile was right-clicked and
// lets the call bar, which owns the voice state, decide what the menu contains.
// `stream` says the click was on a shared screen rather than on the person, so
// the menu can lead with Stream Volume and Join stream / Leave stream.
const emit = defineEmits<{
  tileCtx: [e: MouseEvent, t: { id: string; name: string; avatar: string; local: boolean; stream?: boolean }]
  /** A watcher's face on a stream was clicked: their profile, as the tile menu opens it. */
  profile: [u: { id: string; displayName: string; avatar: string }]
}>()

/** Who is watching this sharer's stream, as faces: the server's list for this call, earliest first. */
const watcherFaces = (sharer: string): GroupOccupant[] =>
  facesOf(watchersFor(streamWatchers.value, currentCallRoom.value, sharer), props.tiles)

/**
 * Shares drawn as the sharer's tile rather than as a picture.
 *
 * A shared screen is not downloaded until Join stream (spec 8), so a share
 * you have not joined has no picture to draw — and an empty video element
 * would be a black box that reads as a broken stream. Its tile shows who is
 * sharing and the button instead. A share you just joined stays one of these
 * for the moment its picture takes to arrive, offering Leave stream, and
 * becomes a video cell under the same key, so the swap does not remount it.
 *
 * "Disable Video" on that person hides the picture, not the way in or out:
 * their share stays one of these tiles, with Join stream (its sound still
 * plays) and, once joined, Leave stream — without it a joined stream would
 * go on downloading with no control on screen to stop it.
 */
const waitingStreams = computed(() => new Set([...media.streamsAvailable].filter(id =>
  !props.videos.some(v => v.participantId === id && v.source === 'screen' && !userPref(id).videoOff))))

// A share waiting to be joined counts: the grid, not the row of round
// avatars, is the layout with room for a tile and its button.
const hasVideo = computed(() => props.videos.length > 0 || waitingStreams.value.size > 0)
const initial  = (n: string) => (n || '?').charAt(0).toUpperCase()

// Whose tile is this? A video cell knows its participant directly; an avatar
// cell's key IS the participant id.
const localId    = computed(() => getRoom()?.localParticipant.identity ?? '')

// ── Call limits: which tiles get a cell when capped ─────────────────────────
// Recency for visibleTiles' "whoever spoke most recently" tie-break —
// `speaking` alone is a snapshot, and someone who just stopped talking would
// otherwise look identical to someone who never has.
const lastSpokeAt = reactive<Record<string, number>>({})
watch(() => props.tiles, tiles => {
  const now = Date.now()
  for (const t of tiles) if (t.speaking) lastSpokeAt[t.id] = now
}, { immediate: true })

const candidates = computed<TileCandidate[]>(() => props.tiles.map(t => ({
  id: t.id,
  isSelf: t.id === localId.value,
  speaking: t.speaking,
  hasVideo: props.videos.some(v => v.participantId === t.id) || waitingStreams.value.has(t.id),
  lastSpokeAt: lastSpokeAt[t.id] ?? 0,
})))
const visibleIds = computed(() => new Set(visibleTiles(candidates.value, perf.maxCallTiles)))
// Left out of the grid, not out of the call: still connected, still audible —
// rendered as a row of names below the grid rather than just vanishing, or
// capping tiles would read as people leaving.
const hiddenTiles = computed(() => props.tiles.filter(t => !visibleIds.value.has(t.id)))
const hiddenIds   = computed(() => new Set(hiddenTiles.value.map(t => t.id)))

const cellOwner  = (c: Cell) => c.kind === 'video' ? c.video.participantId : c.kind === 'stream' ? c.owner : c.key
/** A shared screen: its picture, or the tile standing in for one not loaded yet. */
const isScreenCell = (c: Cell) => c.kind === 'stream' || (c.kind === 'video' && c.source === 'screen')
const cellAvatar = (c: Cell) => c.kind !== 'video' ? c.avatar
  : (props.tiles.find(t => t.id === c.video.participantId)?.avatar ?? '')

// One grid cell per participant: their video publication(s) if any, else an
// avatar cell. A participant sharing screen + camera yields two video cells.
// A share not loaded yet is a 'stream' cell: the sharer's tile and Join stream.
type Cell =
  | { kind: 'video'; key: string; name: string; speaking: boolean; source: 'camera' | 'screen'; video: VideoTrackInfo }
  | { kind: 'stream'; key: string; owner: string; name: string; speaking: boolean; avatar: string; joined: boolean }
  | { kind: 'avatar'; key: string; name: string; speaking: boolean; muted: boolean; serverMuted?: boolean; avatar: string; ring?: RingState }

/** Your own video you've asked not to see: the camera by setting, the screen
 *  by "Hide stream preview". Others still receive both. */
const hiddenOwn = (v: VideoTrackInfo) => v.local && (
  (v.source === 'camera' && !voiceSettings.showOwnCamera) ||
  (v.source === 'screen' && media.hideOwnScreen))

const cells = computed<Cell[]>(() => {
  const out: Cell[] = []
  const used = new Set<VideoTrackInfo>()
  for (const t of props.tiles) {
    if (!visibleIds.value.has(t.id)) continue
    const mine = props.videos.filter(v =>
      v.participantId === t.id &&
      // "Disable Video" on someone's tile is local-only: their stream keeps
      // flowing, you just stop rendering it.
      !(!v.local && userPref(v.participantId).videoOff) &&
      !hiddenOwn(v))
    const waiting = waitingStreams.value.has(t.id)
    if (mine.length || waiting) {
      for (const v of mine) {
        used.add(v)
        out.push({ kind: 'video', key: keyFor(t.id, v.source), name: t.name, speaking: t.speaking, source: v.source, video: v })
      }
      // The screen's key, so joining turns this cell into the video cell in place.
      if (waiting) {
        out.push({ kind: 'stream', key: keyFor(t.id, 'screen'), owner: t.id, name: t.name,
                   speaking: t.speaking, avatar: t.avatar, joined: joinedStreams.has(t.id) })
      }
    } else if (voiceSettings.showNonVideo) {
      out.push({ kind: 'avatar', key: t.id, name: t.name, speaking: t.speaking, muted: t.muted, serverMuted: t.serverMuted, avatar: t.avatar, ring: t.ring })
    }
  }
  // A share whose sharer hasn't landed in `tiles` yet (presence lag) gets its
  // tile anyway — it already counts as video, so the grid has made room —
  // named as LiveKit has them, as a video of theirs would be.
  const tiled = new Set(props.tiles.map(t => t.id))
  for (const id of waitingStreams.value) {
    if (tiled.has(id)) continue
    out.push({ kind: 'stream', key: keyFor(id, 'screen'), owner: id, name: participantName(id),
               speaking: false, avatar: '', joined: joinedStreams.has(id) })
  }
  // Videos whose participant hasn't landed in `tiles` yet (presence lag):
  // render them anyway rather than dropping them invisibly. A participant who
  // HAS landed but lost the cap is different — their video is excluded here
  // too, or the cap would do nothing for them.
  for (const v of props.videos) {
    if (!used.has(v)
        && !hiddenIds.value.has(v.participantId)
        && !(!v.local && userPref(v.participantId).videoOff)
        && !hiddenOwn(v)) {
      out.push({ kind: 'video', key: keyFor(v.participantId, v.source), name: v.name, speaking: false, source: v.source, video: v })
    }
  }
  return out
})

// ── Spotlight ("big screen") ────────────────────────────────────────────────
// focusedKey is the cell.key being spotlighted; null = grid view.
const focusedKey  = ref<string | null>(null)
const focusedCell = computed(() => cells.value.find(c => c.key === focusedKey.value) ?? null)
const inSpotlight = computed(() => hasVideo.value && !!focusedCell.value)

// Compact spotlight (chat visible) renders ONLY the focused cell — the other
// tiles aren't mounted, so two streams no longer stack a tall filmstrip. The
// focused cell keeps its key, so its VideoTile is never remounted (no flash);
// only the filmstrip tiles mount/unmount when expand/fullscreen toggles.
const renderCells = computed(() =>
  inSpotlight.value && !props.showFilmstrip
    ? (focusedCell.value ? [focusedCell.value] : [])
    : cells.value)

const focus  = (key: string) => { focusedKey.value = key }
const unfocus = () => { focusedKey.value = null }

// If the focused participant leaves or stops their video, the key no longer
// resolves — drop back to grid rather than freezing on an empty spotlight.
watch(cells, () => {
  if (focusedKey.value && !focusedCell.value) focusedKey.value = null
})

// ── Per-tile fullscreen ─────────────────────────────────────────────────────
// Distinct from the call bar's ⛶, which fullscreens the whole surface. This
// takes ONE stream full-screen — the usual thing you want when someone's
// sharing and you don't care about the other tiles.
const cellEls = new Map<string, HTMLElement>()
const setCellEl = (key: string) => (el: any) => {
  if (el) cellEls.set(key, el as HTMLElement)
  else cellEls.delete(key)
}
const fsKey = ref<string | null>(null)

const toggleCellFs = async (key: string, e?: Event) => {
  e?.stopPropagation()          // don't also toggle spotlight focus
  const el = cellEls.get(key); if (!el) return
  try {
    if (document.fullscreenElement === el) await document.exitFullscreen?.()
    else await el.requestFullscreen?.()
  } catch { /* denied or unsupported — leave as-is */ }
}

// Derive from the event rather than tracking our own flag, so exiting with Esc
// or the browser's own control keeps the icon honest.
const syncFs = () => {
  const cur = document.fullscreenElement
  fsKey.value = cur ? ([...cellEls.entries()].find(([, el]) => el === cur)?.[0] ?? null) : null
}

// ── Join stream / Leave stream, from any surface ────────────────────────────
// They are offered here, in the stream's and the person's right-click menus
// and in the voice channel's member list. The stage follows useVoice's state
// rather than its own buttons, so all four do the same thing.

// Joining a stream is asking to watch it, so it comes to the front: the cell
// keeps its key from tile to picture, and the spotlight holds through.
// chosenStream is set by joinStream alone — the member's own choice, never a
// reconnect or a share that ended.
watch(chosenStream, id => { if (id) focus(keyFor(id, 'screen')) })

// Leaving puts the grid back rather than keeping the tile you just left
// enlarged — in the spotlight, or full-screen on its own.
watch(() => [...joinedStreams], (now, before) => {
  for (const id of before) {
    if (now.includes(id)) continue
    const key = keyFor(id, 'screen')
    if (focusedKey.value === key) unfocus()
    if (fsKey.value === key) void toggleCellFs(key)
  }
})

// Esc exits spotlight (when fullscreen is also on, the browser eats the first
// Esc for fullscreen; the next one lands here).
const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return
  if (fsKey.value) return          // that Esc belongs to fullscreen
  if (focusedKey.value) focusedKey.value = null
}
/*
 * People joining and leaving (owner-approved V-05): a new tile springs in from
 * 80% on the call-tile spring (a visible bounce), a leaving one shrinks to 90%
 * and fades out of the flow, and the tiles around them slide to their new
 * places on the grow spring. Only when someone comes or goes: entering
 * spotlight restyles the same cells and must not slide them. Tiles are never
 * remounted, so a video keeps playing inside a moving frame.
 */
const tilesMoving = ref(false)
watch(() => [props.tiles.map(x => x.id).join(), renderCells.value.map(c => c.key).join()], () => {
  tilesMoving.value = true
  setTimeout(() => { tilesMoving.value = false }, 700)
}, { flush: 'pre' })
const onTileEnter = (el: Element, done: () => void) => {
  springAnimate(el, [{ transform: 'scale(.8)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.callTile, { fill: 'none' })
    .finished.then(done, done)
}
const onTileLeave = (node: Element, done: () => void) => {
  const el = node as HTMLElement
  const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = el
  Object.assign(el.style, { position: 'absolute', top: `${offsetTop}px`, left: `${offsetLeft}px`, width: `${offsetWidth}px`, height: `${offsetHeight}px`, margin: '0', pointerEvents: 'none' })
  tweenAnimate(el, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.9)', opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  document.addEventListener('fullscreenchange', syncFs)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('fullscreenchange', syncFs)
})
</script>

<template>
  <!-- Layout 1: centered circular avatars (no video anywhere) -->
  <TransitionGroup v-if="!hasVideo" tag="div" class="stage" :css="false" :move-class="tilesMoving ? 'tile-move' : 'tile-still'"
    @enter="onTileEnter" @leave="onTileLeave">
    <div v-for="t in tiles" :key="t.id" class="s-tile"
         @contextmenu="emit('tileCtx', $event, { id: t.id, name: t.name, avatar: t.avatar, local: t.id === localId })">
      <div class="s-av" :class="{ speaking: t.speaking, ringing: !!t.ring }">
        <Avatar v-if="t.avatar" :src="t.avatar" :alt="t.name" :crop="(t as any).avatarCrop" />
        <template v-else>{{ initial(t.name) }}</template>
        <span v-if="t.muted || t.serverMuted" class="s-mute" :class="{ 'by-server': t.serverMuted }" role="img" :aria-label="t.serverMuted ? 'Muted by the server' : 'Muted'"><MicOff :size="14" :stroke-width="2.25" /></span>
        <!-- Dialling happens BEFORE any video exists, so this layout — not the
             grid — is where a ringing tile actually appears. -->
        <template v-if="t.ring === 'ringing'">
          <span class="s-wave" />
          <span class="s-wave s-wave2" />
        </template>
      </div>
      <span class="s-name" :title="t.name">{{ t.name }}<template v-if="t.ring"> · {{ t.ring === 'ringing' ? 'ringing…' : 'no answer' }}</template></span>
    </div>
  </TransitionGroup>

  <!-- Layout 2/3: rectangular grid — or spotlight when a tile is focused.
       One loop the whole time: entering spotlight only restyles the same cells
       (the focused one becomes .is-main, the rest .is-thumb), so VideoTile nodes
       are never remounted and the video never flashes.
       Wrapped in stage-shell (rather than the grid being the component root)
       so the capped-out row below has somewhere to sit that isn't itself a
       grid cell subject to the tile-sizing rules. -->
  <div v-else class="stage-shell">
  <TransitionGroup tag="div" class="stage stage--grid" :class="{ 'stage--spotlight': inSpotlight, 'no-strip': inSpotlight && !showFilmstrip }"
    :style="{ '--cols': renderCells.length <= 2 ? 1 : 2 }"
    :css="false" :move-class="tilesMoving ? 'tile-move' : 'tile-still'" @enter="onTileEnter" @leave="onTileLeave">
    <div
      v-for="c in renderCells" :key="c.key"
      :ref="setCellEl(c.key)"
      class="g-cell"
      :class="{ speaking: c.speaking,
                'is-main':  inSpotlight && c.key === focusedKey,
                'is-thumb': inSpotlight && c.key !== focusedKey,
                'is-cell-fs': fsKey === c.key }"
      role="button"
      v-tip="inSpotlight && c.key === focusedKey ? 'Back to grid' : `Focus ${c.name}`"
      @click="inSpotlight && c.key === focusedKey ? unfocus() : focus(c.key)"
      @contextmenu="emit('tileCtx', $event, { id: cellOwner(c), name: c.name, avatar: cellAvatar(c), local: cellOwner(c) === localId, stream: isScreenCell(c) })"
    >
      <template v-if="c.kind === 'video'">
        <!-- Fullscreen forces `contain`: a cropped camera is fine in a small
             tile, but filling a whole monitor by cutting the sides off isn't. -->
        <VideoTile :track="c.video.track"
                   :fit="fsKey === c.key || c.source === 'screen' ? 'contain' : 'cover'" />
        <span v-if="c.source === 'screen'" class="g-live">LIVE</span>
        <button class="g-fs"
                v-tip="fsKey === c.key ? 'Exit fullscreen' : `Fullscreen ${c.name}`"
                @click="toggleCellFs(c.key, $event)">
          <component :is="fsKey === c.key ? Minimize2 : Maximize2" :size="16" :stroke-width="2.25" />
        </button>
        <!-- Someone else's share you joined. Stops downloading it; the call
             and their voice carry on. Never on your own share — that is the
             Share button's to stop. -->
        <button v-if="c.source === 'screen' && !c.video.local" class="g-leave"
                @click.stop="leaveStream(c.video.participantId)">
          <MonitorOff :size="14" :stroke-width="2.25" aria-hidden="true" />
          Leave stream
        </button>
        <StreamWatchers v-if="c.source === 'screen'" :watchers="watcherFaces(c.video.participantId)" @profile="emit('profile', $event)" />
      </template>
      <!-- A share not loaded yet: the sharer's tile and the way in. No video
           element — there is nothing to draw until Join stream. -->
      <template v-else-if="c.kind === 'stream'">
        <div class="g-stream" :style="{ background: colorForUsername(c.name) }">
          <div class="g-av g-stream-av">
            <Avatar v-if="c.avatar" :src="c.avatar" :alt="c.name" />
            <template v-else>{{ initial(c.name) }}</template>
          </div>
          <!-- One button through the join, so keyboard focus stays on it
               when it turns from Join to Leave. -->
          <button class="g-join" @click.stop="c.joined ? leaveStream(c.owner) : joinStream(c.owner)">
            <component :is="c.joined ? MonitorOff : MonitorPlay" :size="16" :stroke-width="2.25" aria-hidden="true" />
            {{ c.joined ? 'Leave stream' : 'Join stream' }}
          </button>
        </div>
        <span class="g-live">LIVE</span>
        <StreamWatchers :watchers="watcherFaces(c.owner)" @profile="emit('profile', $event)" />
      </template>
      <template v-else>
        <div class="g-avwrap" :class="{ ringing: !!c.ring }" :style="{ background: colorForUsername(c.name) }">
          <!-- Rings are SIBLINGS of .g-av, not children: .g-av is overflow:hidden
               to clip the avatar into a circle, which would clip these too. -->
          <template v-if="c.ring === 'ringing'">
            <span class="g-wave" />
            <span class="g-wave g-wave2" />
          </template>
          <div class="g-av">
            <Avatar v-if="c.avatar" :src="c.avatar" :alt="c.name" :crop="(c as any).avatarCrop" />
            <template v-else>{{ initial(c.name) }}</template>
          </div>
        </div>
        <span v-if="c.muted || c.serverMuted" class="g-mute" :class="{ 'by-server': c.serverMuted }" role="img" :aria-label="c.serverMuted ? 'Muted by the server' : 'Muted'"><MicOff :size="14" :stroke-width="2.25" /></span>
      </template>
      <span class="g-name">
        <Monitor v-if="(c.kind === 'video' && c.source === 'screen') || c.kind === 'stream'" :size="14" :stroke-width="2.25" />
        {{ c.name }}<template v-if="c.kind === 'avatar' && c.ring"> · {{ c.ring === 'ringing' ? 'ringing…' : 'no answer' }}</template>
      </span>
    </div>
  </TransitionGroup>
  <!-- People still on the call, just not spending a tile right now — never
       rendered as if they'd left: same room, same audio, just no video slot. -->
  <div v-if="hiddenTiles.length" class="stage-hidden">
    <span class="stage-hidden-names" :title="hiddenTiles.map(t => t.name).join(', ')">
      {{ hiddenTiles.map(t => t.name).join(', ') }}
    </span>
    <span class="stage-hidden-count">+{{ hiddenTiles.length }} not shown to save memory — still in the call</span>
  </div>
  </div>
</template>

<style scoped>
button { border: none; }

/* Layout 1 — circular avatar tiles */
/* height:100% + align-items:center is what actually centres the avatars.
   align-content alone only does anything once the flex container WRAPS onto a
   second line, so with one row of tiles it did nothing and they sat at the top. */
.stage {
  display: flex; flex-wrap: wrap; gap: 24px;
  justify-content: center; align-content: center; align-items: center;
  height: 100%; min-height: 0;
  /* A leaving tile is laid out against this while it goes. */
  position: relative;
}
.s-tile { display: flex; flex-direction: column; align-items: center; gap: 8px; }
/* The tiles around someone joining or leaving slide over (owner-approved V-05). */
.tile-move { transition: transform var(--spring-grow-dur) var(--spring-grow); }
.s-av {
  width: 72px; height: 72px; border-radius: 50%; position: relative;
  background: var(--accent); color: var(--text-on-accent);
  display: flex; align-items: center; justify-content: center;
  font-size: 26px; font-weight: 700; box-shadow: 0 0 0 0 transparent;
  /* The ring lets go slowly, after a beat (owner-approved V-02), so a sentence
     with pauses reads as one ring. The one named exception to short exits. */
  transition: box-shadow var(--dur-3) var(--ease-out) var(--dur-2);
}
.s-av img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
/* ...and comes on at once. */
.s-av.speaking { box-shadow: 0 0 0 3px var(--green); transition: box-shadow var(--dur-1) var(--ease-out); }

/* Ringing — calling them, no answer yet. Dimmed so they read as not-here-yet
   rather than present-and-silent, with two rings on an offset delay so the
   pulse is continuous rather than one shape blinking. */
.s-av.ringing { opacity: .55; filter: saturate(.7); }
.s-av.ringing img { filter: brightness(.75); }
.s-wave {
  position: absolute; inset: 0; border-radius: 50%;
  border: 2px solid rgba(var(--accent-rgb), .75);
  animation: s-wave 1.8s cubic-bezier(.2,.6,.35,1) infinite;
  pointer-events: none;
}
.s-wave2 { animation-delay: .9s; }
@keyframes s-wave {
  0%   { transform: scale(1);    opacity: .85; }
  100% { transform: scale(1.9);  opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .s-wave  { animation: s-wave-fade 1.6s ease-in-out infinite; transform: none; }
  .s-wave2 { animation-delay: .8s; }
  @keyframes s-wave-fade { 0%,100% { opacity: .2 } 50% { opacity: .8 } }
}
.s-mute {
  position: absolute; right: -2px; bottom: -2px; width: 22px; height: 22px; border-radius: 50%;
  background: var(--bg-chatbar); color: var(--text-2); display: flex; align-items: center; justify-content: center; border: 3px solid var(--bg-floor);
}
.s-mute.by-server { color: var(--danger); }
/* Capped, because the name is what sizes the tile. An avatar is 72px, but
   the tile is as wide as its longest child — so one long display name made
   a 186px tile beside 72px neighbours, and on a phone that one tile ate a
   whole row of three. Uniform tiles wrap predictably; the full name is on
   the title attribute and in the tile menu. Matches how .ch-name and
   .vc-occ-name already behave. */
.s-name {
  font-size: 13px; color: var(--text-1); font-weight: 600;
  max-width: 104px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* Layout 2 — rectangular grid, plus the capped-out row beneath it. Column,
   not the grid itself, so the row gets its own space instead of being laid
   out as one more (equally-sized) grid track. */
.stage-shell { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }
.stage--grid {
  display: grid; gap: 10px; padding: 8px; width: 100%; min-height: 0;
  /* flex-basis 0, not the grid's own height:100% — that would claim the whole
     shell before stage-hidden got a chance to ask for its row. */
  flex: 1 1 0;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  /* Rows share the stage's height, so tiles always FIT the call bar no matter
     how short you drag it — the video letterboxes instead of overflowing. */
  grid-auto-rows: minmax(0, 1fr);
  align-content: stretch; justify-content: center; overflow: hidden;
}
.stage-hidden {
  flex: 0 0 auto; display: flex; align-items: baseline; gap: 8px;
  padding: 4px 12px 8px; font-size: 12px; color: var(--text-2); overflow: hidden;
}
.stage-hidden-names { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.stage-hidden-count { flex: 0 0 auto; margin-left: auto; font-weight: 600; color: var(--text-1); white-space: nowrap; }
/* No aspect-ratio: it derives height from width and so OVERRIDES the grid row,
   making tiles taller than a short call bar. Cells fill their row instead and
   the video letterboxes inside — so a share always fits, at any bar height. */
.g-cell {
  position: relative; height: 100%; min-height: 0; border-radius: var(--edge-lg); overflow: hidden;
  background: var(--media-ground); border: 2px solid transparent; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: border-color var(--dur-2) var(--ease-out);
}
.g-cell.speaking { border-color: var(--green); }
/* Grid-only hover hint: clicking focuses this tile. Suppressed in spotlight. */
.stage--grid:not(.stage--spotlight) .g-cell:hover { box-shadow: inset 0 0 0 2px var(--active-ring); }

/* ── The grid on a phone ───────────────────────────────────────────────
   auto-fit with a 200px floor needs 410px to make two columns, so on a
   375px screen — 327 usable inside the stage padding — everyone stacked in
   a single column no matter how many were in the call. Four people meant
   four 327x155 letterbox slots.

   Column count comes from the participant count rather than the width,
   because the right answer is not monotonic: one or two people want the
   full width each (a face reads better in a landscape box than a tall
   narrow one), and only at three or more does two-up win. auto-fit cannot
   express that — it only knows pixels, not how many things there are. */
@media (pointer: coarse) {
  .stage--grid:not(.stage--spotlight) {
    grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr));
  }
}

/* Spotlight ("big screen"): focused cell fills the top, the rest wrap into a
   thumbnail strip below. Overrides the grid display (defined after .stage--grid
   so equal-specificity source order wins). */
.stage--spotlight {
  display: flex; flex-wrap: wrap; gap: 10px; padding: 8px;
  align-content: flex-start; justify-content: center;
  /* hidden, not auto: nothing here may scroll out of the bar */
  overflow: hidden;
}
.stage--spotlight .g-cell { aspect-ratio: auto; }
/* min-height MUST stay 0. A fixed floor (this was 220px) makes the tile taller
   than the stage whenever the call bar is short, which is exactly the overflow
   the grid was already fixed for — the spotlight path just kept its own copy. */
.stage--spotlight .is-main  { order: -1; flex: 1 1 100%; height: 62%; min-height: 0; }
/* Compact spotlight: no filmstrip below, so the focused tile takes the lot. */
.stage--spotlight.no-strip .is-main { height: 100%; min-height: 0; }
/* Thumbs shrink with the bar too, or they'd push the main tile out on their own. */
.stage--spotlight .is-thumb { flex: 0 0 156px; height: min(88px, 28%); min-height: 0; }
.g-avwrap { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
.g-av {
  width: 72px; height: 72px; border-radius: 50%; overflow: hidden;
  background: var(--media-veil); color: var(--on-media); display: flex; align-items: center; justify-content: center;
  font-size: 26px; font-weight: 700;
}
.g-av img { width: 100%; height: 100%; object-fit: cover; }

/* Ringing — we're calling them and they haven't answered.
   Dimmed so they read as not-here-yet rather than present-and-quiet, with two
   rings expanding outward on an offset delay so the pulse is continuous. */
.g-avwrap.ringing .g-av { opacity: .55; filter: saturate(.7); }
.g-avwrap.ringing .g-av img { filter: brightness(.75); }
.g-avwrap.ringing { position: relative; }
.g-wave {
  /* Sized and centred on the 72px avatar rather than inset:0, because the wrap
     fills the whole cell — inset:0 would ring the tile, not the person. */
  position: absolute; top: 50%; left: 50%;
  width: 72px; height: 72px; margin: -36px 0 0 -36px;
  border-radius: 50%;
  border: 2px solid rgba(var(--accent-rgb), .75);
  animation: g-wave 1.8s cubic-bezier(.2,.6,.35,1) infinite;
  pointer-events: none;
}
.g-wave2 { animation-delay: .9s; }
@keyframes g-wave {
  0%   { transform: scale(1);    opacity: .85; }
  100% { transform: scale(1.85); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  /* Vestibular-safe equivalent: still clearly "waiting", no expanding motion. */
  .g-wave  { animation: g-wave-fade 1.6s ease-in-out infinite; transform: none; }
  .g-wave2 { animation-delay: .8s; }
  @keyframes g-wave-fade { 0%,100% { opacity: .2 } 50% { opacity: .8 } }
}
.g-name {
  position: absolute; left: 8px; bottom: 8px; display: flex; align-items: center; gap: 6px;
  max-width: calc(100% - 16px); padding: 4px 8px; border-radius: var(--edge-md);
  background: var(--media-veil-strong); color: var(--on-media); font-size: 12px; font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* Fullscreen button — hidden until hover so it doesn't clutter a grid of tiles,
   but always visible once fullscreen (there'd be no other way back out). */
.g-fs {
  position: absolute; right: 8px; top: 8px;
  width: 28px; height: 28px; border-radius: var(--edge-md);
  background: var(--media-veil-strong); color: var(--on-media);
  display: flex; align-items: center; justify-content: center;
  opacity: 0; transition: opacity var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out);
}
.g-cell:hover .g-fs, .g-cell.is-cell-fs .g-fs { opacity: 1; }
.g-fs:hover { background: var(--scrim); }
/* A screen share already uses the top-right for its LIVE badge. */
.g-cell:has(.g-live) .g-fs { right: 8px; top: 38px; }
/* The fullscreened cell IS the viewport — drop the tile chrome. */
.g-cell.is-cell-fs { border-radius: 0; border-color: transparent; background: var(--letterbox); }
.g-live {
  position: absolute; right: 8px; top: 8px; padding: 2px 8px; border-radius: var(--edge-md);
  background: var(--danger); color: var(--text-on-danger); font-size: 10px; font-weight: 800; letter-spacing: .04em;
}
.g-mute {
  position: absolute; right: 8px; bottom: 8px; width: 22px; height: 22px; border-radius: 50%;
  background: var(--media-veil-strong); color: var(--on-media); display: flex; align-items: center; justify-content: center;
}
.g-mute.by-server { color: var(--danger); }

/* ── Join stream / Leave stream ───────────────────────────────────────────
   A share you have not joined is the sharer's tile — their avatar on their
   colour, as an avatar cell draws it — with the button under the avatar.
   Both controls rest on media (a member's colour, or the shared screen
   itself), so they take the media veil and its ink, like the LIVE badge and
   the fullscreen button beside them: legible on any colour, in any theme. */
.g-stream {
  width: 100%; height: 100%;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
}
.g-join, .g-leave {
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: var(--edge-md);
  background: var(--media-veil-strong); color: var(--on-media);
  font-family: inherit; font-weight: 600; white-space: nowrap; cursor: pointer;
}
.g-join:hover, .g-leave:hover { background: var(--scrim); }
/* The house button's measure: 14px/600 in 9px padding makes a 38px control. */
.g-join {
  gap: 8px; padding: 9px 18px; font-size: 14px;
  transition: background var(--dur-1) var(--ease-out);
}
/* Bottom right on the picture: the top left holds who is watching (spec,
   "Who is watching"), the top right LIVE and fullscreen, the bottom left the
   name pill, which stops short of it. Revealed the way fullscreen is — on
   hover, on keyboard focus, and always in a fullscreened cell — by opacity
   alone, so nothing moves under the pointer. */
.g-leave {
  position: absolute; right: 8px; bottom: 8px;
  gap: 6px; height: 28px; padding: 0 10px; font-size: 12px;
  opacity: 0;
  transition: opacity var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out);
}
.g-cell:hover .g-leave, .g-cell:focus-within .g-leave, .g-cell.is-cell-fs .g-leave { opacity: 1; }
/* Touch has no hover to reveal it with, so there it simply shows. */
@media (hover: none) {
  .g-leave { opacity: 1; }
}
/* A finger needs the whole 44px. */
@media (pointer: coarse) {
  .g-join, .g-leave { min-height: 44px; }
  .g-leave { height: auto; }
}
/* A thumbnail is 88px at most: room for the button, not the avatar as well.
   Leave stream waits for the front, where a thumb's click brings it. */
.is-thumb .g-stream-av { display: none; }
.is-thumb .g-leave { display: none; }
/* Nor for the faces of who is watching: the tile is a thumbnail of the stream. */
.is-thumb .g-watchers { display: none; }
/* The name pill stops short of Leave stream, which shares its bottom edge. */
.g-cell:has(.g-leave) .g-name { max-width: calc(100% - 16px - 136px); }
</style>
