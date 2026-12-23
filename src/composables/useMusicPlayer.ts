/**
 * The local music player.
 *
 * It decides nothing. What plays next, what previous means, what shuffle
 * does — all of that is musicQueue.ts, which is pure and tested. This file
 * does what the queue says: owns the one audio element, fetches and caches
 * the audio, tells the OS what is playing, and remembers where you were.
 *
 * ## The element belongs to the session, not to a view
 *
 * It is created with `new Audio()` and never attached to the document. It
 * used to live inside the music modal, so closing the modal stopped the
 * music and reopening it started the song over.
 *
 * ## Why the audio is fetched rather than given to `src`
 *
 * The stream route is behind requireAuth, which reads a Bearer header, and
 * an audio element cannot send one — so `src` pointing at the route 401s.
 * The bytes are fetched with the token and played from a blob.
 *
 * That means a song downloads before it plays, and that used to be audible
 * as a silent gap every time a song ended, or you skipped, or clicked a
 * queue entry. Two things close it: the next song is fetched while the
 * current one plays, and the last few songs stay cached, so going back is
 * instant.
 */
import { reactive, computed, watch } from 'vue'
import { useAuth } from './useAuth'
import { library, trackAudioUrl, type LibTrack } from './useMusicLibrary'
import { onYield, takeAudio, release as releaseFocus } from './audioFocus'
import * as Q from './musicQueue'
import { musicChannel, listenToMusic } from './useMusic'
import { askToLeave } from './leavePrompt'
import { pushToast } from './useToasts'

export type { RepeatMode, QueueContext, QueueTarget } from './musicQueue'

const rng: Q.Rng = Math.random

/** The queue, as musicQueue defines it. Replaced wholesale by each step. */
export const queue = reactive(Q.emptyQueue<LibTrack>()) as Q.QueueState<LibTrack>

const apply = (s: Q.QueueState<LibTrack>): void => { Object.assign(queue, s) }

/**
 * What the views read. `current`, `shuffle` and `repeat` are the queue's —
 * exposed as getters rather than copied, because a copy is a second source
 * of truth and the two would eventually disagree.
 */
export const player = reactive({
  get current(): LibTrack | null { return queue.current },
  get shuffle(): boolean { return queue.shuffle },
  get repeat(): Q.RepeatMode { return queue.repeat },
  paused: true,
  /** Seconds, from the element's own timeupdate. */
  at: 0,
  duration: 0,
  volume: 0.8,
  muted: false,
  /** The id being fetched, so its row can show it is working. */
  loadingId: null as string | null,
  error: '',
})

// ── the element ─────────────────────────────────────────────────────────────

let el: HTMLAudioElement | null = null
/** The object URL the element is playing. Never revoked while it is. */
let elUrl: string | null = null
/** A place to start at, applied once the song actually loads: where a restored
 *  one was left, or where you dragged to. Always the current song's. */
let pendingSeek: number | null = null
/** Consecutive failures, so an unplayable list stops instead of spinning. */
let failures = 0

const effectiveVolume = (): number => (player.muted ? 0 : player.volume)

/** Created on first use: most sessions never play anything. */
const element = (): HTMLAudioElement => {
  if (el) return el
  el = new Audio()
  el.preload = 'auto'
  el.volume = effectiveVolume()

  el.addEventListener('play', () => { player.paused = false; mediaState() })
  el.addEventListener('pause', () => { player.paused = true; mediaState(); persistSoon() })
  el.addEventListener('playing', () => { failures = 0 })
  el.addEventListener('timeupdate', onTime)
  el.addEventListener('loadedmetadata', () => {
    if (!el) return
    if (Number.isFinite(el.duration)) player.duration = el.duration
    if (pendingSeek !== null) { el.currentTime = pendingSeek; pendingSeek = null }
  })
  el.addEventListener('ended', () => { void act(Q.next(queue, 'ended', rng)) })
  el.addEventListener('error', () => {
    // Only a real decode failure of the song we chose. Clearing the source
    // on purpose fires this too, and that is not a failure.
    if (el?.src && el.src === elUrl && queue.current) onFailure(queue.current, couldNotPlay(queue.current))
  })
  return el
}

