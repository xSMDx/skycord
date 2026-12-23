<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
/**
 * The music room.
 *
 * Three columns, and the right one is the reason this is not a copy of a
 * streaming app. Spotify's third column sells you an artist, because
 * Spotify is a catalogue and you are one person with headphones. This is a
 * call: the third column is who is listening to what, by name, and tuning
 * into a channel is the thing most people open this to do. The library in
 * the middle exists to feed it.
 *
 * The header takes its colours from the cover art — see coverTheme.ts for
 * why that is the one place colour escapes the token file.
 *
 * Playback here is local preview through one <audio> element: it is what
 * you hear while you decide, and nobody else hears it. Pushing a track to
 * the room is a separate, deliberate action, because "everyone can hear
 * this" should never be the side effect of pressing play.
 */
import {
  ref, reactive, computed, watch, onMounted, onBeforeUnmount, inject, nextTick, defineComponent, h, type PropType,
} from 'vue'
import {
  Music2, Search, Plus, Play, Pause, SkipBack, SkipForward, Shuffle,
  Upload, Link2, Trash2, X, ListMusic, Radio, Loader2, ShieldAlert, ShieldCheck,
  Volume1, Volume2, VolumeX, Shuffle as ShuffleIcon, Repeat, Repeat1, ListVideo,
  ListPlus, ListStart, ListEnd, LogOut, Ellipsis, GripVertical, ListChecks, Check, Heart,
} from 'lucide-vue-next'
import ModalBase from '@/components/modals/ModalBase.vue'
import ConfirmModal from '@/components/modals/ConfirmModal.vue'
import MusicCallRail from './MusicCallRail.vue'
import MusicSearch from './MusicSearch.vue'
import HeartButton from './HeartButton.vue'
import PingPongText from '@/components/ui/PingPongText.vue'
import type { VoiceRoomChoice } from './rooms'
import { useAuth } from '@/composables/useAuth'
import { useAuthedImage } from '@/composables/useAuthedImage'
import { pushToast } from '@/composables/useToasts'
import { coverTheme, type CoverTheme } from '@/composables/coverTheme'
import { appearance } from '@/composables/useAppearance'
import {
  player, queue, queueView, playFrom, toggle, next, previous, jumpTo, seek, setVolume,
  forget, toggleShuffle, setShuffleOn, cycleRepeat, playNext, addToQueue, addAllToQueue,
  removeFromQueue, removeManyFromQueue, clearQueue, moveInQueue, okToPlaySolo, type QueueContext,
} from '@/composables/useMusicPlayer'
import { useQueueDrag, stableKeys } from '@/composables/queueDrag'
import { menu, openMenu, type MenuItem, type MenuAnchor } from '@/composables/useContextMenu'
import { voice } from '@/composables/useVoice'
import {
  music, musicAvailable, shareToChannel, createMusicChannel,
  musicChannel, channelElapsed, musicNow, skipMusic, listenToMusic, queueMusic, seekMusic, previousMusic,
  togglePauseMusic, isPaused, canPauseOrResume, isPausePending, clearMusicError,
} from '@/composables/useMusic'
import {
  library, loadLibrary, loadPlaylists, openPlaylist, enqueueUploads, importTrack,
  deleteTrack, createPlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist,
  shownTracks, likedTracks, likeTrack, clearLibraryError, clock, lengthText, totalTime, megabytes,
  type LibTrack, type Quiet,
} from '@/composables/useMusicLibrary'
import * as Sel from '@/composables/selectionModel'
import { spokenClock } from '@/motion/slider'
import { pageIn, pageOut } from '@/motion'
import { useViewport } from '@/composables/useViewport'
import { roomEscapeStep, pageSwitchPlan, pinStyle, queueClick, scrollMemory, libraryReturn } from './searchPageLogic'
import { createLibraryScope, wantOf } from './musicSearchLogic'
import { runChannelBatch, channelBatchText } from '@/composables/channelBatch'
import { queueToChannel } from '@/composables/useChannelBatch'
import { useMusicRights } from '@/composables/useMusicRights'
import { canControlMusic } from '@/composables/musicControl'
import { noPushToTalkKey } from '@/composables/useVoiceSettings'
import { AUDIO_ACCEPT } from '@/composables/uploadScheduler'
import { runBulk, type Refused } from '@/composables/bulkRun'
import { useFileDrop, guardWindowDrops } from '@/composables/fileDrop'
import UploadList from './UploadList.vue'
import LibrarySelectionBar from './LibrarySelectionBar.vue'

defineProps<{ rooms?: VoiceRoomChoice[] }>()
const emit = defineEmits<{ close: []; join: [channelId: string] }>()
const { user } = useAuth()
const { me, manageMusic } = useMusicRights()

// The shell's own dismissal, so the leave transition plays. Emitting close
// upward instead unmounts us on the same tick and the animation never runs.
const dismiss = inject<() => void>('modalClose', () => emit('close'))

/** The queue drawer, over the centre pane. Closed by default: it answers
 *  a question you only sometimes have. */
const showQueue = ref(false)
/**
 * The pane the queue covers. The drawer is absolutely positioned inside it, and
 * an absolute box inside a scrolling pane scrolls WITH the pane: open the queue
 * from halfway down a long library and it arrives shifted up by however far
 * you had scrolled, with the library showing through underneath. So the pane
 * goes to the top while the drawer is open — and comes back to where it was
 * when the drawer closes, so looking at the queue does not lose your place in
 * the library.
 */
const mainEl = ref<HTMLElement | null>(null)
let libraryScroll = 0
watch(showQueue, (open) => {
  const pane = mainEl.value
  if (!pane) return
  if (open) { libraryScroll = pane.scrollTop; pane.scrollTop = 0 }
  else pane.scrollTop = libraryScroll
})

/*
 * Rearranging your own queue: a handle on each of your songs in the drawer,
 * dragged or arrowed. The mechanics are queueDrag's; the move is the
 * player's. Only "Next in queue" — the playlist part follows the playlist.
 */
const qList = ref<HTMLElement | null>(null)
/** Row keys that travel with their song, so a move moves a row instead of refilling every row it passed. */
const qKeys = computed(() => stableKeys(queueView.value.manual.map(t => t.id)))
/** The drawer's live region. Cleared before each message: a polite region only speaks when its text changes. */
const qSaid = ref('')
const sayInQueue = (message: string): void => {
  qSaid.value = ''
  void nextTick(() => { qSaid.value = message })
}

/*
 * Picking several of your queued songs, to take them out together. Select
 * beside Clear turns it on; rows then carry a checkbox (in the grip's place),
 * a click on a song picks rather than jumps, and the library's bar holds the
 * count, Select all and Remove. Only "Next in queue" is pickable: the rest of
 * the list follows the playlist and is not yours to take out.
 */
const qSelecting = ref(false)
const qSel = ref<Sel.Selection>(Sel.createSelection())
const qSelectBtn = ref<HTMLButtonElement | null>(null)
/** The pickable rows, in the order drawn. Their keys travel with their songs, so a move keeps its picks. */
const qOrder = computed(() => qKeys.value)
const qIsPicked = (i: number): boolean => qSel.value.ids.has(qKeys.value[i])
const qPicked = computed(() =>
  queueView.value.manual.map((t, i) => ({ t, i, key: qKeys.value[i] })).filter(r => qSel.value.ids.has(r.key)))
const leaveQSelection = (): void => {
  const focused = document.activeElement as HTMLElement | null
  if (focused?.closest('.lsb, .mm-qcheck')) void nextTick(() => qSelectBtn.value?.focus())
  qSelecting.value = false
  qSel.value = Sel.clear(qSel.value)
}
const toggleQSelecting = (): void => { if (qSelecting.value) leaveQSelection(); else qSelecting.value = true }
const qPick = (e: MouseEvent, i: number): void => {
  const key = qKeys.value[i]
  if (key === undefined) return
  qSelecting.value = true
  qSel.value = e.shiftKey ? Sel.range(qSel.value, qOrder.value, key) : Sel.toggle(qSel.value, key)
}
const qPickAll = (): void => { qSel.value = Sel.selectAll(qSel.value, qOrder.value) }
const qPickNone = (): void => { qSel.value = Sel.clear(qSel.value) }
/** Ctrl or Cmd + A in the drawer picks all, anywhere but in a text field. */
const onQueueKey = (e: KeyboardEvent): void => {
  if (!qSelecting.value || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return
  if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return
  e.preventDefault()
  qPickAll()
}
const removePickedFromQueue = (): void => {
  const rows = qPicked.value
  if (!rows.length) return
  removeManyFromQueue(rows.map(r => r.i))
  sayInQueue(`Removed ${rows.length} ${rows.length === 1 ? 'song' : 'songs'} from your queue`)
  leaveQSelection()
}
watch(qKeys, keys => { qSel.value = Sel.retainVisible(qSel.value, keys) })
watch(showQueue, (open) => { if (!open) leaveQSelection() })
watch(() => queueView.value.manual.length, n => { if (!n) leaveQSelection() })

const {
  held: qHeld, onGripDown, onGripMove, onGripUp, onGripCancel, onGripKey,
} = useQueueDrag({
  list: qList,
  scroller: () => qList.value?.closest<HTMLElement>('.mm-queue') ?? null,
  items: () => queue.manual,
  move: moveInQueue,
  say: sayInQueue,
})

const search = ref('')

/*
 * Liked songs: a filter over your library, not a playlist. `likedTracks` is
 * only as complete as the list that is loaded, and a search narrows that list,
 * so opening this clears the search and loads the whole library first. Until
 * that answer is in, the page is not drawn, rather than drawn short.
 */
/*
 * The Search page: a page of its own beside the library, on the rail's first
 * item. It is MusicSearch in library mode; Add goes to the channel you are
 * listening to when you may control it, else a hit plays for you.
 */
const searching = ref(false)
const searchChannelId = computed<string | null>(() =>
  live.value && canControlMusic(live.value, me.value, manageMusic.value) ? live.value.id : null)
/** The channel Add sends to, for the note under This call. */
const searchChannel = computed(() => (searchChannelId.value ? live.value : null))
const searchEl = ref<{ hasText?: () => boolean; clear?: () => void } | null>(null)
const { isMobile } = useViewport()
const libraryAt = scrollMemory()
const openSearch = (): void => {
  // With the drawer open the pane is at 0 and the library's place is the drawer's to give back.
  if (!searching.value) libraryAt.save(showQueue.value ? libraryScroll : mainEl.value?.scrollTop ?? 0)
  showQueue.value = false
  if (!bulk.total) leaveSelection()
  searching.value = true
}
// Back from Search the library is a new element: put it where it was.
watch(searching, (on) => {
  if (on) return
  void nextTick(() => {
    const pane = mainEl.value
    if (!pane || !libraryAt.pending()) return
    // Queue from Search: the drawer is in the pane already, so the pane stays at its top and the place waits.
    const back = libraryReturn(libraryAt.take(), showQueue.value)
    pane.scrollTop = back.scrollTop
    if (back.drawerKeeps !== null) libraryScroll = back.drawerKeeps
  })
})
/** Queue from the Search page leaves it for the drawer, which is what the button said it would show. */
const toggleQueue = (): void => {
  const next = queueClick({ searching: searching.value, showQueue: showQueue.value })
  searching.value = next.searching
  showQueue.value = next.showQueue
}

/** The room's page switch (as the settings pages): the old page blurs out, the new one slides in 12px from the direction of travel. */
const pageLeave = (el: Element, done: () => void): void => {
  const page = el as HTMLElement
  if (pageSwitchPlan({ phone: isMobile.value, toSearch: searching.value }) === null) { done(); return }
  // It leaves the flow at the box it had, with the scroll it had: left alone it would take
  // its full scroll height, jump to the top and cover the player bar while it fades.
  const { offsetHeight, scrollTop } = page
  const anim = pageOut(page)
  Object.assign(page.style, pinStyle(offsetHeight))
  page.scrollTop = scrollTop
  anim.finished.then(done, done)
}
const pageEnter = (el: Element, done: () => void): void => {
  const dir = pageSwitchPlan({ phone: isMobile.value, toSearch: searching.value })
  if (dir === null) { done(); return }
  pageIn(el as HTMLElement, dir).finished.then(done, done)
}

const liked = ref(false)
const likedReady = ref(false)
/** The whole library could not be had: say so, rather than "nothing liked yet". */
const likedFailed = ref(false)
/** The list in memory is the whole library, not a search's answer: nothing to fetch to be complete. */
const libraryWhole = ref(false)
/** Load the library for a query, and note whether what is held is now the whole of it. */
const scope = createLibraryScope(loadLibrary)
const loadFor = async (q: string): Promise<boolean> => {
  if (q.trim()) libraryWhole.value = false
  const fresh = await scope.load(q)
  // true: this load is what the list shows (the newest request wins, and it did not fail).
  if (fresh === true) libraryWhole.value = !q.trim()
  return fresh === true
}
const showLiked = async (): Promise<void> => {
  searching.value = false
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null }
  search.value = ''
  liked.value = true
  likedFailed.value = false
  await openPlaylist(null)
  // Already the whole library: no blank page and no second fetch.
  if (libraryWhole.value) { likedReady.value = true; return }
  likedReady.value = false
  // How it ends is read below, from the load itself.
  void loadFor('')
}
/*
 * Liked shows whatever the newest load brought, whoever started it: its own, or
 * the library read again after an upload nobody confirmed. A load a newer one
 * replaced ends nothing (the library is still loading), and the watcher goes
 * with the room.
 */
watch(() => library.loading, loading => {
  if (loading || !liked.value) return
  if (library.error) { if (!likedReady.value) likedFailed.value = true; return }
  libraryWhole.value = true
  likedFailed.value = false
  likedReady.value = true
})
const showAll = (): void => {
  searching.value = false
  liked.value = false
  likedFailed.value = false
  void openPlaylist(null)
  // An empty field promises the whole library; after a failed load the list may still be an earlier search's.
  if (!libraryWhole.value && !library.loading && !search.value.trim()) void loadFor('')
}
watch(() => library.open, o => { if (o) liked.value = false })

/** A playlist from the rail. Leaves search first: the page is not a list. */
const openList = (id: string): void => {
  searching.value = false
  void openPlaylist(id)
}

/**
 * A song's picture. A cover that came with the song is drawn as it is; a saved
 * private music db song's is behind the sign-in, so it is fetched, and only while
 * its row is on screen: the app allows 300 requests a minute. No picture at all
 * is the usual fallback art.
 */
const TrackThumb = defineComponent({
  name: 'TrackThumb',
  props: {
    track: { type: Object as PropType<{ cover?: string | null; coverPath?: string | null }>, required: true },
    /** The wrapper's class, and the fallback icon's size. */
    cls: { type: String, default: 'mm-thumb' },
    size: { type: Number, default: 13 },
    stroke: { type: Number, default: 2 },
    /** Only the picture (or the icon), for a box that is already there. Always on screen. */
    bare: { type: Boolean, default: false },
  },
  setup(props) {
    const el = ref<HTMLElement | null>(null)
    const onScreen = ref(props.bare)
    let watcher: IntersectionObserver | null = null
    onMounted(() => {
      if (props.bare || typeof IntersectionObserver === 'undefined') { onScreen.value = true; return }
      watcher = new IntersectionObserver(
        entries => { onScreen.value = entries.some(e => e.isIntersecting) },
        { rootMargin: '160px' },
      )
      if (el.value) watcher.observe(el.value)
    })
    onBeforeUnmount(() => watcher?.disconnect())
    const authed = useAuthedImage(() => (onScreen.value ? props.track.coverPath : null))
    return () => {
      const src = props.track.cover ?? authed.src.value
      const art = src ? h('img', { src, alt: '' }) : h(Music2, { size: props.size, strokeWidth: props.stroke })
      return props.bare ? art : h('span', { ref: el, class: [props.cls, { empty: !src }] }, [art])
    }
  },
})

/**
 * A heart, shown at once and taken back if the server refuses. `wanted` is what
 * each song is being given while its request is out; the song's own likedAt is
 * what it really is.
 */
const wanted = reactive(new Map<string, boolean>())
const likedNow = (t: LibTrack): boolean => wanted.get(t.id) ?? !!t.likedAt
/**
 * Clicks while a request is out are not lost: the last wish is remembered and
 * sent when the answer is in (and not at all if it is what the song already is).
 */
const toggleHeart = async (t: LibTrack): Promise<void> => {
  const id = t.id
  const asking = wanted.has(id)
  wanted.set(id, !likedNow(t))
  if (asking) return
  let last = !!t.likedAt
  try {
    for (let want = wanted.get(id); want !== undefined && want !== last; want = wanted.get(id)) {
      await likeTrack(id, want)
      last = want
    }
  } catch (e) {
    pushToast((e as { message?: string } | null)?.message || 'Couldn’t change that heart. Try again.', { tone: 'warn' })
  } finally {
    wanted.delete(id)
  }
}

/** What the centre pane lists: your liked songs, a playlist's, or the library. */
const shown = computed<LibTrack[]>(() =>
  liked.value ? (likedReady.value ? likedTracks.value : []) : shownTracks.value)
const adding = ref<'' | 'link'>('')
const linkUrl = ref('')
const newListName = ref('')
const namingList = ref(false)

/*
 * On a phone New playlist and its form stand outside the strip that scrolls, so
 * they are drawn in a second place there (and only one of the two at a time).
 */
const narrowQuery = window.matchMedia('(max-width: 680px)')
const narrow = ref(narrowQuery.matches)
const onNarrow = (): void => { narrow.value = narrowQuery.matches }
narrowQuery.addEventListener('change', onNarrow)
onBeforeUnmount(() => narrowQuery.removeEventListener('change', onNarrow))
const nameEl = ref<HTMLInputElement | null>(null)
/** autofocus does nothing on a field put in later, so the tap focuses it. */
const startNaming = async (): Promise<void> => {
  namingList.value = true
  await nextTick()
  nameEl.value?.focus()
}
const fileInput = ref<HTMLInputElement | null>(null)

// ── local preview ───────────────────────────────────────────────────────────
/*
 * Playback lives in useMusicPlayer, not here.
 *
 * This modal used to own the audio element, which is why closing it stopped
 * the music and reopening started the track over. It is one view onto a
 * player now; the mini player in the sidebar is another.
 */
const playing = computed(() => player.current)
const paused = computed(() => player.paused)
const at = computed(() => player.at)
const loadingId = computed(() => player.loadingId)

/**
 * A click anywhere on a row plays it.
 *
 * It used to need the number button or a double click, so a row looked
 * clickable and was not — and the call rail asks you to "pick a track",
 * which is the same gesture. Clicks that started on a control inside the
 * row belong to that control.
 *
 * While you are picking songs a click picks instead, and a Shift or Ctrl/Cmd
 * click picks without Select being pressed first, the way a file list
 * behaves. A plain click outside selection still plays: picking must never
 * cost the row its first job.
 */
const onRowClick = (e: MouseEvent, i: number): void => {
  if ((e.target as HTMLElement).closest('button, select')) return
  if (selecting.value || e.shiftKey || e.metaKey || e.ctrlKey) { pickRow(e, i); return }
  void playRow(i)
}

/**
 * The list being looked at, as a queue context.
 *
 * This is what a row click starts playing — and ONLY a row click. The queue
 * drawer jumps within whatever context is already playing; it used to call
 * this same path, which is how searching for a song and then clicking
 * "up next" silently replaced the queue with the search results.
 */
const viewContext = computed<QueueContext>(() => {
  if (liked.value) return { key: 'liked', label: 'Liked songs' }
  if (library.open) return { key: `playlist:${library.open.id}`, label: library.open.name }
  const q = search.value.trim()
  if (q) return { key: `search:${q}`, label: `“${q}”` }
  return { key: 'library', label: 'All tracks' }
})

/**
 * A click on a song.
 *
 * In a channel it goes to the channel's queue and you stay where you are —
 * the way a shared session works everywhere else. It used to start the
 * song just for you, which silently took you out of the channel: the room's
 * music stopped and nothing said why. Playing just for you is still there,
 * on the row's menu, and it asks first.
 */
const playRow = (i: number): Promise<void> => {
  const t = shown.value[i]
  if (live.value && t) { addToChannel(t); return Promise.resolve() }
  // The song that is playing is a play/pause, not a new start: the row is lit by song, and playFrom toggles by place.
  if (t && isPlayingRow(t, i)) { void toggle(); return Promise.resolve() }
  return playFrom(shown.value, i, viewContext.value)
}

/**
 * Is this row the one playing?
 *
 * In the list it is playing from, only the exact row counts — a playlist can
 * hold one song twice, and lighting both would be wrong about which one you
 * are on. Seen from any other list, the song is what matters.
 */
const isPlayingRow = (t: LibTrack, i: number): boolean => {
  if (queue.current?.id !== t.id) return false
  // Anywhere but a playlist a song is one row, and the list can change under it (a heart taken off in Liked): it is the song that is playing, not a place.
  if (!library.open) return true
  if (queue.context?.key === viewContext.value.key && !queue.fromManual) {
    return queue.order[queue.pos] === i
  }
  return true
}

/** Right-click on a row: everything you can do with that song, in one place. */
/** Connected, in a room, and the host runs music: the call can take a song. */
const inCallWithMusic = computed(() => voice.connected && !!voice.activeConvId && musicAvailable.value)

/**
 * A name for a channel started from a menu, where there is no field to type
 * one. Named for the person rather than the song: the channel outlives the
 * first track, and "whose is this" is what people ask.
 */
const defaultChannelName = (): string =>
  `${user.value?.displayName || user.value?.username || 'Shared'}'s music`.slice(0, 32)

/** The playlists a song can go into, as menu rows. */
const playlistRows = (t: LibTrack): MenuItem[] =>
  library.playlists.map(pl => ({ label: pl.name, onSelect: () => addToPlaylist(pl.id, t.id) }))
/** The row's "+": those playlists and nothing else. */
const playlistMenu = (e: MouseEvent, t: LibTrack): void => openMenu(menuAnchor(e), playlistRows(t))

/** The end of every row menu: playlists, then removal. */
const menuTail = (t: LibTrack, i: number): MenuItem[] => {
  const items: MenuItem[] = [
    { label: likedNow(t) ? 'Remove from Liked songs' : 'Add to Liked songs', icon: Heart, onSelect: () => { void toggleHeart(t) } },
  ]
  if (library.playlists.length && !library.open) {
    items.push({ sep: true }, {
      label: 'Add to playlist',
      submenu: playlistRows(t),
    })
  }
  items.push({ sep: true }, library.open
    ? { label: 'Remove from this playlist', icon: X, onSelect: () => removeHere(t, i), disabled: !!bulk.total }
    : { label: 'Delete from your library', icon: Trash2, danger: true, onSelect: () => removeHere(t, i), disabled: !!bulk.total })
  return items
}

/**
 * Where a row menu opens. A click that came from the keyboard (Enter or Space
 * on the ⋯ button) has no pointer: it reports 0,0, which put the menu in the
 * top-left corner of the window. With no pointer position the menu hangs off
 * the control that was activated instead.
 */
const menuAnchor = (e: MouseEvent): MenuAnchor => {
  const fromKeyboard = (e.type === 'click' && e.detail === 0) || (!e.clientX && !e.clientY)
  const from = e.currentTarget instanceof HTMLElement ? e.currentTarget.getBoundingClientRect() : null
  if (!fromKeyboard || !from) return e
  return {
    clientX: from.left,
    clientY: from.bottom,
    preventDefault: () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  }
}

const rowMenu = (e: MouseEvent, t: LibTrack, i: number): void => {
  const anchor = menuAnchor(e)
  // In a channel the menu leads with the channel, and "just for me" says
  // what it costs: it goes through playFrom, which asks before leaving.
  if (live.value) {
    const ch = live.value
    const others = music.channels.filter(c => c.id !== ch.id)
    const items: MenuItem[] = [
      { label: `Add to ${ch.name}`, icon: Radio, onSelect: () => addToChannel(t) },
    ]
    if (others.length) {
      items.push({
        label: 'Add to another channel',
        submenu: others.map(c => ({ label: c.name, onSelect: () => shareToChannel(c.id, t.id) })),
      })
    }
    items.push(
      { sep: true },
      { label: 'Play just for me', icon: Play, onSelect: () => { void playFrom(shown.value, i, viewContext.value) } },
      { label: 'Add to your own queue', icon: ListEnd, onSelect: () => addToQueue(t) },
      ...menuTail(t, i),
    )
    openMenu(anchor, items)
    return
  }
  const items: MenuItem[] = [
    { label: isPlayingRow(t, i) && !player.paused ? 'Pause' : 'Play', icon: Play, onSelect: () => playRow(i) },
    { label: 'Play next', icon: ListStart, onSelect: () => playNext(t) },
    { label: 'Add to queue', icon: ListEnd, onSelect: () => addToQueue(t) },
  ]
  /*
   * Straight to the call, without playing it here first.
   *
   * The rail's send button sends whatever is playing, and playing a preview
   * takes your ear off the channel you are in — so sharing the next song
   * meant leaving the room to pick it. From here it goes in front of
   * everyone and you stay where you are.
   */
  if (inCallWithMusic.value) {
    items.push({ sep: true }, music.channels.length
      ? {
          label: 'Play in the call', icon: Radio,
          submenu: music.channels.map(c => ({ label: c.name, onSelect: () => shareToChannel(c.id, t.id) })),
        }
      : {
          label: 'Start a music channel with this', icon: Radio,
          onSelect: () => createMusicChannel(defaultChannelName(), { trackId: t.id }),
        })
  }
  items.push(...menuTail(t, i))
  openMenu(anchor, items)
}

/*
 * Tuned into a channel? Then the bar is the channel.
 *
 * You hear one thing at a time, and the bar used to show your preview no
 * matter what: listening to the room, you opened this and saw an idle 0:00
 * player labelled "Only you" while somebody else's song played. The bar is
 * what you are hearing, so it follows your ear.
 */
const live = computed(() => musicChannel.value)
const liveAt = computed(() => channelElapsed(live.value, musicNow.value) ?? 0)

/** Said in the banner for a moment after something is added. */
const notice = ref('')
let noticeT: ReturnType<typeof setTimeout> | null = null
const say = (m: string): void => {
  notice.value = m
  if (noticeT) clearTimeout(noticeT)
  noticeT = setTimeout(() => { notice.value = '' }, 3000)
}
onBeforeUnmount(() => { if (noticeT) clearTimeout(noticeT) })

/** In a channel, a song goes to the channel. You stay where you are. */
const addToChannel = (t: LibTrack): void => {
  if (!live.value) return
  queueMusic(live.value.id, { trackId: t.id })
  say(`Added “${t.title}” to ${live.value.name}`)
}

/**
 * Moving a shared song.
 *
 * It moves for everyone, so it is sent when you let go rather than on every
 * pixel of a drag — each send restarts the song on the service. While you
 * drag, the thumb and the time follow your hand, not the clock.
 */
const liveDrag = ref<number | null>(null)
const commitLiveSeek = (e: Event): void => {
  const v = Number((e.target as HTMLInputElement).value)
  liveDrag.value = null
  if (live.value?.now) seekMusic(live.value.id, v)
}

/** One slider, whichever ear: the channel has its own gain, apart from the preview's. */
const shownVol = computed(() => (live.value ? music.volume : player.volume))
const setVol = (e: Event): void => {
  const v = Number((e.target as HTMLInputElement).value)
  if (live.value) music.volume = v
  else setVolume(v)
}
const onSeek = (e: Event): void => seek(Number((e.target as HTMLInputElement).value))
const volIcon = computed(() => (!live.value && player.muted) || shownVol.value === 0 ? VolumeX
  : shownVol.value < 0.5 ? Volume1 : Volume2)

// ── art-derived header ──────────────────────────────────────────────────────
const theme = ref<CoverTheme | null>(null)
/*
 * Two different questions, so two answers.
 *
 * The COLOUR is what you are hearing: the channel's song when you are tuned
 * in, your preview otherwise, and the list's own art only before anything
 * has started. It used to theme from the first track in the list, which
 * had nothing to do with what was playing.
 *
 * The PICTURE is the list. It used to be the same value, so the cover of
 * "All tracks" became whatever record was playing — and someone with an
 * empty library, tuned into a friend's channel, saw that friend's album
 * art sitting over "Nothing yet" as if it were theirs.
 */
/** Up to four different covers from the list, in list order. */
const listArts = computed<string[]>(() => {
  const seen = new Set<string>()
  for (const t of shown.value) {
    if (t.cover && !seen.has(t.cover)) seen.add(t.cover)
    if (seen.size === 4) break
  }
  return [...seen]
})
/** Up to four songs with a picture, for the header: a saved private music db song's is fetched, so it is the song that is passed, not an address. */
const artTracks = computed<LibTrack[]>(() => {
  const seen = new Set<string>()
  const out: LibTrack[] = []
  for (const t of shown.value) {
    const key = t.cover ?? t.coverPath
    if (!key || seen.has(key)) continue
    seen.add(key); out.push(t)
    if (out.length === 4) break
  }
  return out
})
/** The line under the song in the queue drawer's Now playing. */
const fromLine = (artist: string | null | undefined): string =>
  `${artist || 'Unknown artist'} · ${queue.fromManual ? 'from your queue' : `from ${queue.context?.label ?? 'your music'}`}`
const themeArt = computed<string | null>(() =>
  live.value?.now?.cover ?? player.current?.cover ?? listArts.value[0] ?? null)
watch(themeArt, async (src) => { theme.value = await coverTheme(src) }, { immediate: true })

/*
 * No variables at all when the setting says accent: every rule that reads
 * `var(--art-accent, …)` already names the theme accent as its fallback, so
 * leaving them unset is the switch. One place decides, nothing downstream
 * has to ask.
 */
const headerStyle = computed(() => (theme.value && appearance.musicColour === 'artwork')
  ? {
      '--art-wash': theme.value.wash,
      '--art-accent': theme.value.accent,
      '--art-on-accent': theme.value.onAccent,
    }
  : {})

/**
 * How full the library looks.
 *
 * Two megabytes of two gigabytes is scaleX(0.00097), which paints nothing —
 * so a library with music in it showed the same empty bar as one without.
 * A floor of 1.5% is a sliver rather than a lie: it says "something", which
 * is the true answer, and the text beside it carries the real figure.
 */
const usedFraction = computed(() => {
  const cap = library.caps?.bytesPerMember
  if (!cap || !library.usage.bytes) return 0
  return Math.min(1, Math.max(0.015, library.usage.bytes / cap))
})

/**
 * The big button plays the list, and pauses it when it is already playing.
 *
 * It used to always start the first track, which while that track was
 * playing meant pressing a button labelled Play and hearing the music stop.
 */
const thisListLoaded = computed(() => !!queue.current && queue.context?.key === viewContext.value.key)
const listPlaying = computed(() => thisListLoaded.value && !player.paused)

/*
 * The list's own Play and Shuffle mean "play this list for me", in a
 * channel too — so they go to playFrom, which asks before leaving, and not
 * through playRow, which in a channel means "add this song to the room".
 * Going through playRow quietly queued the first song for everyone.
 */
const playThisList = (): void => {
  // Already this list: the button is play/pause for it.
  if (thisListLoaded.value) { void toggle(); return }
  const n = shown.value.length
  if (!n) return
  void playFrom(shown.value, player.shuffle ? Math.floor(Math.random() * n) : 0, viewContext.value)
}

/**
 * Shuffle play: turn shuffle on and start somewhere random.
 *
 * It used to play one random song with shuffle still off, so the song after
 * it was simply the next one in the list — a shuffle button that shuffled
 * exactly once.
 */