// Tuning into a music channel stops the preview — one thing at a time.
onYield('preview', () => { el?.pause() })

// ── fetching and the cache ──────────────────────────────────────────────────

/**
 * The last few songs, by id, as object URLs.
 *
 * Six makes previous, re-jumping and a short repeat instant, and costs tens
 * of megabytes at Opus bitrates rather than hundreds. Map iteration order is
 * insertion order, so re-inserting on use makes this least-recently-used
 * without a second structure.
 */
const MAX_CACHED = 6
const cache = new Map<string, string>()

interface Load { promise: Promise<string>; ctrl: AbortController }
const loads = new Map<string, Load>()

/** The two songs worth downloading right now. Anything else is aborted. */
let wantPlay: string | null = null
let wantNext: string | null = null

const remember = (id: string, url: string): void => {
  cache.delete(id)
  cache.set(id, url)
  for (const [oldId, oldUrl] of cache) {
    if (cache.size <= MAX_CACHED) break
    if (oldUrl === elUrl || oldId === wantPlay || oldId === wantNext) continue
    URL.revokeObjectURL(oldUrl)
    cache.delete(oldId)
  }
}

/**
 * A download that gave no song, and how: `taken` was answered 409, `cut` had
 * begun and broke off, `failed` is everything else. See load() for why the
 * first two matter. The message is what the server said to the person, if it
 * said anything.
 */
class LoadError extends Error {
  constructor(readonly how: 'taken' | 'cut' | 'failed', message = '') { super(message) }
}

/** A song that is gone and a server that is full are said in words worth showing. Other refusals are not for the person. */
const saidBy = async (res: Response): Promise<string> => {
  if (res.status !== 404 && res.status !== 503) return ''
  const body = await res.json().catch(() => null) as { message?: unknown } | null
  return typeof body?.message === 'string' ? body.message : ''
}

/**
 * One download per song, however many callers want it.
 *
 * The prefetch and a click usually ask for the same song at the same moment
 * — prefetch fetches exactly what you are about to want — so they share one
 * request rather than racing two.
 */
const urlFor = (t: LibTrack): Promise<string> => {
  const hit = cache.get(t.id)
  if (hit) { remember(t.id, hit); return Promise.resolve(hit) }
  const pending = loads.get(t.id)
  if (pending) return pending.promise

  const ctrl = new AbortController()
  const promise = (async () => {
    const { accessToken } = useAuth()
    const res = await fetch(trackAudioUrl(t.id, { hit: t.hit }), {
      headers: accessToken.value ? { Authorization: `Bearer ${accessToken.value}` } : {},
      credentials: 'include',
      signal: ctrl.signal,
    })
    if (!res.ok) throw new LoadError(res.status === 409 ? 'taken' : 'failed', await saidBy(res))
    const song = await res.blob().catch((err: Error) => {
      throw ctrl.signal.aborted ? err : new LoadError('cut')
    })
    const url = URL.createObjectURL(song)
    remember(t.id, url)
    return url
  })()
  loads.set(t.id, { promise, ctrl })
  promise
    .finally(() => { if (loads.get(t.id)?.promise === promise) loads.delete(t.id) })
    .catch(() => { /* reported by whoever awaited it */ })
  return promise
}

/**
 * Abort what nobody wants any more. Mashing next ten times should download
 * the song you landed on, not all ten.
 */
const sweep = (): void => {
  for (const [id, l] of loads) if (id !== wantPlay && id !== wantNext) l.ctrl.abort()
}

/**
 * Start downloading whatever will play when this song ends.
 *
 * Not while this song is itself on its way: a private music db song is
 * streamed for one member at a time, so asking for the next one would cut the
 * one they are waiting for. load() comes back here once it is in, and reads the
 * queue as it is by then.
 *
 * Nor while nothing is loaded: a stopped player has no song about to end, and
 * the stream may be another device's by now.
 */