const shufflePlay = async (): Promise<void> => {
  const n = shown.value.length
  if (!n) return
  // Asked before shuffle is switched on, so "Stay" leaves that alone too.
  // A yes leaves the channel, and playFrom then has nothing to ask.
  if (!(await okToPlaySolo(heading.value))) return
  setShuffleOn()
  void playFrom(shown.value, Math.floor(Math.random() * n), viewContext.value)
}

// ── the centre pane's identity ──────────────────────────────────────────────
const heading = computed(() => liked.value ? 'Liked songs' : (library.open?.name ?? 'All tracks'))
const kindLabel = computed(() => library.open ? 'Playlist' : 'Library')
const subtitle = computed(() => {
  const list = shown.value
  if (liked.value && !likedReady.value) return ''
  if (!list.length) return library.open ? 'Nothing in here yet' : liked.value ? 'Nothing liked yet' : 'Nothing yet'
  // A song that never said how long it is adds nothing: the total is of the ones that did.
  const known = list.filter(t => !!lengthText(t.durationSec))
  const total = known.length ? ` · ${totalTime(known)}` : ''
  return `${list.length} ${list.length === 1 ? 'track' : 'tracks'}${total}`
})

// ── actions ─────────────────────────────────────────────────────────────────
const pickFile = (): void => fileInput.value?.click()

/** Every file chosen goes into the upload queue, which sends them one by one. */
const onFile = (e: Event): void => {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''              // so the same files can be chosen twice
  enqueueUploads(files)
}

/** Files dragged anywhere onto the player join the same queue. One let go
 *  of beside it, on the backdrop, is refused at the window while this is open
 *  — the browser would otherwise open the file in place of the app. */
const { dropping, onDragEnter, onDragOver, onDragLeave, onDrop } = useFileDrop(enqueueUploads)
let unguardDrops: (() => void) | null = null

const submitLink = async (): Promise<void> => {
  const u = linkUrl.value.trim()
  if (!u) return
  const got = await importTrack(u)
  if (got) { linkUrl.value = ''; adding.value = '' }
}

const submitList = async (): Promise<void> => {
  const n = newListName.value.trim()
  if (!n) return
  const made = await createPlaylist(n)
  if (made) { newListName.value = ''; namingList.value = false }
}

/** Debounced, because this is a server query on every keystroke otherwise. */
let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(search, (q) => {
  if (library.open || liked.value) return   // search is over the library, not a list
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadFor(q), 220)
})

/**
 * Deleting one song: from the library, then — once it is really gone — from
 * your queue, and out of the player if it was the one playing. Every delete
 * comes through here, the row's own and each one of a bulk delete, so a song
 * that is playing or queued lets go the same way whichever it was. A delete
 * that failed leaves the queue alone: the song is still yours.
 */
const deleteOne = async (t: LibTrack, opts: Quiet = {}): Promise<Refused | null> => {
  const failed = await deleteTrack(t.id, opts)
  if (!failed) forget(t.id)
  return failed
}

const removeHere = async (t: LibTrack, index: number): Promise<void> => {
  // Not while a bulk removal runs: it removes by the places it was confirmed
  // with, and taking any row out now would move the ones it has still to take.
  if (bulk.total) return
  // Inside a playlist the X means "take it out of this list". In the library
  // it means "delete it". Same glyph, genuinely different acts, so they are
  // labelled differently and the destructive one is styled as such.
  if (library.open) await removeFromPlaylist(library.open.id, index)
  else await deleteOne(t)
}

// ── picking several ─────────────────────────────────────────────────────────
/*
 * Select, then queue them or remove them.
 *
 * Select in the header turns it on; so does a Shift or Ctrl/Cmd click on a
 * row, and on a phone a long press, which puts that row in. Rows then carry a
 * checkbox and a click picks; Escape or Cancel turns it off. The bar at the
 * bottom of the pane holds the count and the acts.
 *
 * The selection is only ever what is on screen. A new search, or a row that
 * went away, drops the rows you can no longer see — so a bulk delete can never
 * take something you had stopped looking at.
 */
const selecting = ref(false)
const sel = ref<Sel.Selection>(Sel.createSelection())

/**
 * A row's identity in the selection. In the library a song is one row, so its
 * id will do. A playlist can hold a song twice, and removal there is by place,
 * so a playlist row is its place AND its song: a row that moves stops matching,
 * and is dropped rather than mistaken for whatever moved into its place.
 */
const rowKey = (t: LibTrack, i: number): string => library.open ? `${i}:${t.id}` : t.id
const rowKeys = computed(() => shown.value.map(rowKey))

/**
 * A row that leaves the list (a heart taken off in Liked) takes the keyboard
 * with it: focus goes to the same control on the row that took its place.
 */
watch(() => shown.value.map(rowKey), (now, before) => {
  const focused = document.activeElement as HTMLElement | null
  const row = focused?.closest<HTMLElement>('.mm-row')
  if (!row || !row.contains(focused)) return
  const at = [...row.parentElement!.querySelectorAll('.mm-row')].indexOf(row)
  const key = before[at]
  if (key === undefined || now.includes(key)) return
  const control = focused!.closest('.mm-heart') ? '.mm-heart' : focused!.closest('.mm-num, .mm-check') ? '.mm-num, .mm-check' : 'button'
  const nextKey = now[Math.min(at, now.length - 1)]
  void nextTick(() => {
    const rows = [...(mainEl.value?.querySelectorAll<HTMLElement>('.mm-row') ?? [])]
    const target = rows[Math.min(at, rows.length - 1)] ?? null
    const el = target?.querySelector<HTMLElement>(control) ?? target
    if (nextKey !== undefined && el) el.focus()
    else (mainEl.value?.closest('[role="dialog"]') as HTMLElement | null)?.focus()
  })
})
const isPicked = (t: LibTrack, i: number): boolean => sel.value.ids.has(rowKey(t, i))

/** The picked rows, in the order the list shows them: the order they are queued in. */
const picked = computed(() =>
  shown.value
    .map((t, i) => ({ t, i, key: rowKey(t, i) }))
    .filter(r => sel.value.ids.has(r.key)))
type PickedRow = (typeof picked.value)[number]

/**
 * A removal under way, read by the bar as its progress. While it runs the
 * selection is the one it was confirmed for: rows cannot be picked, and the
 * rows' own changes (each song leaving) do not trim it until it ends.
 * `waiting`: the app-wide limit answered 429, and the run is waiting it out
 * before the same song again.
 */
const bulk = reactive({ verb: 'Deleting', done: 0, total: 0, stop: false, waiting: false })
/** Stops the run in hand — at once, if it is waiting out the limit. */
let bulkStop: AbortController | null = null
/** The room has closed. A run in hand stops after its current song and then does nothing. */
let disposed = false
const selBar = ref<InstanceType<typeof LibrarySelectionBar> | null>(null)
/** Why a row did not go, by row key. It stays picked and says this under its name. */
const failures = ref(new Map<string, string>())
/** After a run that left something behind: what, said on the bar. */
const failNote = ref('')
const confirming = ref(false)
/** Said aloud once the bar has gone, which it does when everything went. */
const libSaid = ref('')
const sayInLibrary = (message: string): void => {
  libSaid.value = ''
  void nextTick(() => { libSaid.value = message })
}

/**
 * Leaving takes the bar and the checkboxes away. If the keyboard was on one of
 * them it would fall to the page, so it goes back to Select, where picking
 * started.
 */
const selectBtn = ref<HTMLButtonElement | null>(null)
const leaveSelection = (): void => {
  const focused = document.activeElement as HTMLElement | null
  const lost = !focused || focused === document.body || !!focused.closest('.lsb, .mm-check')
  if (lost) void nextTick(() => (selectBtn.value ?? mainEl.value?.closest<HTMLElement>('[role="dialog"]'))?.focus())
  selecting.value = false
  sel.value = Sel.clear(sel.value)
  failures.value = new Map()
  failNote.value = ''
  confirming.value = false
}
/** Cancel, Escape and the Select button again. In a run it stops after the song in hand. */
const cancelSelection = (): void => {
  if (bulk.total) { bulk.stop = true; bulkStop?.abort(); return }
  leaveSelection()
}
/** Select all, and Clear: what is on screen, never what a search has hidden. */
const pickAll = (): void => {
  if (bulk.total) return
  sel.value = Sel.selectAll(sel.value, rowKeys.value)
  failNote.value = ''
}
const pickNone = (): void => {
  if (bulk.total) return
  sel.value = Sel.clear(sel.value)
  failNote.value = ''
}
/** Ctrl or Cmd + A while picking, anywhere but in a text field (there it selects the text). */
const onSelectKey = (e: KeyboardEvent): void => {
  if (!selecting.value || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return
  if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return
  e.preventDefault()
  pickAll()
}
const toggleSelecting = (): void => {
  if (selecting.value) cancelSelection()
  else selecting.value = true
}

/** A click, or Space on a row's checkbox. Shift spans from the last row clicked. */
const pickRow = (e: MouseEvent, i: number): void => {
  const t = shown.value[i]
  if (!t || bulk.total) return
  const key = rowKey(t, i)
  selecting.value = true
  sel.value = e.shiftKey ? Sel.range(sel.value, rowKeys.value, key) : Sel.toggle(sel.value, key)
  if (!sel.value.ids.has(key)) failures.value.delete(key)
  failNote.value = ''
}

/** A long press on a phone: "this one", into the selection, which it turns on. */
const holdToSelect = (i: number): void => {
  const t = shown.value[i]
  if (!t || bulk.total) return
  selecting.value = true
  sel.value = Sel.select(sel.value, rowKey(t, i))
  failNote.value = ''
}

/**
 * Right-click, or a long press — useLongPress turns a held finger into this
 * same event. On a phone the hold picks the row instead of opening its menu:
 * the ⋯ button on every phone row already opens that menu with one tap, and a
 * hold is the gesture people know for "select this" in a list. Everywhere
 * else it is the menu, as it always was.
 */
const onRowContext = (e: MouseEvent, t: LibTrack, i: number): void => {
  if (noPushToTalkKey.value) { holdToSelect(i); return }
  rowMenu(e, t, i)
}

/**
 * ModalBase asks its guard with no event, so whether Escape is a held key is
 * noted here, on the way down and before the dialog hears it.
 */
let escapeRepeat = false
const noteEscape = (e: KeyboardEvent): void => { if (e.key === 'Escape') escapeRepeat = e.repeat }
onMounted(() => window.addEventListener('keydown', noteEscape, true))
onBeforeUnmount(() => window.removeEventListener('keydown', noteEscape, true))

/**
 * Escape while picking steps out of picking and leaves the room open.
 *
 * ModalBase answers Escape for the whole dialog, and a click on a row leaves
 * focus on its sheet rather than on anything of ours, so a listener down here
 * never heard it and the room closed. ModalBase asks this first instead. An
 * open confirmation or row menu keeps its own Escape.
 */
const escapeSelection = (): boolean => {
  const repeat = escapeRepeat
  escapeRepeat = false
  // The Search page answers first: text in its field clears, and the next Escape is the room's.
  if (!confirming.value && !menu.open) {
    const step = roomEscapeStep({ searching: searching.value, hasText: searchEl.value?.hasText?.() ?? false, repeat, running: !!bulk.total })
    if (step === 'hold') return true
    if (step === 'clear') { searchEl.value?.clear?.(); return true }
    if (step === 'back') { searching.value = false; void nextTick(() => selBar.value?.focusCancel()); return true }
  }
  // Picking in the queue drawer is the innermost layer when the drawer is open.
  if (qSelecting.value && !menu.open) { leaveQSelection(); return true }
  if (!selecting.value || confirming.value || menu.open) return false
  // A run already told to stop: the next Escape (Android's back sends them
  // until the room is gone) is for the room.
  if (bulk.total && bulk.stop) return false
  cancelSelection()
  return true
}

watch(rowKeys, (keys) => { if (!bulk.total) sel.value = Sel.retainVisible(sel.value, keys) })
/** Which list is on screen. A selection belongs to one of them, and a delete cannot be undone. */
const viewKey = computed(() =>
  searching.value ? 'search' : liked.value ? 'liked' : library.open ? `playlist:${library.open.id}` : 'library')
// Another list is another selection. Mid-run the bar stays, to finish saying how it went.
watch(viewKey, () => { if (!bulk.total) leaveSelection() })

const songs = (n: number): string => `${n} ${n === 1 ? 'song' : 'songs'}`

/**
 * Add: to your own queue, in list order — or, while you are listening to a
 * channel, to the channel's, the way a click on a row already does.
 *
 * A channel's queue takes songs one at a time (it allows ten a minute and
 * holds fifty), so that is how they go: each waits for its answer, the first
 * refusal ends the run, and what was not taken stays picked.
 */
const queuePicked = (): void => {
  const rows = picked.value
  if (!rows.length || bulk.total) return
  const ch = live.value
  if (ch) { void queuePickedToChannel(ch, rows); return }
  addAllToQueue(rows.map(r => r.t))
  const message = `Added ${songs(rows.length)} to your queue`
  leaveSelection()
  if (live.value) say(message)
  else sayInLibrary(message)
}

const queuePickedToChannel = async (ch: { id: string; name: string }, rows: PickedRow[]): Promise<void> => {
  const startedIn = viewKey.value
  failures.value = new Map()
  failNote.value = ''
  Object.assign(bulk, { verb: 'Adding', done: 0, total: rows.length, stop: false, waiting: false })
  const stop = new AbortController()
  bulkStop = stop
  void nextTick(() => selBar.value?.focusCancel())
  const out = await runChannelBatch(rows, r => queueToChannel({
    channelId: ch.id, source: { trackId: r.t.id }, me: me.value,
    want: wantOf({ source: 'library', id: r.t.id, coverPath: r.t.coverPath ?? null }),
  }), { signal: stop.signal, onSent: n => { bulk.done = n } })
  if (bulkStop === stop) bulkStop = null
  if (disposed) return
  Object.assign(bulk, { done: 0, total: 0, stop: false, waiting: false })
  // The reason is said on the bar; the room's own error line need not say it again.
  if (out.reason) clearMusicError()
  if (viewKey.value !== startedIn) { leaveSelection(); return }
  const message = channelBatchText({ sent: out.sent.length, total: rows.length, channel: ch.name, reason: out.reason })
  if (!out.left.length) {
    leaveSelection()
    say(message)
    sayInLibrary(message)
    return
  }
  sel.value = Sel.retainVisible({ ids: new Set(out.left.map(r => r.key)), anchor: null }, rowKeys.value)
  failNote.value = message
}

/** The question, asked once, naming how many. It follows the view, as the bar does. */
const confirmCopy = computed(() => {
  const n = picked.value.length
  if (library.open) {
    return {
      title: `Remove ${n} ${n === 1 ? 'song' : 'songs'} from ${library.open.name}?`,
      message: 'They stay in your library.',
      confirmLabel: 'Remove',
    }
  }
  return {
    title: `Delete ${n} ${n === 1 ? 'song' : 'songs'}?`,
    message: "This can't be undone.",
    confirmLabel: 'Delete',
  }
})
const askToRemovePicked = (): void => {
  if (!picked.value.length || bulk.total) return
  confirming.value = true
}

/**
 * Delete, or Remove from playlist, once confirmed: one song at a time through
 * the same call a row's own ✕ makes, with the bar counting.
 *
 * In a playlist that is removal by place, highest place first — taking a row
 * out moves up every row after it, and none of those is still to come — and
 * the library keeps the songs. Anywhere else it is a delete, through deleteOne,
 * so a song that is playing or queued leaves the queue as a single delete
 * makes it.
 *
 * Whatever did not go stays picked: a failure with its reason under its name,
 * and after Cancel the songs not reached yet.
 */
const removePicked = async (): Promise<void> => {
  confirming.value = false
  const rows = picked.value
  if (!rows.length || bulk.total) return
  const list = library.open
  const startedIn = viewKey.value
  failures.value = new Map()
  failNote.value = ''
  Object.assign(bulk, { verb: list ? 'Removing' : 'Deleting', done: 0, total: rows.length, stop: false, waiting: false })
  const stop = new AbortController()
  bulkStop = stop
  // The confirmation gives focus back to Delete, which this has just turned off.
  void nextTick(() => selBar.value?.focusCancel())

  const order = list ? [...rows].sort((a, b) => b.i - a.i) : rows
  const kept: PickedRow[] = []
  const why = new Map<PickedRow, string>()
  const removedAt: number[] = []
  // One song at a time. A 429 is the app-wide limit, not the song: the bar
  // says so, the run waits as long as it was told, then the same song again.
  const at = await runBulk(order, r => list
    ? removeFromPlaylist(list.id, r.i, { quiet: true, reload: false })
    : deleteOne(r.t, { quiet: true }), {
    signal: stop.signal,
    settled: (r, failed) => {
      if (failed) { kept.push(r); why.set(r, failed) } else removedAt.push(r.i)
      bulk.done++
    },
    waiting: (until) => { bulk.waiting = until !== null },
  })
  if (bulkStop === stop) bulkStop = null
  // Highest place first kept every place right without reading the list
  // back; now it is read back once, for the rows the run leaves picked.
  if (list && removedAt.length && library.open?.id === list.id) await openPlaylist(list.id)
  // The room closed under it: it stopped at the song in hand, and has no rows to tell.
  if (disposed) return
  kept.push(...order.slice(at))
  const stopped = at < order.length
  Object.assign(bulk, { done: 0, total: 0, stop: false, waiting: false })

  // Somewhere else by now: nothing here is what was picked.
  if (viewKey.value !== startedIn) { leaveSelection(); return }

  const verbed = list ? 'Removed' : 'Deleted'
  if (!kept.length) {
    leaveSelection()
    sayInLibrary(list ? `${verbed} ${songs(rows.length)} from ${list.name}` : `${verbed} ${songs(rows.length)}`)
    return
  }
  /** Where a kept row is now. In a playlist, one place up for every row taken out above it. */
  const keyNow = (r: PickedRow): string => list
    ? `${r.i - removedAt.filter(j => j < r.i).length}:${r.t.id}`
    : r.key
  sel.value = Sel.retainVisible({ ids: new Set(kept.map(keyNow)), anchor: null }, rowKeys.value)
  for (const [r, reason] of why) {
    if (sel.value.ids.has(keyNow(r))) failures.value.set(keyNow(r), reason)
  }
  // A search changed under the run and none of what is left is on screen.
  if (!sel.value.ids.size) {
    leaveSelection()
    sayInLibrary(`${verbed} ${removedAt.length} of ${rows.length}`)
    return
  }
  const left = `${sel.value.ids.size} not ${list ? 'removed' : 'deleted'} — still selected.`
  failNote.value = `${stopped ? 'Stopped. ' : ''}${verbed} ${removedAt.length} of ${rows.length}. ${left}`
}

/**
 * Is there more of the playlist strip than fits?
 *
 * On a phone the playlists scroll sideways, and a scrolling row with no
 * scrollbar is a row nobody knows scrolls. The strip fades out on whichever
 * side still has chips past the edge, so the cut-off chip reads as "more this
 * way" rather than as a mistake. Measured, not guessed: with two playlists
 * that fit there is nothing to hint at and no fade is drawn.
 */
const listsEl = ref<HTMLElement | null>(null)
const edge = ref({ l: false, r: false })
const measureEdges = (): void => {
  const el = listsEl.value
  if (!el) return
  const l = el.scrollLeft > 4
  const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
  if (l !== edge.value.l || r !== edge.value.r) edge.value = { l, r }
}
let listsWatch: ResizeObserver | null = null
watch(() => library.playlists.length, () => { void nextTick(measureEdges) })
// Opening a playlist from anywhere else should leave its chip in view.
watch(() => library.open?.id, () => {
  void nextTick(() => {
    listsEl.value?.querySelector<HTMLElement>('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  })
})

onMounted(async () => {
  unguardDrops = guardWindowDrops()
  if (listsEl.value && typeof ResizeObserver !== 'undefined') {
    listsWatch = new ResizeObserver(measureEdges)
    listsWatch.observe(listsEl.value)
  }
  void nextTick(measureEdges)
  await Promise.all([loadFor(''), loadPlaylists()])
})
// The player keeps going when this closes — that is the point of it living
// elsewhere — so only this component's own timer, observer and window
// listeners are cleaned up here.
onBeforeUnmount(() => {
  disposed = true
  bulk.stop = true
  bulkStop?.abort()
  if (searchTimer) clearTimeout(searchTimer)
  // A search's answer must not stay behind as "the library": the card reads hearts from it.
  scope.leave()
  listsWatch?.disconnect()
  unguardDrops?.()
  unguardDrops = null
})

/** How far through, 0–100, for the phone's seek bar to paint its own fill. */
const pct = (at: number, dur: number | null | undefined): number =>
  dur ? Math.max(0, Math.min(100, (at / dur) * 100)) : 0
</script>

<template>
  <ModalBase width="1240px" title="Music" :escape-guard="escapeSelection" @close="emit('close')">
    <div class="mm-shell" :style="headerStyle">
    <!-- Over the header rather than in a bar of its own: the art is the
         header, and a title strip above it would push the thing this modal
         is actually about down the screen. -->
    <button class="mm-x" aria-label="Close" @click="dismiss">
      <X :size="16" :stroke-width="2.25" />
    </button>
    <div
      class="mm"
      @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    >
      <!-- ── left: what you own ──────────────────────────────────────── -->
      <aside class="mm-rail">
        <div class="mm-search" :class="{ off: searching }">
          <Search :size="14" :stroke-width="2.25" />
          <input
            v-model="search" class="mm-search-in" type="search"
            placeholder="Search your music" aria-label="Search your music"
            :disabled="!!library.open || liked"
          />
        </div>

        <div ref="listsEl" class="mm-strip" :class="{ 'fade-l': edge.l, 'fade-r': edge.r }" @scroll.passive="measureEdges">
        <div class="mm-views">
          <!-- Search for songs to add: the catalogue and your own, on a page of its own. -->
          <button class="mm-nav" :class="{ on: searching }" :aria-current="searching ? 'true' : undefined" @click="openSearch">
            <Search :size="15" :stroke-width="2.25" />
            <span>Search</span>
          </button>
          <button class="mm-nav" :class="{ on: !library.open && !liked && !searching }" @click="showAll">
            <ListMusic :size="15" :stroke-width="2.25" />
            <span>All tracks</span>
            <span class="mm-count">{{ library.usage.tracks }}</span>
          </button>
          <!-- A filter over your library, not a playlist: the songs with a heart, the last one given first. -->
          <button class="mm-nav" :class="{ on: liked && !searching }" :aria-current="liked && !searching ? 'true' : undefined" @click="showLiked">
            <Heart :size="15" :stroke-width="2.25" />
            <span>Liked songs</span>
          </button>
        </div>
        <div v-if="!narrow" class="mm-railhead">
          <span>Playlists</span>
          <button type="button" class="mm-mini" aria-label="New playlist" @click="startNaming">
            <Plus :size="13" :stroke-width="2.5" />
          </button>
        </div>
        <form v-if="namingList && !narrow" class="mm-newlist" @submit.prevent="submitList">
          <input
            ref="nameEl" v-model="newListName" class="mm-in" maxlength="64"
            placeholder="Playlist name" aria-label="Playlist name"
          />
          <div class="mm-newlist-acts">
            <button type="button" class="mm-flat" @click="namingList = false; newListName = ''">Cancel</button>
            <button type="submit" class="mm-go" :disabled="!newListName.trim()">Create</button>
          </div>
        </form>
        <ul class="mm-lists">
          <li v-for="p in library.playlists" :key="p.id">
            <button class="mm-nav" :class="{ on: library.open?.id === p.id && !searching }" @click="openList(p.id)">
              <Music2 :size="15" :stroke-width="2.25" />
              <span class="mm-ellip">{{ p.name }}</span>
              <span class="mm-count">{{ p.count }}</span>
            </button>
          </li>
        </ul>
        </div>
        <!-- Phone only: beside the strip, not in it, so it cannot scroll away. -->
        <button
          v-if="narrow" type="button" class="mm-mini mm-newpin" aria-label="New playlist"
          @click="startNaming"
        >
          <Plus :size="13" :stroke-width="2.5" />
        </button>
        <form v-if="namingList && narrow" class="mm-newlist" @submit.prevent="submitList">
          <input
            ref="nameEl" v-model="newListName" class="mm-in" maxlength="64"
            placeholder="Playlist name" aria-label="Playlist name"
          />
          <div class="mm-newlist-acts">
            <button type="button" class="mm-flat" @click="namingList = false; newListName = ''">Cancel</button>
            <button type="submit" class="mm-go" :disabled="!newListName.trim()">Create</button>
          </div>
        </form>

        <p v-if="!library.playlists.length && !namingList" class="mm-railempty">
          No playlists yet. Make one to group tracks for a mood or a night.
        </p>

        <div class="mm-space">
          <div class="mm-bar" role="img"
               :aria-label="`${megabytes(library.usage.bytes)} of ${library.caps ? megabytes(library.caps.bytesPerMember) : ''} used`">
            <span :style="{ transform: `scaleX(${usedFraction})` }" />
          </div>
          <span class="mm-spacetext">
            {{ megabytes(library.usage.bytes) }}<template v-if="library.caps"> of {{ megabytes(library.caps.bytesPerMember) }}</template>
          </span>
        </div>
      </aside>

      <!-- ── centre: the record you are looking at ───────────────────── -->
      <Transition :css="false" @enter="pageEnter" @leave="pageLeave">
      <section v-if="searching" key="search" class="mm-main mm-searchpage" aria-label="Search">
        <MusicSearch
          ref="searchEl" mode="library" :channel-id="searchChannelId" autofocus
          @close="searching = false"
        />
      </section>
      <section v-else key="library" ref="mainEl" class="mm-main" :class="{ 'queue-open': showQueue, dropping }" @keydown="onSelectKey">
        <!-- The queue, over the centre pane rather than beside it: three
             columns is already the most this modal can hold, and what plays
             next is a question you ask occasionally, not a thing to watch. -->
        <section v-if="showQueue" class="mm-queue" aria-label="Queue" @keydown="onQueueKey">
          <header class="mm-qhead">
            <span class="mm-qtitle">Queue</span>
            <button class="mm-icon" aria-label="Close the queue" @click="showQueue = false">
              <X :size="14" :stroke-width="2.25" />
            </button>
          </header>
          <!-- Where a moved song went, for a screen reader. Here for as long
               as the drawer is open: a region that arrives with its message
               is often not read at all. -->
          <p class="mm-sr" role="status" aria-live="polite">{{ qSaid }}</p>

          <template v-if="queue.current">
            <span class="mm-qlabel">Now playing</span>
            <div class="mm-qrow now" data-pingpong>
              <span class="mm-qjump" role="presentation">
                <TrackThumb :track="queue.current" />
                <span class="mm-names">
                  <PingPongText class="mm-name" :text="queue.current.title" />
                  <PingPongText class="mm-artist" :text="fromLine(queue.current.artist)" />
                </span>
              </span>
            </div>
          </template>

          <!-- What you asked for, before the list carries on. -->
          <template v-if="queueView.manual.length">
            <div class="mm-qlabel row">
              <span>Next in queue</span>
              <span class="mm-qacts">
                <button
                  ref="qSelectBtn" v-press="0.97" type="button" class="mm-qclear" :class="{ on: qSelecting }"
                  :aria-pressed="qSelecting" @click="toggleQSelecting"
                >Select</button>
                <button class="mm-qclear" @click="clearQueue">Clear</button>
              </span>
            </div>
            <!-- Yours to rearrange: the handle that opens each row picks the
                 song up. Only here — the song playing has already left the
                 queue, and what follows is the playlist's order — and only
                 once there are two songs: one song has nowhere to go. -->
            <span v-if="queueView.manual.length > 1" id="mm-qgrip-how" class="mm-sr">Drag, or press the up and down arrow keys, to change when it plays.</span>
            <ol ref="qList" class="mm-qlist" :class="{ sorting: !!qHeld, settling: qHeld?.phase === 'settle' }">
              <li
                v-for="(t, i) in queueView.manual" :key="qKeys[i]" class="mm-qrow" data-pingpong
                :class="{ held: qHeld?.index === i, lifted: qHeld?.index === i && qHeld?.phase === 'drag', picked: qIsPicked(i) }"
              >
                <button
                  v-if="queueView.manual.length > 1" v-show="!qSelecting"
                  type="button" class="mm-qgrip" data-qgrip data-no-longpress
                  :aria-label="`Move ${t.title}`" aria-describedby="mm-qgrip-how"
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  @pointerdown="onGripDown($event, i)" @pointermove="onGripMove" @pointerup="onGripUp"
                  @pointercancel="onGripCancel" @lostpointercapture="onGripCancel"
                  @keydown="onGripKey($event, i)" @contextmenu.prevent.stop
                >
                  <GripVertical :size="14" :stroke-width="2.25" aria-hidden="true" />
                </button>
                <!-- Picking: the checkbox takes the grip's place, so the row holds still. -->
                <button
                  v-if="qSelecting" type="button" class="mm-check mm-qcheck" role="checkbox"
                  :aria-checked="qIsPicked(i)" :aria-label="`Select ${t.title}`" @click="qPick($event, i)"
                >
                  <span class="mm-box" aria-hidden="true"><Check v-if="qIsPicked(i)" :size="12" :stroke-width="3" /></span>
                </button>
                <button class="mm-qjump" :aria-label="'Play ' + t.title" @click="qSelecting ? qPick($event, i) : jumpTo({ kind: 'manual', index: i })">
                  <TrackThumb :track="t" />
                  <span class="mm-names">
                    <PingPongText class="mm-name" :text="t.title" />
                    <PingPongText class="mm-artist" :text="t.artist || 'Unknown artist'" />
                  </span>
                  <span class="mm-dim">{{ lengthText(t.durationSec) }}</span>
                </button>
                <button v-if="!qSelecting" class="mm-icon" :aria-label="'Remove ' + t.title + ' from the queue'" @click="removeFromQueue(i)">
                  <X :size="13" :stroke-width="2.25" />
                </button>
              </li>
            </ol>
          </template>

          <!-- The rest of the list, in the order it will actually play —
               shuffled or not, that order was decided when shuffle went on. -->
          <template v-if="queueView.context.length">
            <span class="mm-qlabel">
              Next from {{ queue.context?.label ?? 'your music' }}<template v-if="player.shuffle"> · shuffled</template>
            </span>
            <ol class="mm-qlist">
              <li v-for="row in queueView.context" :key="'c' + row.orderIndex" class="mm-qrow" data-pingpong>
                <button class="mm-qjump" :aria-label="'Play ' + row.track.title" @click="jumpTo({ kind: 'context', orderIndex: row.orderIndex })">
                  <TrackThumb :track="row.track" />
                  <span class="mm-names">
                    <PingPongText class="mm-name" :text="row.track.title" />
                    <PingPongText class="mm-artist" :text="row.track.artist || 'Unknown artist'" />
                  </span>
                  <span class="mm-dim">{{ lengthText(row.track.durationSec) }}</span>
                </button>
              </li>
            </ol>
          </template>

          <p v-if="!queue.current" class="mm-qnote">Nothing is playing. Pick a song and the queue fills in.</p>
          <p v-else-if="!queueView.manual.length && !queueView.context.length" class="mm-qnote">
            That is the end of {{ queue.context?.label ?? 'the list' }}.
            {{ player.repeat === 'all' ? 'It starts again from the top.' : 'Turn on repeat to keep it going.' }}
          </p>

          <Transition name="mm-selbar">
            <LibrarySelectionBar
              v-if="qSelecting && queueView.manual.length"
              :count="qSel.ids.size" :total="queueView.manual.length" :in-playlist="true" :show-queue="false"
              remove-label="Remove from queue" :progress="null"
              @remove="removePickedFromQueue" @all="qPickAll" @none="qPickNone" @cancel="leaveQSelection"
            />
          </Transition>
        </section>

        <!-- What changed and how to get out, at the top for as long as it is
             true. Sticky, so scrolling the library never hides which mode a
             click is in. Also the live region that says "added". -->
        <div v-if="live" class="mm-band" role="status" aria-live="polite">
          <span class="mm-banddot" :class="{ still: isPaused(live) }" aria-hidden="true" />
          <span class="mm-bandtext mm-ellip">
            {{ notice || `Listening with ${live.name} — click a song to add it to the channel` }}
          </span>
          <button class="mm-bandleave" @click="listenToMusic(null)">
            <LogOut :size="13" :stroke-width="2.5" /> Leave channel
          </button>
        </div>

        <header class="mm-head" :class="{ themed: !!theme && appearance.musicColour === 'artwork' }">
          <!-- Four covers make a mosaic, the way a list looks like a list
               rather than like one of its albums. Fewer than four, and the
               first one stands for it. -->
          <div class="mm-art" :class="{ empty: !artTracks.length, mosaic: artTracks.length === 4 }">
            <template v-if="artTracks.length">
              <TrackThumb v-for="t in artTracks.length === 4 ? artTracks : artTracks.slice(0, 1)" :key="t.id" bare :size="38" :stroke="1.5" :track="t" />
            </template>
            <Music2 v-else :size="38" :stroke-width="1.5" />
          </div>
          <div class="mm-headtext">
            <span class="mm-kind">{{ kindLabel }}</span>
            <h2 class="mm-title">{{ heading }}</h2>
            <span class="mm-sub">{{ subtitle }}</span>
            <div class="mm-headacts">
              <button
                class="mm-play" :disabled="!shown.length"
                :aria-label="listPlaying ? 'Pause' : 'Play'" @click="playThisList"
              >
                <component :is="listPlaying ? Pause : Play" :size="16" :stroke-width="2.5" />
                <span>{{ listPlaying ? 'Pause' : 'Play' }}</span>
              </button>
              <button
                class="mm-ghost" :disabled="shown.length < 2" v-tip="'Shuffle'"
                aria-label="Shuffle"
                @click="shufflePlay"
              >
                <Shuffle :size="15" :stroke-width="2.25" />
              </button>
              <button class="mm-ghost" v-tip="'Upload a file'" aria-label="Upload a file" @click="pickFile">
                <Upload :size="15" :stroke-width="2.25" />
              </button>
              <button
                class="mm-ghost" :class="{ on: adding === 'link' }" v-tip="'Add from a link'"
                aria-label="Add from a link" @click="adding = adding === 'link' ? '' : 'link'"
              >
                <Link2 :size="15" :stroke-width="2.25" />
              </button>
              <!-- Picking several songs, to queue them or remove them. Pressed
                   while it is on, and pressing it again leaves it, as Cancel
                   on the bar does. -->
              <button
                v-if="shown.length" ref="selectBtn" type="button" class="mm-select" :class="{ on: selecting }"
                :aria-pressed="selecting" @click="toggleSelecting"
              >
                <ListChecks :size="15" :stroke-width="2.25" aria-hidden="true" />
                <span>Select</span>
              </button>
              <button
                v-if="library.open" class="mm-ghost danger" :disabled="!!bulk.total"
                v-tip="'Delete this playlist'" :aria-label="`Delete the playlist ${library.open.name}`"
                @click="deletePlaylist(library.open.id)"
              >
                <Trash2 :size="15" :stroke-width="2.25" />
              </button>
            </div>
          </div>
        </header>

        <form v-if="adding === 'link'" class="mm-link" @submit.prevent="submitLink">
          <input
            v-model="linkUrl" class="mm-in" placeholder="https://…/track.mp3"
            aria-label="Link to an audio file" autofocus
          />
          <!-- Waits for its own import only: files going up never hold a link back. -->
          <button
            type="submit" class="mm-go" :disabled="!linkUrl.trim() || library.importing"
            :aria-busy="library.importing"
          >
            <Loader2 v-if="library.importing" class="mm-spin" :size="13" :stroke-width="2.5" aria-hidden="true" />
            <span :class="{ 'mm-gohide': library.importing }">Add</span>
          </button>
        </form>

        <UploadList />

        <p v-if="library.error && !(liked && likedFailed)" class="mm-err" role="alert">
          {{ library.error }}
          <button class="mm-dismiss" aria-label="Dismiss" @click="clearLibraryError"><X :size="12" /></button>
        </p>

        <!-- The table. Columns earn their place: album is the only one that
             is ever the reason you recognise a track you cannot name. -->
        <div v-if="shown.length" class="mm-table" :class="{ selecting }" role="table">
          <div class="mm-tr mm-th" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Title</span>
            <span role="columnheader" class="mm-colalbum">Album</span>
            <span role="columnheader" class="mm-coltime">Time</span>
            <span role="columnheader" class="mm-sr">Actions</span>
          </div>
          <div
            v-for="(t, i) in shown" :key="rowKey(t, i)"
            class="mm-tr mm-row" :class="{ on: !live && isPlayingRow(t, i), picked: isPicked(t, i) }" role="row" data-pingpong
            @click="onRowClick($event, i)" @mousedown.shift.prevent
            @contextmenu.prevent="onRowContext($event, t, i)"
          >
            <!-- Picking: the number's place becomes the row's checkbox, so
                 the column holds still and Space on it picks. -->
            <button
              v-if="selecting" type="button" class="mm-check" role="checkbox"
              :aria-checked="isPicked(t, i)" :aria-label="`Select ${t.title}`"
              @click="pickRow($event, i)"
            >
              <span class="mm-box" aria-hidden="true">
                <Check v-if="isPicked(t, i)" :size="12" :stroke-width="3" />
              </span>
            </button>
            <button
              v-else
              class="mm-num" :aria-label="live ? `Add ${t.title} to ${live.name}` : `Play ${t.title}`"
              @click="playRow(i)"
            >
              <ListPlus v-if="live" class="mm-numico" :size="13" :stroke-width="2.5" />
              <Loader2 v-else-if="loadingId === t.id" class="mm-numico mm-spin" :size="13" :stroke-width="2.5" />
              <component
                v-else
                :is="isPlayingRow(t, i) && !paused ? Pause : Play"
                class="mm-numico" :size="13" :stroke-width="2.5"
              />
              <span class="mm-numtext">{{ i + 1 }}</span>
            </button>

            <span class="mm-cell" role="cell">
              <TrackThumb :track="t" />
              <span class="mm-names">
                <PingPongText class="mm-name" :text="t.title" />
                <!-- A song a bulk act could not remove says why, where its artist was. -->
                <span v-if="failures.get(rowKey(t, i))" class="mm-rowerr mm-ellip">{{ failures.get(rowKey(t, i)) }}</span>
                <PingPongText v-else class="mm-artist" :text="t.artist || 'Unknown artist'" />
              </span>
              <!-- What the scan said, in one fixed column. Checked files get a
                   quiet green shield, so "scanned" is something you can see
                   rather than the absence of a warning; unchecked ones keep
                   the amber one. -->
              <ShieldCheck
                v-if="t.scan === 'clean'" class="mm-scanned" :size="13" :stroke-width="2.25"
                v-tip="'Scanned for viruses — clean'"
              />
              <ShieldAlert
                v-else-if="t.scan === 'skipped' && t.source !== 'catalog'" class="mm-unscanned" :size="13" :stroke-width="2.25"
                v-tip="'This server has no virus scanner, so this file was converted but not scanned'"
              />
            </span>

            <span class="mm-colalbum mm-ellip mm-dim" role="cell">{{ t.album || '—' }}</span>
            <span class="mm-coltime mm-dim" role="cell">{{ lengthText(t.durationSec) }}</span>

            <span class="mm-acts" role="cell">
              <!-- With the row's actions: on hover and focus, and always when liked. On a phone only when liked: the row menu has the rest. -->
              <HeartButton
                class="mm-heart" :class="{ liked: likedNow(t) }" :liked="likedNow(t)"
                :label="likedNow(t) ? `Remove ${t.title} from Liked songs` : `Add ${t.title} to Liked songs`"
                @toggle="toggleHeart(t)"
              />
              <button
                class="mm-icon" :aria-label="`Add ${t.title} to the queue`"
                v-tip="'Add to queue'" @click="addToQueue(t)"
              >
                <ListPlus :size="14" :stroke-width="2.25" />
              </button>
              <button
                v-if="library.playlists.length && !library.open" type="button"
                class="mm-add" aria-haspopup="menu" :aria-label="`Add ${t.title} to a playlist`"
                v-tip="'Add to playlist'" @click="playlistMenu($event, t)"
              >+</button>
              <button
                class="mm-icon" :class="{ danger: !library.open }"
                :aria-label="library.open ? `Remove ${t.title} from this playlist` : `Delete ${t.title}`"
                v-tip="library.open ? 'Remove from this playlist' : 'Delete from your library'"
                :disabled="!!bulk.total" @click="removeHere(t, i)"
              >
                <component :is="library.open ? X : Trash2" :size="14" :stroke-width="2.25" />
              </button>
              <!-- Phone only. Three small buttons a row do not fit a phone, so
                   they become this one, which opens the same menu a long press
                   does — every action in one 44px target. -->
              <button
                class="mm-more" :aria-label="`More for ${t.title}`" aria-haspopup="menu"
                @click="rowMenu($event, t, i)"
              >
                <Ellipsis :size="18" :stroke-width="2.25" />
              </button>
            </span>
          </div>
        </div>

        <div v-else-if="liked && likedFailed" class="mm-empty" role="alert">
          <Heart :size="30" :stroke-width="1.5" />
          <p>Couldn’t load your liked songs.</p>
          <button class="mm-play" @click="showLiked"><span>Try again</span></button>
        </div>

        <div v-else-if="liked ? likedReady : !library.loading" class="mm-empty">
          <Music2 :size="30" :stroke-width="1.5" />
          <p v-if="library.open">
            This playlist is empty. Open <strong>All tracks</strong> and add something to it.
          </p>
          <p v-else-if="liked">Songs you like show up here.</p>
          <p v-else-if="search">Nothing matches “{{ search }}”.</p>
          <p v-else>
            Your library is empty. Upload a file, or add one from a link — then play it
            into a call so everyone can hear it.
          </p>
          <button v-if="!library.open && !liked && !search" class="mm-play" @click="pickFile">
            <Upload :size="16" :stroke-width="2.5" /><span>Upload a track</span>
          </button>
        </div>

        <Transition name="mm-selbar">
          <LibrarySelectionBar
            v-if="selecting" ref="selBar"
            :count="picked.length" :in-playlist="!!library.open"
            :progress="bulk.total ? bulk : null" :note="failNote"
            :total="shown.length" :queue-label="live ? `Add to ${live.name}` : 'Add to your queue'"
            @queue="queuePicked" @remove="askToRemovePicked" @cancel="cancelSelection"
            @all="pickAll" @none="pickNone"
          />
        </Transition>
        <!-- How a bulk act ended, once the bar that counted it has gone. -->
        <p class="mm-sr" role="status" aria-live="polite">{{ libSaid }}</p>
      </section>
      </Transition>

      <!-- ── right: the room ─────────────────────────────────────────── -->
      <MusicCallRail :selected="playing" :rooms="rooms ?? []" @join="emit('join', $event)">
          <!-- Said under the room's channels, because the room is where Add lands. -->
          <p v-if="searching && searchChannel" class="mm-roomnote">
            Add sends songs to <span class="mm-notename">{{ searchChannel.name }}</span>, the channel you are listening to.
          </p>
      </MusicCallRail>
    </div>

    <!-- ── transport ──────────────────────────────────────────────────── -->
    <!-- Inside the shell, not beside it: the art variables are set on the
         shell, and a sibling would not inherit them — which is exactly why
         the seek bar stayed the default blue while everything else took the
         sleeve's colour. -->
    <!--
      Three zones, and the middle one stacks: what is playing on the left,
      the transport centred, the quieter controls on the right. The centre
      being centred on the BAR rather than on what is left over means the
      play button does not shift when a long title loads — which is the
      whole reason every player worth using is laid out this way.
    -->
    <footer class="mm-foot">
      <div class="mm-now" data-pingpong>
        <template v-if="live">
          <TrackThumb v-if="live.now" cls="mm-nowart" :size="20" :track="live.now" />
          <span v-else class="mm-nowart empty"><Radio :size="20" :stroke-width="1.75" /></span>
          <span class="mm-nownames">
            <PingPongText class="mm-nowtitle" :text="live.now ? (live.now.title ?? 'A linked track') : 'Nothing playing'" />
            <PingPongText class="mm-artist" :text="(isPaused(live) ? 'Paused · ' : '') + (live.now?.artist || (live.now ? 'Unknown artist' : 'Queue something from your library'))" />
          </span>
        </template>
        <template v-else-if="playing">
          <TrackThumb cls="mm-nowart" :size="20" :track="playing" />
          <span class="mm-nownames">
            <PingPongText class="mm-nowtitle" :text="playing.title" />
            <PingPongText class="mm-artist" :text="playing.artist || 'Unknown artist'" />
          </span>
        </template>
        <!-- Phone only: the bar keeps its height with nothing playing, and
             empty space under a row of controls reads as something missing. -->
        <span v-else class="mm-idle">
          <span class="mm-nowart empty"><Music2 :size="20" :stroke-width="1.75" /></span>
          <span class="mm-nownames">
            <span class="mm-nowtitle mm-ellip">Nothing playing</span>
            <span class="mm-artist mm-ellip">Pick a song to start</span>
          </span>
        </span>
      </div>

      <div v-if="live" class="mm-deck">
        <!--
          Everything here reaches everyone listening. Pause is the round key
          your own player has, between Back and Skip where every player puts
          it, because it is the same act; Skip and Leave stay in words,
          because neither is a button any player has taught you. Pause is
          there only when the server's music service can pause (Resume
          whenever the song is held, even once it stops saying so), and like
          Skip it stays in place, disabled, with nothing to act on. The bar
          below moves the song for everyone, and stands still while it is
          held.
        -->
        <div class="mm-keys">
          <!-- Back past three seconds in restarts the song, like your own
               player's; before that it goes to the one that played before. -->
          <button
            class="mm-icon" :disabled="!live.previous && !(live.now && liveAt > 3)"
            :aria-label="`Back — for everyone in ${live.name}`"
            v-tip="'Back — for everyone listening'" @click="previousMusic(live.id)"
          >
            <SkipBack :size="16" :stroke-width="2.25" />
          </button>
          <button
            v-if="live.pausable || isPaused(live)" class="mm-pp" :class="{ pending: isPausePending(live) }" :disabled="!canPauseOrResume(live)"
            :aria-label="isPaused(live) ? `Resume for everyone in ${live.name}` : `Pause for everyone in ${live.name}`"
            :aria-busy="isPausePending(live)" :aria-disabled="isPausePending(live)"
            v-tip="isPaused(live) ? 'Resume — for everyone listening' : 'Pause — for everyone listening'"
            @click="togglePauseMusic(live)"
          >
            <component :is="isPaused(live) ? Play : Pause" :size="18" :stroke-width="2.5" />
          </button>
          <button
            class="mm-pill grow" :disabled="!live.now"
            :aria-label="`Skip for everyone in ${live.name}`" @click="skipMusic(live.id)"
          >
            <SkipForward :size="14" :stroke-width="2.5" /><span class="mm-pilltext">Skip for everyone</span>
          </button>
          <button class="mm-pill leave" :aria-label="`Leave ${live.name}`" @click="listenToMusic(null)">
            <LogOut :size="14" :stroke-width="2.5" /><span class="mm-pilltext">Leave channel</span>
          </button>
        </div>
        <div class="mm-scrub">
          <span class="mm-time">{{ live.now ? clock(liveDrag ?? liveAt) : '' }}</span>
          <!-- A link that never said how long it is has no end to drag to,
               so its bar stays still. -->
          <SpringSlider :format="clock" :speak="spokenClock"
            class="mm-seek" min="0" step="1"
            :max="live.now?.durationSec || 1" :value="liveDrag ?? liveAt"
            :style="{ '--p': pct(liveDrag ?? liveAt, live.now?.durationSec) + '%' }"
            :disabled="!live.now?.durationSec"
            :aria-label="`Move the song — for everyone in ${live.name}`"
            v-tip="'Moves the song for everyone listening'"
            @input="liveDrag = Number(($event.target as HTMLInputElement).value)"
            @change="commitLiveSeek"
          />
          <span class="mm-time">{{ lengthText(live.now?.durationSec) }}</span>
        </div>
      </div>

      <div v-else class="mm-deck">
        <div class="mm-keys">
          <button
            class="mm-icon" :class="{ lit: player.shuffle }"
            :aria-pressed="player.shuffle" aria-label="Shuffle"
            v-tip="player.shuffle ? 'Shuffle is on' : 'Shuffle'"
            @click="toggleShuffle"
          >
            <ShuffleIcon :size="16" :stroke-width="2.25" />
          </button>
          <button class="mm-icon" :disabled="!playing" aria-label="Previous" v-tip="'Previous — or restart, past 3 seconds'" @click="previous">
            <SkipBack :size="18" :stroke-width="2.25" />
          </button>
          <button
            class="mm-pp" :disabled="!playing"
            :aria-label="paused ? 'Play' : 'Pause'" @click="toggle"
          >
            <component :is="paused ? Play : Pause" :size="18" :stroke-width="2.5" />
          </button>
          <button class="mm-icon" :disabled="!playing" aria-label="Next" @click="next">
            <SkipForward :size="18" :stroke-width="2.25" />
          </button>
          <button
            class="mm-icon" :class="{ lit: player.repeat !== 'off' }"
            :aria-label="player.repeat === 'one' ? 'Repeat this track'
              : player.repeat === 'all' ? 'Repeat the list' : 'Repeat'"
            v-tip="player.repeat === 'one' ? 'Repeating this track'
              : player.repeat === 'all' ? 'Repeating the list' : 'Repeat'"
            @click="cycleRepeat"
          >
            <component :is="player.repeat === 'one' ? Repeat1 : Repeat" :size="16" :stroke-width="2.25" />
          </button>
        </div>
        <div class="mm-scrub">
          <span class="mm-time">{{ clock(at) }}</span>
          <SpringSlider :format="clock" :speak="spokenClock"
            class="mm-seek" min="0" :max="playing?.durationSec || 1" :value="at"
            :style="{ '--p': pct(at, playing?.durationSec) + '%' }"
            step="1" aria-label="Seek" :disabled="!playing" @input="onSeek"
          />
          <span class="mm-time">{{ lengthText(playing?.durationSec) }}</span>
        </div>
      </div>

      <div class="mm-aside">
        <!-- Said plainly, because the entire point of the right-hand rail is
             that the other kind of listening is not private. -->
        <button
          class="mm-icon" :class="{ lit: showQueue }"
          :aria-pressed="showQueue" aria-label="Queue" v-tip="'What plays next'"
          @click="toggleQueue"
        >
          <ListVideo :size="16" :stroke-width="2.25" />
          <!-- How many songs you lined up, so "Add to queue" visibly did
               something without a toast for every click. -->
          <span v-if="queue.manual.length" class="mm-qbadge">{{ queue.manual.length }}</span>
        </button>
        <span v-if="live" class="mm-only live"><span class="mm-livedot" :class="{ still: isPaused(live) }" aria-hidden="true" /> <span class="mm-ellip">Everyone in {{ live.name }}</span></span>
        <span v-else class="mm-only"><Radio :size="12" :stroke-width="2.25" /> Only you</span>
        <component :is="volIcon" class="mm-volico" :size="16" :stroke-width="2.25" />
        <SpringSlider
          class="mm-vol" min="0" max="1" step="0.01" :value="shownVol"
          :aria-label="live ? 'Channel volume' : 'Preview volume'" @input="setVol"
        />
      </div>
    </footer>
    </div>

    <input
      ref="fileInput" class="mm-sr" type="file" multiple
      :accept="AUDIO_ACCEPT" @change="onFile"
    />

    <!-- Asked once, naming how many, before anything goes. Over the room:
         both teleport to body, and this one opens after. -->
    <ConfirmModal
      v-if="confirming"
      :title="confirmCopy.title" :message="confirmCopy.message"
      :confirm-label="confirmCopy.confirmLabel" :danger="!library.open"
      @confirm="removePicked" @close="confirming = false"
    />

  </ModalBase>
</template>

<style scoped>
/*
 * A room, not a dialog.
 *
 * Without a height this collapses to its content, so a library with two
 * tracks in it renders as a short box with the call rail mostly empty —
 * which reads as a form rather than as a place. A fixed height also means
 * the centre column scrolls while the rails stay put, the way every music
 * app people already know behaves.
 */
/*
 * A room, not a dialog.
 *
 * Without a height this collapses to its content, so a library with two
 * tracks renders as a short box with the call rail mostly empty — a form
 * rather than a place. A fixed height also means the centre column scrolls
 * while the rails stay put, the way every music app people already know
 * behaves.
 */
.mm-shell {
  position: relative;
  display: flex; flex-direction: column;
  height: min(780px, 86vh); min-height: 0;
  /* The deepest surface, so the three panels above can read as cards
     floating on it rather than as regions divided by hairlines. */
  background: var(--bg-floor);
}
/*
 * Separate panels with a gap, not one surface cut up by borders.
 *
 * A 1px divider says "these are parts of one thing". A gap says "these are
 * three things that happen to sit together", which is what they are: what
 * you own, what you are looking at, and who is listening. The gap also
 * stops the centre column's artwork wash bleeding into the rails.
 */
.mm {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr) 272px;
  gap: 8px; padding: 8px 8px 0;
  min-height: 0; flex: 1;
}
.mm-roomnote { flex: none; min-width: 0; max-width: 100%; margin: 0; padding: 0 0 12px; font-size: 13px; line-height: 18px; color: var(--text-2); }
.mm-notename { display: inline-block; max-width: 100%; vertical-align: bottom; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mm-searchpage { padding: 14px 16px; }
/* Between 681 and 900px the room is a strip under the pages and the Close sits over the top right of this one. */
@media (max-width: 900px) and (min-width: 681px) { .mm-searchpage { padding-right: 56px; } }
.mm-x {
  position: absolute; top: 12px; right: 12px; z-index: 2;
  width: 30px; height: 30px; border-radius: 50%; border: none;
  display: grid; place-items: center; cursor: pointer;
  background: var(--hover-strong); color: var(--text-2);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .mm-x:hover { background: var(--press-veil); color: var(--text-strong); }
}

.mm-sr {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
}
.mm-ellip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mm-dim { color: var(--text-3); font-size: 13px; }

/* ── left rail ───────────────────────────────────────────────────────── */
.mm-rail {
  position: relative;
  display: flex; flex-direction: column; gap: 2px;
  padding: 14px 10px; background: var(--bg-panel);
  border-radius: var(--edge-lg); overflow-y: auto;
}
.mm-search {
  display: flex; align-items: center; gap: 8px; margin-bottom: 12px;
  padding: 0 10px; background: var(--bg-input); border-radius: var(--edge-pill);
  color: var(--text-3);
}
.mm-search-in {
  flex: 1; min-width: 0; padding: 9px 0; border: none; background: none;
  color: var(--text-1); font-size: 13px; font-family: inherit; outline: none;
}
.mm-search-in:disabled { opacity: .5; }
/* Hidden in its place: with its row gone the list below moves up, and All tracks comes under the pointer that just pressed Search. On a phone the Close sits in this row too. */
.mm-search.off { visibility: hidden; }
.mm-search-in::-webkit-search-cancel-button { filter: invert(.6); }

.mm-nav {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 10px 11px; border: none; background: none; cursor: pointer;
  border-radius: var(--edge-md); color: var(--text-2);
  font-size: 14px; font-weight: 500; font-family: inherit; text-align: left;
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-nav:hover { background: var(--hover); color: var(--text-1); } }
/* Selection is a ring over a neutral fill, never an accent tint — the accent
   already means hover here. DESIGN.md, "selection is a ring, not a fill". */
.mm-nav.on {
  background: var(--active-bg); color: var(--text-1);
  box-shadow: inset 0 0 0 1px var(--active-ring);
}
/* One strip, so a phone can scroll the chips and the playlists together; on a wide screen it is not a box, and the rail's own order is kept. */
.mm-strip { display: contents; }
.mm-views { display: flex; flex-direction: column; gap: 2px; }
.mm-nav > span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mm-count { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }

.mm-railhead {
  display: flex; align-items: center; justify-content: space-between;
  padding: 18px 11px 6px; font-size: 11px; font-weight: 700;
  text-transform: uppercase; letter-spacing: .4px; color: var(--text-3);
}
.mm-mini {
  display: grid; place-items: center; width: 20px; height: 20px;
  border: none; background: none; cursor: pointer; color: var(--text-3);
  border-radius: var(--edge-sm);
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-mini:hover { background: var(--hover); color: var(--text-1); } }
.mm-lists { list-style: none; display: flex; flex-direction: column; gap: 2px; }

.mm-railempty { padding: 2px 9px; font-size: 11.5px; line-height: 1.5; color: var(--text-3); }

.mm-newlist { display: flex; flex-direction: column; gap: 6px; padding: 4px 4px 8px; }
.mm-newlist-acts { display: flex; gap: 6px; justify-content: flex-end; }

.mm-space { margin-top: auto; padding: 12px 9px 2px; display: flex; flex-direction: column; gap: 5px; }
.mm-bar { height: 4px; border-radius: var(--edge-pill); background: var(--bg-input); overflow: hidden; }
/* Scaled rather than resized: animating width is a layout animation, and
   this one sits in a list that is already laying out. The transform origin
   makes it grow from the left the way a fill should. */
.mm-bar > span {
  display: block; height: 100%; width: 100%;
  background: var(--accent); color: var(--text-on-accent);
  border-radius: var(--edge-pill);
  transform-origin: left center;
  transition: transform var(--dur-2) var(--ease-out);
}
.mm-spacetext { font-size: 11px; color: var(--text-3); }

/* ── centre ──────────────────────────────────────────────────────────── */
.mm-main {
  position: relative;
  display: flex; flex-direction: column; min-width: 0; overflow-y: auto;
  background: var(--bg-panel); border-radius: var(--edge-lg);
}
/* The queue drawer is positioned inside this pane, so anything that scrolls the
   pane moves the drawer with it: a wheel that ran past the end of the queue
   carried on into the library and took the rest of the queue off screen. While
   the drawer is open the pane stays where showQueue's watch put it. */
.mm-main.queue-open { overflow: hidden; }
/* Files dragged over the player: the library says it will take them. An
   outline drawn inward rather than a border, so nothing in the pane moves by a
   pixel, and it is painted over the header's cover colours, not under them. */
.mm-main.dropping { outline: 2px solid var(--accent); outline-offset: -2px; }

/*
 * The one place colour comes from content rather than tokens. The wash is
 * already dragged to near-black in coverTheme.ts, so text on it keeps its
 * contrast; the fade to the panel keeps the seam from reading as a band.
 */
.mm-head {
  display: flex; gap: 22px; padding: 28px 28px 22px;
  border-radius: var(--edge-lg) var(--edge-lg) 0 0;
  background: linear-gradient(180deg, var(--bg-chat) 0%, var(--bg-panel) 100%);
}
.mm-head.themed {
  background: linear-gradient(180deg, var(--art-wash) 0%, var(--bg-panel) 100%);
}
.mm-art {
  flex-shrink: 0; width: 176px; height: 176px; border-radius: var(--edge-lg);
  overflow: hidden; box-shadow: var(--shadow-md); background: var(--bg-input);
  display: grid; place-items: center; color: var(--text-3);
}
.mm-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mm-art.mosaic { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; place-items: stretch; }
/* A cell whose cover is loading or failed: the placeholder in its middle, as the single cover's is. */
.mm-art.mosaic > :deep(svg) { place-self: center; }

.mm-headtext { display: flex; flex-direction: column; justify-content: flex-end; gap: 4px; min-width: 0; }
.mm-kind { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; color: var(--text-2); }
.mm-title {
  font-size: clamp(30px, 3.2vw, 44px); font-weight: 800; line-height: 1.04;
  color: var(--text-strong); letter-spacing: -.025em; margin: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mm-sub { font-size: 13px; color: var(--text-2); }
.mm-headacts { display: flex; align-items: center; gap: 10px; margin-top: 16px; }

.mm-play {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 11px 22px; border: none; border-radius: var(--edge-pill);
  /* The ink is measured against whatever colour came off the sleeve — see
     coverTheme.ts. --text-on-accent is only correct for the app's accent,
     which is what this falls back to when there is no artwork. */
  background: var(--art-accent, var(--accent));
  color: var(--art-on-accent, var(--text-on-accent));
  font-size: 13.5px; font-weight: 700; font-family: inherit; cursor: pointer;
  transition: filter var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-play:hover:not(:disabled) { filter: brightness(1.1); } }
.mm-play:active:not(:disabled) { transform: scale(.97); }
.mm-play:disabled { opacity: .45; cursor: not-allowed; }

.mm-ghost {
  display: grid; place-items: center; width: 38px; height: 38px;
  border: none; background: none; cursor: pointer; color: var(--text-2);
  border-radius: 50%;
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .mm-ghost:hover:not(:disabled) { background: var(--hover); color: var(--text-1); }
  .mm-ghost.danger:hover { background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger-text); }
}
.mm-ghost:disabled { opacity: .4; cursor: not-allowed; }
.mm-ghost.on { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); color: var(--text-1); }
.mm-ghost:active:not(:disabled) { transform: scale(.94); }

.mm-link { display: flex; gap: 8px; padding: 0 28px 14px; }
.mm-in {
  flex: 1; min-width: 0; padding: 8px 10px;
  background: var(--bg-input); color: var(--text-1);
  border: 1px solid transparent; border-radius: var(--edge-md);
  font-size: 13px; font-family: inherit; outline: none;
  transition: border-color var(--dur-2) var(--ease-out);
}
.mm-in:focus { border-color: var(--accent); }
.mm-go, .mm-flat {
  padding: 7px 14px; border: none; border-radius: var(--edge-md);
  font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer;
  transition: background var(--dur-2) var(--ease-out);
}
.mm-go { background: var(--accent); color: var(--text-on-accent); }
.mm-go:disabled { opacity: .5; cursor: default; }
.mm-flat { background: var(--bg-input); color: var(--text-2); }
@media (hover: hover) and (pointer: fine) {
  .mm-go:hover:not(:disabled) { background: var(--accent-hover); }
  .mm-flat:hover { background: var(--hover); color: var(--text-1); }
}

/* Add, while its link is fetched: the spinner sits where the word was, so the
   button keeps its width, and it stays at full strength — busy is not off. */
.mm-go[aria-busy="true"] { position: relative; }
.mm-go[aria-busy="true"]:disabled { opacity: 1; cursor: progress; }
.mm-go .mm-spin { position: absolute; inset: 0; margin: auto; color: currentColor; }
.mm-gohide { visibility: hidden; }
.mm-spin { animation: spin 1s linear infinite; color: var(--accent); }

.mm-err {
  display: flex; align-items: flex-start; gap: 8px;
  margin: 0 28px 14px; padding: 11px 13px;
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  border-radius: var(--edge-md); font-size: 12.5px; line-height: 1.45;
  color: var(--danger-text);
}
.mm-dismiss {
  margin-left: auto; flex-shrink: 0; border: none; background: none;
  color: inherit; cursor: pointer; padding: 2px; border-radius: var(--edge-sm);
}

/* ── the table ───────────────────────────────────────────────────────── */
.mm-table { padding: 0 18px 20px; }
.mm-tr {
  display: grid;
  /* Title and album share what is left in proportion rather than album
     taking a fixed slab: a fixed 170px album column was leaving the title
     176px in a 624px pane, so every name truncated while the album sat in
     space it did not need. The name is the thing people read. */
  grid-template-columns: 36px minmax(0, 1.8fr) minmax(0, 1fr) 52px 112px;
  align-items: center; gap: 12px; padding: 0 10px; border-radius: var(--edge-md);
}
.mm-th {
  height: 34px; font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: .4px; color: var(--text-3);
  border-bottom: 1px solid var(--divider); margin-bottom: 8px; border-radius: 0;
}
.mm-row { height: 56px; cursor: pointer; }
@media (hover: hover) and (pointer: fine) { .mm-row:hover { background: var(--hover); } }
.mm-row.on { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
.mm-row.on .mm-name { color: var(--art-accent, var(--accent-text)); }

/* The number becomes a play button on hover — the row's primary action,
   without a permanent control taking space on every row. */
.mm-num {
  display: grid; place-items: center; width: 26px; height: 26px;
  border: none; background: none; cursor: pointer; color: var(--text-3);
  border-radius: var(--edge-sm); font-variant-numeric: tabular-nums; font-size: 12.5px;
}
.mm-numico { display: none; }
.mm-row:hover .mm-numico, .mm-row.on .mm-numico { display: block; }
.mm-row:hover .mm-numtext, .mm-row.on .mm-numtext { display: none; }
/* A loading row shows its spinner whether or not the pointer is over it. */
.mm-num .mm-spin { display: block; }
.mm-row:has(.mm-spin) .mm-numtext { display: none; }
.mm-row.on .mm-num { color: var(--art-accent, var(--accent-text)); }

.mm-cell { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mm-thumb {
  flex-shrink: 0; width: 40px; height: 40px; border-radius: var(--edge-sm);
  overflow: hidden; background: var(--bg-input);
  display: grid; place-items: center; color: var(--text-3);
}
.mm-thumb.lg { width: 38px; height: 38px; border-radius: var(--edge-md); }
.mm-nowart :deep(img), .mm-nowart img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mm-thumb :deep(img) { width: 100%; height: 100%; object-fit: cover; display: block; }
.mm-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
/* flex: 1 so the title block takes the cell and the scan mark after it lands
   at the same x on every row, rather than wherever each title ends. */
.mm-names { flex: 1; display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.mm-name { font-size: 14px; font-weight: 500; color: var(--text-1); }
.mm-artist { font-size: 12px; color: var(--text-3); }
.mm-unscanned { flex-shrink: 0; color: var(--warning-text); }
.mm-scanned { flex-shrink: 0; color: var(--green-text); opacity: .8; }

.mm-coltime { text-align: right; font-variant-numeric: tabular-nums; }
.mm-acts { display: flex; align-items: center; justify-content: flex-end; gap: 2px; }
/* The actions show on hover and focus; a liked heart stays. */
.mm-acts > * { opacity: 0; }
.mm-row:hover .mm-acts > *, .mm-row:focus-within .mm-acts > *, .mm-acts > .mm-heart.liked { opacity: 1; }
.mm-icon {
  display: grid; place-items: center; width: 26px; height: 26px;
  border: none; background: none; cursor: pointer; color: var(--text-3);
  border-radius: var(--edge-sm);
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .mm-icon:hover:not(:disabled) { background: var(--hover); color: var(--text-1); }
  .mm-icon.danger:hover:not(:disabled) { background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger-text); }
}
/* Off, as a row's ✕ is while a bulk removal runs: dimmed, and deaf to hover. */
/* Off, but only as visible as the actions are: not on every row during a run. */
.mm-acts .mm-icon:disabled { cursor: default; }
.mm-row:hover .mm-acts > .mm-icon:disabled, .mm-row:focus-within .mm-acts > .mm-icon:disabled { opacity: .4; }
.mm-add {
  width: 26px; height: 26px; border: none; border-radius: var(--edge-sm);
  background: none; color: var(--text-3); cursor: pointer;
  font-size: 13px; font-family: inherit; text-align: center;
  appearance: none; -webkit-appearance: none;
}
@media (hover: hover) and (pointer: fine) { .mm-add:hover { background: var(--hover); color: var(--text-1); } }

/* ── picking several ─────────────────────────────────────────────────── */
/* Select: a word, not another round icon, because it changes what a click on
   every row does. Pressed, it wears the ring the rest of the modal uses for
   "on" — never the accent, which is Play's. */
.mm-select {
  display: inline-flex; align-items: center; gap: 6px;
  height: 38px; padding: 0 14px;
  border: none; border-radius: var(--edge-pill); background: none; cursor: pointer;
  color: var(--text-2); font: inherit; font-size: 13px; font-weight: 600;
  transition: background var(--dur-2) var(--ease-out), color var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-select:hover { background: var(--hover); color: var(--text-1); } }
.mm-select.on { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); color: var(--text-1); }

/* A picked row: the selection ring, as the playing row has, and a ticked box.
   Colour is not the only signal — the tick is a shape. */
.mm-row.picked { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
/* Shift-clicks span rows, not words. */
.mm-table.selecting .mm-row { -webkit-user-select: none; user-select: none; }
.mm-check {
  display: grid; place-items: center; width: 26px; height: 26px; padding: 0;
  border: none; background: none; cursor: pointer; border-radius: var(--edge-sm);
}
.mm-box {
  display: grid; place-items: center; width: 18px; height: 18px;
  border: 2px solid var(--text-3); border-radius: var(--edge-sm);
  transition: background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
}
.mm-row.picked .mm-box { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); }
@media (hover: hover) and (pointer: fine) { .mm-row:hover .mm-box { border-color: var(--text-1); } }
.mm-row.picked:hover .mm-box { border-color: var(--accent); }
.mm-rowerr { font-size: 12px; color: var(--danger-text); }

/* A finger's checkbox. Wider than the number column on a tablet, so it
   reaches into the gap either side rather than shifting the row. */
@media (pointer: coarse) {
  .mm-check { width: 44px; height: 44px; justify-self: center; margin-inline: -4px; }
  .mm-select { min-height: 44px; }
}

/* The bar rises into place and drops away, shorter on the way out. */
.mm-selbar-enter-from, .mm-selbar-leave-to { opacity: 0; transform: translateY(8px); filter: blur(var(--blur-pop)); }
.mm-selbar-enter-active { transition: opacity var(--dur-3) var(--ease-out), transform var(--dur-3) var(--ease-out), filter var(--dur-3) var(--ease-out); }
.mm-selbar-leave-active { transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in), filter var(--dur-exit) var(--ease-in); }
@media (prefers-reduced-motion: reduce) {
  .mm-selbar-enter-from, .mm-selbar-leave-to { transform: none; filter: none; }
  .mm-select, .mm-box { transition: none; }
}

.mm-empty {
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  padding: 72px 32px; text-align: center; color: var(--text-3); gap: 14px;
}
.mm-empty p { font-size: 13px; line-height: 1.55; max-width: 320px; }
.mm-empty strong { color: var(--text-2); font-weight: 600; }

/* ── the queue drawer ────────────────────────────────────────────────── */
/*
 * Over the centre pane, not beside it.
 *
 * It was a grid item in column 2, which made it a THIRD child competing
 * for the same track — the grid duly pushed the library into the call
 * rail's column and wrapped the rail underneath. An overlay has to be
 * taken out of flow, and the pane it covers is the thing it should be
 * positioned against, so it lives inside that pane.
 */
.mm-queue {
  position: absolute; inset: 0; z-index: 2;
  overflow-y: auto;
  /* A scroll that reaches the end of the queue stops there, at every width. */
  overscroll-behavior: contain;
  display: flex; flex-direction: column; gap: 2px;
  padding: 14px 14px 18px;
  background: var(--bg-panel); border-radius: var(--edge-lg);
}
.mm-qhead { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 6px; }
.mm-qtitle { font-size: 18px; font-weight: 700; color: var(--text-strong); }
.mm-qlabel {
  display: block; padding: 14px 10px 6px;
  font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px;
  color: var(--text-3);
}
.mm-qlabel.row { display: flex; align-items: center; justify-content: space-between; }
.mm-qacts { display: inline-flex; align-items: center; gap: 2px; }
.mm-qclear {
  border: none; background: none; cursor: pointer; padding: 2px 6px;
  font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px;
  color: var(--text-3); border-radius: var(--edge-sm);
}
@media (hover: hover) and (pointer: fine) { .mm-qclear:hover { color: var(--text-1); background: var(--hover); } }
.mm-qrow { display: flex; align-items: center; gap: 2px; padding-right: 4px; }
.mm-qclear.on { color: var(--text-1); background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
.mm-qclear:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
/* A picked song: the library's ring over a neutral fill, and a ticked box. */
.mm-qrow.picked { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); border-radius: var(--edge-md); }
.mm-qrow.picked .mm-box { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); }
.mm-qrow .mm-icon { opacity: 0; }
.mm-qrow:hover .mm-icon, .mm-qrow:focus-within .mm-icon { opacity: 1; }
@media (hover: none) { .mm-qrow .mm-icon { opacity: 1; } }
.mm-qrow.now { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); }
.mm-qrow.now .mm-name { color: var(--art-accent, var(--accent-text)); }
.mm-qrow.now .mm-qjump { cursor: default; }