const prefetch = (): void => {
  if (!elUrl || (wantPlay !== null && loads.has(wantPlay))) return
  const n = Q.peek(queue)
  wantNext = n?.id ?? null
  sweep()
  if (n && !cache.has(n.id)) urlFor(n).catch(() => { /* retried when reached */ })
}

// ── doing what the queue says ───────────────────────────────────────────────

/**
 * What became of one request to play, whatever the player went on to do.
 *
 *  playing   it is
 *  already   it was playing already, and plays on: see playSong()
 *  paused    it is loaded, or left as it was, and quiet
 *  replaced  it never got to start: the player was closed, another song was
 *            chosen, or you stayed in the channel you were asked about
 *  taken     another of your devices has the private music db stream
 *  cut       it began to arrive and broke off
 *  failed    any other way of not playing
 *
 * Returned rather than read back from the player: by the time a failure is
 * known the player may be on to the next song, with an error of its own.
 */
export type Played =
  | { how: 'playing' | 'already' | 'paused' | 'replaced' }
  | { how: 'taken' | 'cut' | 'failed'; why: string }

let seq = 0
/** The newest load(), for an older one of the same song to answer with. */
let latest: Promise<Played> = Promise.resolve({ how: 'paused' })
/** The load() whose song failed last. The element can say so before play() does, and the player has moved on by then. */
let failed: { call: number; why: string } | null = null

/** Paused in the moment it was about to start, which play() reports as an error. */
const dropped = (err: unknown): boolean => (err as Error)?.name === 'AbortError'

const safePlay = async (): Promise<Played> => {
  if (!el?.src || !queue.current) return { how: 'paused' }
  const t = queue.current
  takeAudio('preview')
  try { await el.play(); return { how: 'playing' } } catch (err) {
    player.paused = true
    return dropped(err) ? { how: 'paused' } : { how: 'failed', why: couldNotPlay(t) }
  }
}

const act = async (step: Q.Step<LibTrack>): Promise<Played> => {
  const t = step.track
  if (t && t.id !== queue.current?.id) pendingSeek = null
  apply(step.state)
  const a = element()

  if (step.action === 'stop' || !t) { a.pause(); persistSoon(); return { how: 'paused' } }
  if (step.action === 'restart') { a.currentTime = 0; return safePlay() }
  return latest = load(a, t, step.action)
}

/** Fetch a song and play it, or with `cue` only have it ready. */
const load = async (a: HTMLAudioElement, t: LibTrack, action: 'play' | 'cue'): Promise<Played> => {
  const mine = ++seq
  /** For when this is no longer the newest load(). */
  const overtaken = (): Played | Promise<Played> =>
    failed?.call === mine ? { how: 'failed', why: failed.why }
    : wantPlay === t.id ? latest
    : { how: 'replaced' }
  const cached = cache.get(t.id)
  wantPlay = t.id
  // The same rule the other way round: an early download still running gives
  // way to the song you asked for, unless it is that song.
  if (!cached) wantNext = null
  sweep()
  if (action === 'play') takeAudio('preview')
  player.error = ''

  player.loadingId = cached ? null : t.id
  // A different song stops now rather than playing on under a spinner: you
  // asked for something else. A cached one swaps with no gap at all.
  if (!cached || cached !== elUrl) a.pause()

  try {
    const url = await urlFor(t)
    if (mine !== seq) return overtaken()
    // The length is set with the source, and corrected by the element once it
    // has read the song. The same source again keeps what the element found:
    // it does not read it twice, and not every song says how long it is.
    if (elUrl !== url) { a.src = url; elUrl = url; player.duration = t.durationSec }
    player.at = pendingSeek ?? 0
    mediaMeta(t)
    if (action === 'play') await a.play()
    else a.currentTime = 0
    if (mine !== seq) return overtaken()
    persistSoon()
    prefetch()
    return { how: action === 'play' ? 'playing' : 'paused' }
  } catch (err) {
    if (mine !== seq) return overtaken()
    if (dropped(err)) return { how: 'paused' }
    /*
     * A private music db song plays on one of a member's devices at a time.
     * Taken over by another, or cut off by it part way, this one stops: going
     * on to the next song would cut the other device off in its turn, and the
     * two would skip each other's songs for as long as both had any.
     */
    const how = t.source === 'catalog' && err instanceof LoadError ? err.how : 'failed'
    const why = how === 'taken' ? 'Playing somewhere else now.'
      : (err instanceof LoadError && err.message) || couldNotPlay(t)
    if (how === 'failed') onFailure(t, why)
    else halt(t, why)
    return { how, why }
  } finally {
    if (mine === seq) player.loadingId = null
  }
}

const couldNotPlay = (t: LibTrack): string => `“${t.title}” could not be played.`

/**
 * Stop at this song and say why. It stays in the player with the queue as it
 * was, so play asks for it again, from the same place if it had one. Unloaded
 * rather than paused: the element still holds the song before it, and play
 * would carry on with that one.
 */
const halt = (t: LibTrack, why: string): void => {
  const place = pendingSeek
  unload()
  pendingSeek = place
  player.at = place ?? 0
  player.duration = t.durationSec
  player.error = why
  pushToast(why)
  persistSoon()
}

const onFailure = (t: LibTrack, why: string): void => {
  failures++
  failed = { call: seq, why }
  // Skip it, but not forever: if everything fails — the server is down, the
  // session expired — the list has to stop rather than spin through itself.
  // And never to the same song: a list of one would only ask for it again.
  const step = failures < 3 ? Q.next(queue, 'skip', rng) : null
  if (!step?.track || step.track.id === t.id) { halt(t, why); return }
  player.paused = true
  void act(step)
}

/** After anything that changes what comes next. */
const changed = (): void => { if (queue.current) prefetch(); persistSoon() }

// ── controls ────────────────────────────────────────────────────────────────

/**
 * Before anything plays just for you: if you are in a channel, ask.
 *
 * Yes leaves the channel here, before the song is asked for, so the leave
 * cue lands first and nothing below has to know channels exist. No leaves
 * everything as it was — including the queue, which is why this runs
 * before a step is computed rather than inside act().
 *
 * Every entry point that can START your own playback goes through this.
 * The end-of-song advance does not: it only fires while your own song is
 * playing, which means you are not in a channel.
 */
export const okToPlaySolo = async (what: string): Promise<boolean> => {
  const ch = musicChannel.value
  if (!ch) return true
  if (!(await askToLeave(ch.name, what))) return false
  if (musicChannel.value?.id === ch.id) listenToMusic(null)
  return true
}

/**
 * Play a list from one of its tracks — a click in the library or a playlist.
 *
 * Clicking the song that is already loaded, from the same list, is a toggle
 * rather than a restart: that row is the pause button for what it plays. The
 * same song in the same place, both: a playlist can hold one song twice, and
 * a list can change under the player (a heart taken off, an upload on top)
 * and put another song where the playing one was.
 */
export const playFrom = async (tracks: LibTrack[], index: number, context: Q.QueueContext): Promise<void> => {
  await startFrom(tracks, index, context)
}

/**
 * Play this song, and never pause it: what a command means by it, where a click
 * on its row is a toggle. The song you have on (the same one, from any list)
 * plays on as it is; paused, stopped or still on its way, it carries on in the
 * list it is in. Any other song starts its list, as a click does.
 */
export const playSong = async (tracks: LibTrack[], index: number, context: Q.QueueContext): Promise<Played> => {
  const t = tracks[index]
  if (!t || queue.current?.id !== t.id) return startFrom(tracks, index, context)
  if (el?.src && !player.paused && player.loadingId !== t.id) return { how: 'already' }
  if (!(await okToPlaySolo(t.title))) return { how: 'replaced' }
  return act({ state: queue, track: queue.current, action: 'play' })
}