/* The queue button carries a count of what you lined up. */
.mm-aside .mm-icon { position: relative; }
.mm-qbadge {
  position: absolute; top: -2px; right: -4px;
  min-width: 16px; height: 16px; padding: 0 4px; border-radius: var(--edge-pill);
  display: grid; place-items: center;
  font-size: 10px; font-weight: 700; line-height: 1;
  background: var(--accent); color: var(--text-on-accent);
}
.mm-qnote { padding: 6px 10px; font-size: 12.5px; line-height: 1.5; color: var(--text-3); }
.mm-qlist { list-style: none; display: flex; flex-direction: column; gap: 2px; counter-reset: q; }
.mm-qrow { border-radius: var(--edge-md); }
@media (hover: hover) and (pointer: fine) { .mm-qrow:hover { background: var(--hover); } }
.mm-qjump {
  flex: 1; min-width: 0;
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 7px 10px; border: none; background: none; cursor: pointer; text-align: left;
  border-radius: var(--edge-md);
}
.mm-qjump .mm-dim { margin-left: auto; font-variant-numeric: tabular-nums; }

/*
 * Rearranging your queue.
 *
 * The handle opens the row and is the only place a press picks a song up, so
 * a finger anywhere else still scrolls the drawer. touch-action: none here,
 * and only here, is what keeps a drag from ever fighting the list's scroll.
 * It is the full height of the row, so it is easy to find with a thumb even
 * where it is narrow.
 */