/** playFrom, for a caller that has to say what came of it. */
export const startFrom = async (tracks: LibTrack[], index: number, context: Q.QueueContext): Promise<Played> => {
  const same = queue.context?.key === context.key
    && !queue.fromManual
    && queue.pos >= 0
    && queue.order[queue.pos] === index
    && queue.current?.id === tracks[index]?.id
    && !!el?.src
  // Pausing what you are playing never needs asking.
  if (same && !player.paused) return toggle()
  if (!(await okToPlaySolo(tracks[index]?.title ?? 'this song'))) return { how: 'replaced' }
  if (same) return toggle()
  return act(Q.start(queue, tracks, context, index, rng))
}

export const toggle = async (): Promise<Played> => {
  if (!queue.current) return { how: 'paused' }
  if (el?.src && !player.paused) { el.pause(); return { how: 'paused' } }
  if (!(await okToPlaySolo(queue.current.title))) return { how: 'replaced' }
  // Restored from a previous session and not loaded yet, or stopped by a failure.
  if (!el?.src) return act({ state: queue, track: queue.current, action: 'play' })
  return safePlay()
}

export const resume = async (): Promise<void> => { if (player.paused) await toggle() }
export const pause = (): void => { el?.pause() }

export const next = async (): Promise<void> => {
  if (!(await okToPlaySolo('your own queue'))) return
  await act(Q.next(queue, 'skip', rng))
}
export const previous = async (): Promise<void> => {
  if (!(await okToPlaySolo('your own queue'))) return
  await act(Q.previous(queue, el?.currentTime ?? player.at))
}
export const jumpTo = async (target: Q.QueueTarget): Promise<void> => {
  if (!(await okToPlaySolo('your own queue'))) return
  await act(Q.jump(queue, target))
}

export const seek = (sec: number): void => {
  if (!Number.isFinite(sec)) return
  player.at = sec
  if (el?.src) el.currentTime = sec
  else pendingSeek = sec
}

export const setVolume = (v: number): void => {
  player.volume = Math.min(1, Math.max(0, v))
  player.muted = player.volume === 0
  if (el) el.volume = effectiveVolume()
  persistSoon()
}

export const toggleMute = (): void => {
  player.muted = !player.muted
  if (el) el.volume = effectiveVolume()
  persistSoon()
}

export const toggleShuffle = (): void => { apply(Q.setShuffle(queue, !queue.shuffle, rng)); changed() }
export const setShuffleOn = (): void => { apply(Q.setShuffle(queue, true, rng)); changed() }
export const cycleRepeat = (): void => { apply(Q.cycleRepeat(queue)); changed() }

export const playNext = (t: LibTrack): void => { apply(Q.enqueue(queue, t, 'next')); changed() }
export const addToQueue = (t: LibTrack): void => { apply(Q.enqueue(queue, t, 'last')); changed() }
/**
 * Several songs at the end of your queue, in the order given: the library's
 * bulk "Add to your queue". One edit to the queue, so it is saved and its new
 * head fetched once rather than once a song.
 */
export const addAllToQueue = (tracks: LibTrack[]): void => {
  if (!tracks.length) return
  let s: Q.QueueState<LibTrack> = queue
  for (const t of tracks) s = Q.enqueue(s, t, 'last')
  apply(s)
  changed()
}
export const removeFromQueue = (index: number): void => { apply(Q.unqueue(queue, index)); changed() }
/** Several of your queued songs, by place: the drawer's bulk Remove. One edit, so one save. */
export const removeManyFromQueue = (indices: readonly number[]): void => {
  const s = Q.unqueueMany(queue, indices)
  if (s.manual === queue.manual) return
  apply(s)
  changed()
}
export const clearQueue = (): void => { apply(Q.clearManual(queue)); changed() }

/**
 * Move a song you queued up or down your queue: the drawer's drag handle and
 * its arrow keys. Through changed(), like every other edit to what comes
 * next, so the new head is the one fetched early and the order survives a
 * reload. A move that goes nowhere changes nothing and saves nothing.
 */
export const moveInQueue = (from: number, to: number): void => {
  const s = Q.moveManual(queue, from, to)
  if (s.manual === queue.manual) return
  apply(s)
  changed()
}

/**
 * Silence and unload, without touching the queue. A song still on its way is
 * let go of too: it would start by itself in a player that has been closed,
 * and until then it holds the member's one private music db stream.
 */
const unload = (): void => {
  seq++
  wantPlay = wantNext = null
  sweep()
  player.loadingId = null
  if (el) { el.pause(); el.removeAttribute('src'); el.load() }
  elUrl = null
  pendingSeek = null
  player.at = 0
  player.duration = 0
  player.paused = true
  releaseFocus('preview')
  clearMedia()
}

/**
 * The mini player's close button: stop, and put the strip away.
 *
 * It used to remove the song from the queue entirely, so dismissing the
 * strip deleted a track from the list you were playing. Stopping is not
 * deleting; the list is left exactly as it was.
 */
export const stop = (): void => {
  unload()
  apply({ ...queue, current: null, fromManual: false })
  persistSoon()
}

/** A track was deleted from the library. Every copy leaves the queue. */
export const forget = (trackId: string): void => {
  const wasPlaying = queue.current?.id === trackId
  apply(Q.drop(queue, trackId))
  if (wasPlaying) unload()
  const url = cache.get(trackId)
  if (url && url !== elUrl) { URL.revokeObjectURL(url); cache.delete(trackId) }
  changed()
}

export const queueView = computed(() => Q.upNext(queue))
export const hasPlayer = computed(() => queue.current !== null)

// ── the OS and browser media controls ───────────────────────────────────────

const mediaMeta = (t: LibTrack): void => {
  if (!('mediaSession' in navigator)) return
  bindHandlers()
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist || 'Unknown artist',
      album: t.album || 'Skycord',
      artwork: t.cover ? [{ src: t.cover, sizes: '320x320', type: 'image/webp' }] : [],
    })
  } catch { /* a browser without MediaMetadata still plays */ }
}

const mediaState = (): void => {
  if (!('mediaSession' in navigator)) return
  try { navigator.mediaSession.playbackState = player.paused ? 'paused' : 'playing' } catch { /* ignore */ }
}

const clearMedia = (): void => {
  if (!('mediaSession' in navigator)) return
  try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none' } catch { /* ignore */ }
}

let handlersBound = false
const bindHandlers = (): void => {
  if (handlersBound || !('mediaSession' in navigator)) return
  handlersBound = true
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler): void => {
    try { navigator.mediaSession.setActionHandler(action, fn) } catch { /* unsupported */ }
  }
  set('play', () => { void resume() })
  set('pause', () => pause())
  set('nexttrack', () => { void next() })
  set('previoustrack', () => { void previous() })
  set('seekto', d => { if (typeof d.seekTime === 'number') seek(d.seekTime) })
}

let lastSave = 0
function onTime(): void {
  if (!el) return
  player.at = el.currentTime
  try {
    navigator.mediaSession?.setPositionState?.({
      duration: Number.isFinite(el.duration) ? el.duration : player.duration,
      position: el.currentTime,
      playbackRate: 1,
    })
  } catch { /* duration not known yet */ }
  if (Date.now() - lastSave > 5000) persistNow()
}

// ── remembering ─────────────────────────────────────────────────────────────

/**
 * The queue, the position and the preferences, per account.
 *
 * A convenience, not state anything else relies on: it lives in this
 * browser, it can be empty or unreadable at any time, and every read and
 * write is guarded so a full or blocked storage just means starting fresh.
 * Keyed by user, so signing in as someone else never resumes the last
 * person's list.
 */
const KEY = 'sykord_music_player'
let storageKey: string | null = null

interface Saved {
  v: 1
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: Q.RepeatMode
  resume: null | {
    context: Q.QueueContext | null
    tracks: LibTrack[]
    order: number[]
    pos: number
    manual: LibTrack[]
    current: LibTrack | null
    fromManual: boolean
    at: number
  }
}