.mm-qgrip {
  flex-shrink: 0; align-self: stretch;
  display: grid; place-items: center; width: 24px; padding: 0;
  border: none; background: none; border-radius: var(--edge-sm);
  color: var(--text-3); opacity: .7; cursor: grab;
  touch-action: none;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
  transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-qrow:hover .mm-qgrip { opacity: 1; color: var(--text-1); } }
.mm-qgrip:focus-visible, .mm-qrow.held .mm-qgrip { opacity: 1; color: var(--text-1); }
.mm-qgrip + .mm-qjump { padding-left: 4px; }
/* While a song is held the hand stays closed wherever it goes, and nothing selects. */
.mm-qlist.sorting { cursor: grabbing; -webkit-user-select: none; user-select: none; }
.mm-qlist.sorting .mm-qgrip { cursor: grabbing; }
/* The others slide aside to show where it will land… */
.mm-qlist.sorting .mm-qrow {
  transition: translate var(--dur-2) var(--ease-out), scale var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
}
/* …while the held row has no transition on where it is: the finger is its
   motion, and anything else would trail behind it. It lifts — a little
   larger, a menu's shadow — and is opaque, so the rows passing under it do
   not show through. */
.mm-qlist.sorting .mm-qrow.held {
  position: relative; z-index: 1;
  background: linear-gradient(var(--hover), var(--hover)), var(--bg-panel);
  transition: scale var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
}
.mm-qrow.lifted { scale: 1.02; box-shadow: var(--shadow-md); }
/* Let go, and it settles: down from the lift and the last few pixels into
   its slot, together. */
.mm-qlist.settling .mm-qrow.held {
  transition: translate var(--dur-2) var(--ease-out), scale var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
}
/* A finger's width, and in full: on touch there is no hover to bring it up. */
@media (pointer: coarse) {
  .mm-qgrip { width: 44px; min-height: 44px; opacity: 1; }
}
@media (hover: none) { .mm-qgrip { opacity: 1; } }
/* Rows move without the slide, and the lift is the shadow alone. */
@media (prefers-reduced-motion: reduce) {
  .mm-qlist.sorting .mm-qrow, .mm-qlist.sorting .mm-qrow.held, .mm-qlist.settling .mm-qrow.held, .mm-qgrip { transition: none; }
  .mm-qrow.lifted { scale: none; }
}

/* A control that is on. The transport is otherwise all one colour, so
   shuffle and repeat need to say which of them is doing something. */
.mm-icon.lit { color: var(--art-accent, var(--accent-text)); }
@media (hover: hover) and (pointer: fine) {
  .mm-icon.lit:hover { color: var(--art-accent, var(--accent-text)); }
}

/* ── transport ───────────────────────────────────────────────────────── */
/*
 * Three zones on one grid, not a flex row.
 *
 * The centre column is centred on the BAR rather than on whatever space the
 * sides leave over, so the play button does not shift sideways when a long
 * title loads. That is the only reason every player worth using is built
 * this way, and it is invisible until you use a flex row and watch the
 * controls jump.
 *
 * It keeps its height whether or not anything is playing: a bar that
 * appears and disappears would resize the room under the cursor.
 */
.mm-foot {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr) minmax(0, 1fr);
  align-items: center; gap: 16px; flex-shrink: 0;
  height: 88px; padding: 0 18px; background: var(--bg-floor);
}