/**
 * Covers are data URIs of up to a few hundred KB. A long list of them would
 * exceed the storage quota, so they are saved without and refilled from the
 * library when it loads. The playing song keeps its cover if it is small,
 * so the mini player is not blank after a reload.
 */
const slim = (t: LibTrack): LibTrack => ({ ...t, cover: null })

const persistNow = (): void => {
  lastSave = Date.now()
  if (!storageKey) return
  const c = queue.current
  const saved: Saved = {
    v: 1,
    volume: player.volume, muted: player.muted, shuffle: queue.shuffle, repeat: queue.repeat,
    resume: (c || queue.tracks.length) ? {
      context: queue.context,
      tracks: queue.tracks.map(slim),
      order: [...queue.order],
      pos: queue.pos,
      manual: queue.manual.map(slim),
      current: c ? (c.cover && c.cover.length < 120_000 ? { ...c } : slim(c)) : null,
      fromManual: queue.fromManual,
      at: player.at,
    } : null,
  }
  try { localStorage.setItem(storageKey, JSON.stringify(saved)) } catch { /* full, or private mode */ }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
const persistSoon = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(persistNow, 300)
}

/** A stored queue is only trusted if it is internally consistent. */
const coherent = (r: NonNullable<Saved['resume']>): boolean =>
  Array.isArray(r.tracks) && Array.isArray(r.order) && Array.isArray(r.manual)
  && r.order.length === r.tracks.length
  && r.order.every(i => Number.isInteger(i) && i >= 0 && i < r.tracks.length)
  && Number.isInteger(r.pos) && r.pos >= -1 && r.pos < r.order.length

const restore = (key: string): void => {
  storageKey = key
  let s: Saved | null = null
  try { s = JSON.parse(localStorage.getItem(key) || 'null') as Saved | null } catch { s = null }
  if (!s || s.v !== 1) return

  if (typeof s.volume === 'number') player.volume = Math.min(1, Math.max(0, s.volume))
  player.muted = !!s.muted
  if (el) el.volume = effectiveVolume()

  const r = s.resume && coherent(s.resume) ? s.resume : null
  apply({
    ...Q.emptyQueue<LibTrack>(),
    shuffle: !!s.shuffle,
    repeat: s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'off',
    ...(r ? {
      context: r.context, tracks: r.tracks, order: r.order, pos: r.pos,
      manual: r.manual, current: r.current, fromManual: !!r.fromManual,
    } : {}),
  })
  if (r?.current) {
    // Paused, at the position you left it. Nothing downloads until you
    // press play — opening the app should not start pulling audio.
    player.at = Number(r.at) || 0
    player.duration = r.current.durationSec
    player.paused = true
    pendingSeek = player.at || null
    mediaMeta(r.current)
  }
}

const { user } = useAuth()
watch(() => user.value?.id ?? null, (id, prev) => {
  if (prev && prev !== id) {
    // Save the outgoing account's place under its own key first, then go
    // quiet: the next person must not hear the last one's music.
    persistNow()
    unload()
    apply(Q.emptyQueue<LibTrack>())
  }
  storageKey = null
  if (id) restore(`${KEY}:${id}`)
}, { immediate: true })

/** Put covers back on songs that were saved without them. */
watch(() => library.tracks, list => {
  if (!list.length) return
  const byId = new Map(list.map(t => [t.id, t]))
  const fill = (t: LibTrack): LibTrack => {
    const found = byId.get(t.id)
    return !t.cover && found?.cover ? { ...t, cover: found.cover } : t
  }
  const needs = (t: LibTrack | null): boolean => !!t && !t.cover && !!byId.get(t.id)?.cover
  if (!needs(queue.current) && !queue.tracks.some(needs) && !queue.manual.some(needs)) return
  const hadNoCover = needs(queue.current)
  apply({
    ...queue,
    tracks: queue.tracks.map(fill),
    manual: queue.manual.map(fill),
    current: queue.current ? fill(queue.current) : null,
  })
  if (hadNoCover && queue.current) mediaMeta(queue.current)
})