.mm-now { display: flex; align-items: center; gap: 12px; min-width: 0; }
.mm-nowart {
  flex-shrink: 0; width: 56px; height: 56px; border-radius: var(--edge-md);
  overflow: hidden; background: var(--bg-input);
  display: grid; place-items: center; color: var(--text-3);
}
.mm-nowart img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mm-nownames { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.mm-nowtitle { font-size: 14px; font-weight: 600; color: var(--text-1); }

.mm-deck { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; width: 100%; }
.mm-keys { display: flex; align-items: center; gap: 10px; }
.mm-pp {
  display: grid; place-items: center; width: 38px; height: 38px;
  border: none; border-radius: 50%; cursor: pointer;
  background: var(--text-strong); color: var(--bg-floor);
  transition: transform var(--dur-1) var(--ease-out), opacity var(--dur-2) var(--ease-out);
}
/* A pause on its way: dimmed like a disabled control and deaf to the pointer,
   after a beat, so an answer that comes at once never flickers it. */
.mm-pp.pending { opacity: .5; pointer-events: none; transition-delay: var(--dur-1); }
@media (hover: hover) and (pointer: fine) { .mm-pp:hover:not(:disabled) { transform: scale(1.06); } }
.mm-pp:active:not(:disabled) { transform: scale(.94); }
.mm-pp:disabled { opacity: .35; cursor: not-allowed; }

.mm-scrub { display: flex; align-items: center; gap: 10px; width: 100%; }
.mm-time { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; min-width: 34px; }
.mm-time:last-child { text-align: right; }
.mm-seek { flex: 1; min-width: 60px; accent-color: var(--art-accent, var(--accent)); cursor: pointer; }
.mm-seek:disabled { opacity: .4; cursor: default; }

.mm-aside { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
.mm-only {
  display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0;
  font-size: 11px; color: var(--text-3);
}
.mm-only.live { min-width: 0; flex-shrink: 1; color: var(--accent-text); }
.mm-livedot {
  flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%;
  background: var(--accent); color: var(--text-on-accent);
  animation: mm-breathe 2.4s var(--ease-out) infinite;
}
@keyframes mm-breathe { 0%, 100% { opacity: 1 } 50% { opacity: .35 } }

/* The live deck's Skip and Leave. Pills, not the round transport keys: they
   are not play and pause, and dressing them up as such would lie. Pause is
   the round key (.mm-pp), because there it is the real thing. */
.mm-pill {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px;
  border: none; border-radius: var(--edge-pill); cursor: pointer;
  background: var(--hover); color: var(--text-1);
  font-size: 12.5px; font-weight: 600; font-family: inherit;
  transition: background var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-pill:hover:not(:disabled) { background: var(--hover-strong); } }
.mm-pill:active:not(:disabled) { transform: scale(.97); }
.mm-pill:disabled { opacity: .4; cursor: default; }


/* Held: still and dimmed, apart from a live dot reduced motion has stopped. */
.mm-livedot.still, .mm-banddot.still { animation: none; opacity: .4; }

@media (prefers-reduced-motion: reduce) {
  .mm-livedot, .mm-banddot { animation: none; }
  .mm-pill, .mm-bandleave { transition: none; }
}
.mm-volico { flex-shrink: 0; color: var(--text-3); }

/* The channel-mode banner. Opaque, because it sticks over the list as it
   scrolls; tinted, because it is the room's colour saying "shared". */
.mm-band {
  position: sticky; top: 0; z-index: 1;
  display: flex; align-items: center; gap: 8px; min-width: 0;
  margin: 12px 14px 14px; padding: 7px 7px 7px 12px;
  border-radius: var(--edge-md);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-panel));
  color: var(--accent-text); font-size: 12.5px; font-weight: 600;
}
.mm-banddot {
  flex-shrink: 0; width: 7px; height: 7px; border-radius: 50%;
  background: var(--accent); color: var(--text-on-accent);
  animation: mm-breathe 2.4s var(--ease-out) infinite;
}
.mm-bandtext { flex: 1; min-width: 0; }
.mm-bandleave {
  flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 11px; border: none; border-radius: var(--edge-pill);
  background: var(--bg-panel); color: var(--text-1); cursor: pointer;
  font-size: 12px; font-weight: 600; font-family: inherit;
  transition: background var(--dur-2) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) { .mm-bandleave:hover { background: var(--hover-strong); } }
.mm-bandleave:active { transform: scale(.97); }
.mm-vol { width: 92px; min-width: 0; accent-color: var(--art-accent, var(--accent)); cursor: pointer; }

/* ── narrow ──────────────────────────────────────────────────────────── */
@media (max-width: 900px) {
  /* The call rail wraps below: on a narrow screen the library is the thing
     you scroll and the rail is a summary. The album column is the first to
     go — it is the one column that is never the reason you recognise a
     track you can already see the name of. */
  .mm { grid-template-columns: 200px minmax(0, 1fr); }
  .mm-colalbum { display: none; }
  .mm-tr { grid-template-columns: 36px minmax(0, 1fr) 52px 112px; }
}

/*
 * Touch.
 *
 * Two separate problems, and only one of them is size.
 *
 * The row actions are revealed on hover, which is a perfectly good desktop
 * idiom and on a touch screen means they are revealed never — deleting a
 * track or adding it to a playlist was unreachable on a phone. Hover is a
 * capability, so it is asked about directly rather than inferred from width.
 */
@media (hover: none) {
  .mm-acts > * { opacity: 1; }
  .mm-acts > .mm-icon:disabled { opacity: .4; }
  /* No hover to reveal it: a heart shows only once liked, and the row menu has the action. */
  .mm-acts > .mm-heart:not(.liked) { display: none; }
  /* Same reasoning: the play affordance lives under the row number and
     appears on hover. Without a pointer the number is all you ever see. */
  .mm-numico { display: block; }
  .mm-numtext { display: none; }
}

/* DESIGN.md: anything tappable is at least 40px on mobile, and components
   scale up rather than shipping a separate mobile control. */
@media (max-width: 768px) {
  .mm-nav { min-height: 40px; }
  /* The wrapper AND the field: a 40px box around a 36px input leaves four
     pixels that look tappable and are not. */
  .mm-search { min-height: 40px; }
  .mm-search-in { min-height: 40px; }
  .mm-play { padding: 12px 22px; }
  .mm-mini, .mm-newbtn { width: 40px; height: 40px; }
  .mm-icon, .mm-num, .mm-add { width: 40px; height: 40px; }
  .mm-ghost { width: 44px; height: 44px; }
  .mm-pp { width: 44px; height: 44px; }
  .mm-row { height: 62px; }
  /* Two 40px controls need the room, and the time column can give it. */
  .mm-tr { grid-template-columns: 40px minmax(0, 1fr) 48px 130px; }
  .mm-bandleave { height: 40px; }
}

/* Phone-only furniture: absent from the desktop layout. */
.mm-idle, .mm-more { display: none; }

/*
 * A screen without hover, whatever its width, and any narrow window: the row's
 * actions are one 44px menu button (it opens what a long press opens, and has
 * Like), and a liked heart. The column holds only what a row shows.
 */
@media (hover: none), (max-width: 680px) {
  .mm-acts > .mm-icon, .mm-acts > .mm-add { display: none; }
  .mm-acts > .mm-heart { width: 44px; height: 44px; }
  .mm-more {
    display: grid; place-items: center; width: 44px; height: 44px;
    border: none; background: none; cursor: pointer; border-radius: 50%;
    color: var(--text-2);
  }
  .mm-num, .mm-check { width: 44px; height: 44px; }
}
@media (hover: none) {
  .mm-tr { grid-template-columns: 44px minmax(0, 1fr) 48px auto; }
}
@media (hover: none) and (min-width: 901px) {
  .mm-tr { grid-template-columns: 44px minmax(0, 1.8fr) minmax(0, 1fr) 52px auto; }
}

/*
 * Phone.
 *
 * Last in the file on purpose: the touch rules above set the sizes every
 * control has on any narrow screen, and this block then lays the phone out
 * around them, so it has to win ties.
 *
 * The left rail used to be display:none here, then a sideways strip with its
 * scrollbar hidden, a scrubber and a Queue button that were display:none, and
 * a 34px empty band for the close button. A phone has less room, not fewer
 * functions, so each of those is now laid out for the screen instead of
 * removed from it:
 *
 *   top      search and close share one row; "All tracks" and the new-playlist
 *            button stay put and only the playlists scroll, with a fade on the
 *            edge that has more.
 *   centre   the library, its actions on a row of their own so every one is a
 *            full 44px target.
 *   bottom   what is playing with Queue beside it, a seek bar, then the
 *            transport, with the room the home indicator needs.
 */
@media (max-width: 680px) {
  .mm-shell {
    --mm-inset: env(safe-area-inset-bottom, 0px);
    /* The sheet pads its own bottom edge for the home indicator, which leaves
       a lighter band under the footer. Take that band into the footer, whose
       padding then does the clearing. */
    margin-bottom: calc(-1 * var(--mm-inset));
  }
  .mm { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; padding: 8px 8px 0; }

  /* ── top: search + close, then the chips ───────────────────────────── */
  .mm-rail {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center; gap: 8px 6px; padding: 8px; overflow: hidden;
  }
  /* The close button sits at the end of this row (it is positioned against
     the shell: 8px of grid padding + 8px of rail padding from each edge), so
     the search leaves room for it instead of the close taking a row of its
     own. */
  .mm-search { grid-column: 1 / -1; grid-row: 1; margin: 0 52px 0 0; }
  .mm-x { top: 16px; right: 16px; width: 44px; height: 44px; }

  /* The view chips and the playlists are ONE strip: chips first, the edge fade says there is more. */
  .mm-strip {
    display: flex; flex-direction: row; align-items: center; gap: 6px; grid-column: 1 / 3; grid-row: 2; min-width: 0;
    overflow-x: auto; overflow-y: hidden;
    scrollbar-width: none; overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
    --fade-l: 0px; --fade-r: 0px;
    -webkit-mask-image: linear-gradient(to right, transparent 0, black var(--fade-l), black calc(100% - var(--fade-r)), transparent 100%);
    mask-image: linear-gradient(to right, transparent 0, black var(--fade-l), black calc(100% - var(--fade-r)), transparent 100%);
  }
  .mm-strip.fade-l { --fade-l: 28px; }
  .mm-strip.fade-r { --fade-r: 28px; }
  .mm-strip::-webkit-scrollbar { display: none; }
  .mm-views { flex: 0 0 auto; flex-direction: row; gap: 6px; }
  .mm-nav {
    width: auto; flex: 0 0 auto; border-radius: var(--edge-pill);
    background: var(--bg-input); padding: 8px 12px; min-height: 44px;
  }
  .mm-lists { flex: 0 0 auto; flex-direction: row; gap: 6px; }
  .mm-lists > li { flex: 0 0 auto; max-width: 220px; display: flex; }
  .mm-lists .mm-nav { width: 100%; }
  /* New playlist keeps the strip's right end: the chips and their fade stop before it. */
  .mm-mini.mm-newpin {
    display: grid; place-items: center; grid-column: 3; grid-row: 2;
    width: 44px; height: 44px; border-radius: 50%; background: var(--bg-input);
  }
  /* Naming a playlist takes its own line under the strip, which goes on scrolling. */
  .mm-newlist { grid-column: 1 / -1; grid-row: 3; flex-direction: row; align-items: center; gap: 6px; padding: 0; }
  .mm-newlist .mm-in { min-height: 44px; min-width: 0; }
  .mm-newlist-acts { flex-shrink: 0; }
  /* The meter and the empty note are what a phone can do without. */
  .mm-railempty, .mm-space { display: none; }

  /* ── centre: the library ───────────────────────────────────────────── */
  /* The text beside the cover is a grid so the actions can drop to a row of
     their own below it: beside the cover there is 190px, and Play with three
     or four round buttons needs more than that. */
  .mm-head {
    display: grid; grid-template-columns: 92px minmax(0, 1fr);
    grid-template-rows: 1fr auto auto auto; gap: 0 14px;
    padding: 16px 16px 14px;
  }
  .mm-headtext { display: contents; }
  .mm-art { grid-column: 1; grid-row: 1 / 4; width: 92px; height: 92px; }
  .mm-kind { grid-column: 2; grid-row: 1; align-self: end; }
  .mm-title { grid-column: 2; grid-row: 2; font-size: 26px; margin-top: 2px; }
  .mm-sub { grid-column: 2; grid-row: 3; margin-top: 4px; }
  .mm-headacts { grid-column: 1 / -1; grid-row: 4; margin-top: 14px; gap: 4px; flex-wrap: wrap; }
  .mm-play { flex: 0 0 auto; white-space: nowrap; padding: 12px 18px; min-height: 44px; justify-content: center; }
  .mm-ghost { flex: 0 0 auto; }
  /* 44px, a step above the 40px every narrow screen gets: these are thumbs. */
  .mm-icon, .mm-num { width: 44px; height: 44px; }
  .mm-search, .mm-search-in { min-height: 44px; }

  .mm-table { padding: 0 8px 16px; }
  /* Names were truncating to four characters. The row is play, the name, the
     time and ONE menu button: every action a row has in a single 44px target
     (it opens what a long press opens), instead of three squeezed to 21px. */
  .mm-tr { grid-template-columns: 44px minmax(0, 1fr) 40px auto; gap: 6px; padding: 0 4px; }
  .mm-row { height: 64px; }
  .mm-thumb { width: 32px; height: 32px; }
  .mm-cell { gap: 8px; }
  .mm-link, .mm-err { margin-inline: 16px; padding-inline: 16px; }
  .mm-in { min-height: 44px; }
  .mm-go, .mm-flat { min-height: 44px; padding-inline: 16px; }
  .mm-bandleave { height: 44px; }

  /* ── bottom: now playing, seek, transport ──────────────────────────── */
  /*
   * Three rows rather than three columns. A phone is 336px of footer: five
   * transport buttons take 244 of them, which left the title 28px. Stacked,
   * the title gets the row, Queue sits beside it where its count reads as
   * "what is next", the seek bar is as wide as it can be, and the transport
   * is spread across the bottom where the thumb rests.
   */
  .mm-foot {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "now aside" "scrub scrub" "keys keys";
    gap: 2px 8px; height: auto;
    padding: 12px 16px calc(14px + var(--mm-inset));
  }
  .mm-now { grid-area: now; gap: 10px; }
  .mm-idle { display: contents; }
  .mm-nowart { width: 48px; height: 48px; }
  .mm-nowtitle { font-size: 15px; }
  .mm-aside { grid-area: aside; }
  /* Volume is the hardware buttons here, and "only you" is said by the call
     rail above. Queue is the one control the aside still has to carry. */
  .mm-only, .mm-volico, .mm-vol { display: none; }
  .mm-aside .mm-qbadge { top: 6px; right: 4px; }
  .mm-deck { display: contents; }
  .mm-scrub { grid-area: scrub; gap: 10px; }
  .mm-keys {
    grid-area: keys; justify-self: center; width: 100%; max-width: 340px;
    justify-content: space-between; gap: 8px;
  }
  .mm-pp { width: 56px; height: 56px; }
  .mm-pill { height: 44px; padding: 0 14px; }
  .mm-pill.grow { flex: 1; justify-content: center; }
  .mm-pill.leave { width: 44px; padding: 0; justify-content: center; }
  .mm-pill.leave .mm-pilltext { display: none; }

  /* A seek bar to drag: the 44px box is the hit area, the 4px rail is what
     you see. It paints its own fill from --p, so progress reads at a glance
     the way a thin bar does, and the thumb is only as big as a thumb needs. */
  .mm-seek {
    -webkit-appearance: none; appearance: none; background: transparent;
    height: 44px; margin: 0; padding: 0;
  }
  .mm-seek::-webkit-slider-runnable-track {
    height: 4px; border-radius: var(--edge-pill);
    background: linear-gradient(to right, var(--art-accent, var(--accent)) var(--p, 0%), var(--track) var(--p, 0%));
  }
  .mm-seek::-webkit-slider-thumb {
    -webkit-appearance: none; appearance: none;
    width: 16px; height: 16px; margin-top: -6px; border: none; border-radius: 50%;
    background: var(--text-strong); box-shadow: var(--shadow-xs);
  }
  .mm-seek:active::-webkit-slider-thumb { transform: scale(1.25); }
  .mm-seek::-moz-range-track { height: 4px; border-radius: var(--edge-pill); background: var(--track); }
  .mm-seek::-moz-range-progress { height: 4px; border-radius: var(--edge-pill); background: var(--art-accent, var(--accent)); }
  .mm-seek::-moz-range-thumb { width: 16px; height: 16px; border: none; border-radius: 50%; background: var(--text-strong); }
}

/* A short phone cannot spend this much on chrome and still show a track. */
@media (max-width: 680px) and (max-height: 700px) {
  .mm-head { padding: 10px 16px 10px; }
  .mm-headacts { margin-top: 10px; }
  .mm-foot { padding-top: 8px; }
  .mm-nowart { width: 40px; height: 40px; }
}

@media (prefers-reduced-motion: reduce) {
  .mm-nav, .mm-ghost, .mm-icon, .mm-go, .mm-flat, .mm-bar > span, .mm-play { transition: none; }
  .mm-spin { animation: none; }
}
</style>
