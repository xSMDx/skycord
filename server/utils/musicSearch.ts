/**
 * What stands between a member's search box and the catalog provider.
 *
 * The provider is somebody else's service, reached through the music service,
 * and every call to it costs the host something. So a search is remembered,
 * counted and bounded here, in the API's own memory (one API process, as the
 * rest of music is):
 *
 *  - **Searches** are cached by normalised query for 30 minutes. A cached
 *    answer costs nothing and counts toward nothing.
 *  - **Lookups by id** (a client names a song it saw in a search: queue it,
 *    save it, play it) are answered from what a search already returned, then
 *    from a 24-hour cache, and only then from the service. A lookup that has to
 *    reach the service is a search as far as the limits go, so ids are not a way
 *    around them. The one exception is the background lookup of a member's saved
 *    songs, for their covers, which is no member's search (see
 *    `warmCatalogCovers`).
 *  - **Limits** are sliding one-minute windows: 20 searches per member, and per
 *    instance what the source says it takes (120 when it names no limit). Over
 *    them, or when the source itself says it is busy, the catalog says `rate-limited` and the caller carries
 *    on with whatever it has (library hits).
 *  - **Covers** are fetched once through the service and kept, a hundred at a
 *    time, so no member's address reaches a third party and no picture is
 *    fetched twice. Fetches have windows of their own: 200 a minute per
 *    member, 600 per instance.
 *
 * Everything is bounded by a count, oldest out, so nothing here can grow
 * without limit however long the process runs or whatever members ask.
 *
 * **Autoplay** asks through here too (`autoplaySearch`, `autoplayTop`), out of
 * the same allowance and behind everyone else: it waits until half of a minute's
 * questions are free, so people always find room.
 *
 * The provider's opaque `data` stays in these caches and nowhere else: the
 * play step reads it back from here, and no response is built from a
 * ProviderTrack except through `catalogHit`, which names every field it copies.
 * Nothing in this file logs what was asked for or what was answered.
 */
import {
  catalogSearch, catalogTop, catalogTracks, catalogCover, catalogStatusFresh, catalogPerMinute,
  type CatalogStatus, type ProviderTrack,
} from './musicService'
import { Track } from '../models/Track'
import type { Source } from '../sockets/musicState'

/** What the client renders for a song, wherever it came from. */
export type Hit = {
  source: 'library' | 'catalog'
  id: string
  title: string | null
  artist: string | null
  durationSec: number | null
  /** A library song's own cover, inline, as everywhere in the library. */
  cover: string | null
  /** A catalog song's cover, through this API; null when it has none. */
  coverPath: string | null
}

// ── Numbers ─────────────────────────────────────────────────────────────────

/** Songs per group in a search answer, and what the service is asked for. */
export const RESULTS_PER_GROUP = 20
/** `q`, in characters, after trimming and normalising. */
export const QUERY_MAX = 100

export const SEARCH_TTL_MS = 30 * 60_000
export const LOOKUP_TTL_MS = 24 * 60 * 60_000
/** Searches per member in any one minute, and per instance when the source names no limit of its own. */
export const SEARCHES_PER_MEMBER = 20
export const SEARCHES_PER_INSTANCE = 120
/** Covers fetched from the service per member and per instance in any one minute; kept ones are free. */
export const COVER_FETCHES_PER_MEMBER = 200
export const COVER_FETCHES_PER_INSTANCE = 600
const WINDOW_MS = 60_000
/** What Autoplay takes the instance's limit to be when the source names none: a careful guess, where people get 120. */
export const AUTOPLAY_PER_MINUTE = 20
/** How often a waiting question looks for room, and how long a source that said "too busy" is left alone. */
const AUTOPLAY_LOOK_MS = 1_000
const AUTOPLAY_BUSY_MS = 10_000
/** Popular songs asked for per singer, and the singers they are kept for (up to 2 KB of provider data a song). */
export const TOP_SONGS = 40
const MAX_TOPS = 200
/** Names kept with the singer they turned out to be. */
const MAX_SINGERS = 1_000

/**
 * Queries kept, and with them the ids of the songs they returned: room for
 * every id of every cached query, so an id a member was shown is never let go
 * while the search that showed it is still cached. At its fullest (500 queries
 * of 20 songs, each song carrying up to 2 KB of provider data) this is on the
 * order of 25 MB, and in practice a fraction of it.
 */
export const MAX_QUERIES = 500
export const MAX_SEARCH_IDS = MAX_QUERIES * RESULTS_PER_GROUP
/** Songs kept from lookups by id. */
export const MAX_LOOKUPS = 5_000
/** Cover pictures kept (the service's own cap is 512 KB each: 50 MB at the most, a few MB in practice). */
export const MAX_COVERS = 100
/** Ids sent to the service in one lookup (its own limit). Any more are simply not looked up. */
export const LOOKUP_BATCH = 50
/** The service refuses an id longer than this. */
const MAX_ID_LENGTH = 300

/** A cover id: what the provider's ids are expected to look like, and all the cover route will take. */
export const COVER_ID = /^[A-Za-z0-9_-]{1,64}$/

// ── The small parts ─────────────────────────────────────────────────────────

/**
 * A map with a size limit and, optionally, a lifetime.
 *
 * Oldest out: setting a key that is already there makes it the newest. With a
 * lifetime every entry lives as long as every other, so insertion order is
 * expiry order and what has run out can be found at the front, without a timer
 * or a sweep of the whole map. With `lru` a read makes an entry the newest
 * too; that is for a cache with no lifetime (the two cannot be mixed).
 */
export class BoundedCache<V> {
  private readonly entries = new Map<string, { value: V; until: number }>()
  constructor(private readonly opts: { max: number; ttlMs?: number; now: () => number; lru?: boolean }) {}

  /** Entries that are still good. */
  get size(): number {
    this.purge()
    return this.entries.size
  }

  get(key: string): V | undefined {
    const e = this.entries.get(key)
    if (!e) return undefined
    if (e.until <= this.opts.now()) { this.entries.delete(key); return undefined }
    if (this.opts.lru) { this.entries.delete(key); this.entries.set(key, e) }
    return e.value
  }

  set(key: string, value: V): void {
    this.entries.delete(key)
    this.entries.set(key, { value, until: this.opts.ttlMs === undefined ? Infinity : this.opts.now() + this.opts.ttlMs })
    this.purge()
    while (this.entries.size > this.opts.max) {
      this.entries.delete(this.entries.keys().next().value as string)
    }
  }

  clear(): void { this.entries.clear() }

  /** What has run out is at the front; stop at the first that has not. */
  private purge(): void {
    const at = this.opts.now()
    for (const [key, e] of this.entries) {
      if (e.until > at) break
      this.entries.delete(key)
    }
  }
}

/**
 * At most `limit` things per key in any `windowMs`, counted exactly (a list of
 * moments per key) and not by the clock's minutes, so spending a window's worth
 * either side of a boundary does not double it.
 *
 * `room` looks and `record` counts, separately, so that a caller with two
 * windows to satisfy can look at both before using a slot of either. Keys that
 * have gone quiet are dropped at most once a window, so the map is as large as
 * the number of keys active in the last minute and no larger.
 */
export class SlidingWindow {
  private readonly stamps = new Map<string, number[]>()
  private swept: number
  /** `limit` may be a function, for a limit that is learned and can change while the window runs. */
  constructor(private readonly limit: number | (() => number), private readonly windowMs: number, private readonly now: () => number) {
    this.swept = now()
  }

  get size(): number { return this.stamps.size }

  room(key: string): boolean {
    return this.count(key) < (typeof this.limit === 'number' ? this.limit : this.limit())
  }

  /** How many were recorded in the last window. */
  count(key: string): number {
    this.sweep()
    const list = this.stamps.get(key)
    if (!list) return 0
    this.trim(list, this.now())
    return list.length
  }

  record(key: string): void {
    this.sweep()
    const at = this.now()
    const list = this.stamps.get(key) ?? []
    this.trim(list, at)
    list.push(at)
    this.stamps.set(key, list)
  }

  clear(): void { this.stamps.clear(); this.swept = this.now() }

  /** Moments are in time order, so what is too old is at the front. */
  private trim(list: number[], at: number): void {
    let old = 0
    while (old < list.length && list[old] <= at - this.windowMs) old++
    if (old) list.splice(0, old)
  }

  private sweep(): void {
    const at = this.now()
    if (at - this.swept < this.windowMs) return
    this.swept = at
    for (const [key, list] of this.stamps) {
      this.trim(list, at)
      if (!list.length) this.stamps.delete(key)
    }
  }
}

// ── State ───────────────────────────────────────────────────────────────────

/** The time everything here runs on. Tests move it; nothing else does. */
let clock: () => number = () => Date.now()
const now = () => clock()

type Cover = { type: string; body: Buffer }

const searches = new BoundedCache<ProviderTrack[]>({ max: MAX_QUERIES, ttlMs: SEARCH_TTL_MS, now })
/** Every song a cached search returned, by id: what a lookup and the cover route read first. */
const searchIds = new BoundedCache<ProviderTrack>({ max: MAX_SEARCH_IDS, ttlMs: SEARCH_TTL_MS, now })
const lookups = new BoundedCache<ProviderTrack>({ max: MAX_LOOKUPS, ttlMs: LOOKUP_TTL_MS, now })
/** A singer's popular songs, by the provider's id for them. */
const tops = new BoundedCache<ProviderTrack[]>({ max: MAX_TOPS, ttlMs: LOOKUP_TTL_MS, now })
/** A singer's name -> their id here, or null for one this source does not have. */
const singers = new BoundedCache<string | null>({ max: MAX_SINGERS, ttlMs: LOOKUP_TTL_MS, now })
const covers = new BoundedCache<Cover>({ max: MAX_COVERS, now, lru: true })
const coversInFlight = new Map<string, Promise<Cover | null>>()
const perMember = new SlidingWindow(SEARCHES_PER_MEMBER, WINDOW_MS, now)
const instanceLimit = (): number => catalogPerMinute() ?? SEARCHES_PER_INSTANCE
const perInstance = new SlidingWindow(instanceLimit, WINDOW_MS, now)
const coversPerMember = new SlidingWindow(COVER_FETCHES_PER_MEMBER, WINDOW_MS, now)
const coversPerInstance = new SlidingWindow(COVER_FETCHES_PER_INSTANCE, WINDOW_MS, now)
/** Ids a warm-up asked about lately: one the provider cannot describe is not asked about on every list. */
const warmed = new BoundedCache<true>({ max: MAX_LOOKUPS, ttlMs: WINDOW_MS, now })
/** Each member's running warm-up: a promise for its next step (a batch answered, or the end). */
const warmSteps = new Map<string, Promise<void>>()

/** Forget everything. For tests, which share one process. */
export const resetMusicSearch = (): void => {
  clock = () => Date.now()
  for (const c of [searches, searchIds, lookups, tops, singers, covers, warmed]) c.clear()
  coversInFlight.clear()
  warmSteps.clear()
  perMember.clear()
  perInstance.clear()
  coversPerMember.clear()
  coversPerInstance.clear()
}

/** Run on a clock of the test's own. */
export const setMusicSearchClock = (fn: () => number): void => { clock = fn }

/** How much is held, for the tests that check the bounds. */
export const musicSearchSizes = () => ({
  searches: searches.size, ids: searchIds.size, lookups: lookups.size, covers: covers.size,
})

// ── Queries ─────────────────────────────────────────────────────────────────

/** NFKC, lower case, trimmed, inner whitespace collapsed to one space. */
export const normaliseQuery = (q: string): string =>
  q.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

export type QueryCheck = { ok: true; key: string } | { ok: false; reason: string }

/**
 * Whether a member's query is one the service will take, and its normalised
 * form. The service answers 400 to a bad query and the client reads that as
 * "unavailable", so a typo must be caught here, where it can be said as a typo.
 *
 * Counted in characters, not UTF-16 units, as every other name in music is, and
 * counted twice: as typed (1 to 100 after trimming) and as it will be sent,
 * since normalising can make a character into several.
 */
export const checkQuery = (raw: unknown): QueryCheck => {
  const no = (reason: string): QueryCheck => ({ ok: false, reason })
  if (typeof raw !== 'string' || !raw.trim()) return no('Type something to search for.')
  const long = `That search is too long — ${QUERY_MAX} characters at most.`
  if ([...raw.trim()].length > QUERY_MAX) return no(long)
  const key = normaliseQuery(raw)
  if (!key) return no('Type something to search for.')
  if ([...key].length > QUERY_MAX) return no(long)
  if (CONTROL.test(key)) return no('That search has characters that are not allowed.')
  return { ok: true, key }
}

// ── Search ──────────────────────────────────────────────────────────────────

export type CatalogSearchAnswer =
  | { ok: true; tracks: ProviderTrack[] }
  | { ok: false; reason: 'rate-limited' | Exclude<CatalogStatus, 'ready'> }

/** A slot of the member's window and of the instance's, or neither. */
const takeSearch = (userId: string): boolean => {
  if (!perMember.room(userId) || !perInstance.room('*')) return false
  perMember.record(userId)
  perInstance.record('*')
  return true
}

const distinct = (tracks: ProviderTrack[]): ProviderTrack[] => {
  const seen = new Set<string>()
  return tracks.filter(t => !seen.has(t.id) && !!seen.add(t.id))
}

/** Ask the service, and keep what it says. The slot has been taken by now. */
const runSearch = async (key: string): Promise<ProviderTrack[] | 'busy' | null> => {
  const found = await catalogSearch(key, RESULTS_PER_GROUP)
  if (!Array.isArray(found)) return found
  const tracks = distinct(found).slice(0, RESULTS_PER_GROUP)
  searches.set(key, tracks)
  for (const t of tracks) searchIds.set(t.id, t)
  return tracks
}

/**
 * Search the catalog for a member.
 *
 * `absent` and `unavailable` when it cannot be searched (asked before anything
 * else, so a catalog that is down costs nobody a search); `rate-limited` when
 * this member or this instance has searched too much in the last minute, or the
 * source says it was. A cached answer is given whatever the limits say.
 *
 * What comes back still carries each song's `data`: it is for the server's own
 * use, and whoever builds an answer for a client from it goes through
 * `catalogHit`. The query is expected to have passed `checkQuery`.
 */
export const searchCatalog = async (q: string, userId: string): Promise<CatalogSearchAnswer> => {
  const checked = checkQuery(q)
  // The caller did not check, and the service would only say 400, which reads as
  // "unavailable": say that, without a call and without a slot.
  if (!checked.ok) return { ok: false, reason: 'unavailable' }
  const key = checked.key

  const status = await catalogStatusFresh()
  if (status !== 'ready') return { ok: false, reason: status }

  const cached = searches.get(key)
  if (cached) return { ok: true, tracks: [...cached] }

  if (!takeSearch(userId)) return { ok: false, reason: 'rate-limited' }

  const tracks = await runSearch(key)
  if (tracks === 'busy') return { ok: false, reason: 'rate-limited' }
  if (!tracks) return { ok: false, reason: 'unavailable' }
  return { ok: true, tracks: [...tracks] }
}

// ── Autoplay ────────────────────────────────────────────────────────────────

/** Resolves after `ms`, or as soon as `signal` ends. */
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise(done => {
  const over = () => { clearTimeout(timer); signal.removeEventListener('abort', over); done() }
  const timer = setTimeout(over, ms)
  // Waiting for a song to play is no reason to keep the process open.
  timer.unref?.()
  signal.addEventListener('abort', over)
})

/** Whether Autoplay may ask now: under half of what the source takes was used in the last minute. */
const roomForAutoplay = (): boolean =>
  perInstance.count('*') < Math.max(1, Math.floor((catalogPerMinute() ?? AUTOPLAY_PER_MINUTE) / 2))

/**
 * One question of Autoplay's, asked when there is room for it. Null when the
 * wait was ended first, or the source cannot be asked.
 */
const askForAutoplay = async (
  signal: AbortSignal, ask: () => Promise<ProviderTrack[] | 'busy' | null>,
): Promise<ProviderTrack[] | null> => {
  if (signal.aborted || (await catalogStatusFresh()) !== 'ready') return null
  while (!signal.aborted) {
    if (!roomForAutoplay()) { await pause(AUTOPLAY_LOOK_MS, signal); continue }
    perInstance.record('*')
    const got = await ask()
    if (got !== 'busy') return got && [...got]
    await pause(AUTOPLAY_BUSY_MS, signal)
  }
  return null
}

/** A search for Autoplay. Words that cannot be searched for find nothing. */
export const autoplaySearch = async (q: string, signal: AbortSignal): Promise<ProviderTrack[] | null> => {
  const checked = checkQuery(q)
  if (!checked.ok) return []
  const cached = searches.get(checked.key)
  return cached ? [...cached] : askForAutoplay(signal, () => runSearch(checked.key))
}

/** A singer's popular songs, most popular first; an empty list when the source cannot say. */
export const autoplayTop = async (artistId: string, signal: AbortSignal): Promise<ProviderTrack[] | null> => {
  const cached = tops.get(artistId)
  if (cached) return [...cached]
  return askForAutoplay(signal, async () => {
    const got = await catalogTop(artistId, TOP_SONGS)
    if (!Array.isArray(got)) return got
    const songs = distinct(got)
    tops.set(artistId, songs)
    return songs
  })
}

/** Which singer a name turned out to be: their id, null for one this source does not have, undefined when not looked up. */
export const singerMemory = {
  get: (name: string): string | null | undefined => singers.get(normaliseQuery(name)),
  set: (name: string, artistId: string | null): void => singers.set(normaliseQuery(name), artistId),
}

/**
 * What a channel keeps of a catalog song. Built field by field: a spread would
 * hand the entry the cache's own object, shared with everyone who adds the
 * same song.
 */
export const catalogSource = (t: ProviderTrack): Extract<Source, { kind: 'catalog' }> => ({
  kind: 'catalog', id: t.id, title: t.title, artist: t.artist, durationSec: t.durationSec,
  // The same test the search results use for offering a cover path.
  hasCover: catalogHit(t).coverPath !== null,
  data: t.data,
  artistId: t.artistId,
  latinArtist: t.latinArtist ?? null,
})

/** The same for a song Autoplay is about to play, which no member's search or lookup has made known: its cover can then be served. */
export const autoplaySong = (t: ProviderTrack): Source => {
  lookups.set(t.id, t)
  return catalogSource(t)
}

/**
 * Ask the service about some songs and keep what it says, or null when it could
 * not be asked. Only what was asked for gets in: an answer with more in it does
 * not get to fill the cache.
 */
const fetchSongs = async (ids: string[]): Promise<ProviderTrack[] | null> => {
  const got = await catalogTracks(ids)
  if (!got || got === 'busy') return null
  const asked = new Set(ids)
  const songs = distinct(got).filter(t => asked.has(t.id))
  for (const t of songs) lookups.set(t.id, t)
  return songs
}

/**
 * Songs by id, from what this API has already been told about them and, for
 * the rest, from the service. The ids are a client's, so they are only ever
 * looked up, never believed: what comes back is the provider's description of
 * each, and an id nobody (or nothing) can describe is simply absent.
 *
 * A call that has to reach the service is one search toward both limits, and
 * over them (or with the catalog not ready) the ids it would have asked about
 * are absent. At most 50 of them are asked about in one call.
 */
export const lookupCatalog = async (ids: string[], userId: string): Promise<Map<string, ProviderTrack>> => {
  const found = new Map<string, ProviderTrack>()
  const missing: string[] = []
  const seen = new Set<string>()
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== 'string' || !id || id.length > MAX_ID_LENGTH || seen.has(id)) continue
    seen.add(id)
    const searched = searchIds.get(id)
    // Kept as long as a looked-up song: whoever asked may queue or save it,
    // and its cover is wanted after the search that showed it has gone. Not
    // done for one only `lookups` knows, which would start its day again.
    if (searched) lookups.set(id, searched)
    const known = searched ?? lookups.get(id)
    if (known) found.set(id, known)
    else if (missing.length < LOOKUP_BATCH) missing.push(id)
  }
  if (!missing.length) return found

  if ((await catalogStatusFresh()) !== 'ready') return found
  if (!takeSearch(userId)) return found

  for (const t of (await fetchSongs(missing)) ?? []) found.set(t.id, t)
  return found
}

// ── Saved songs ─────────────────────────────────────────────────────────────

/** The catalog ids of a member's saved songs, newest first: the order the library lists them in. */
const savedSongIds = async (userId: string): Promise<string[]> => {
  const saved = await Track.find({ ownerId: userId, 'store.kind': 'catalog' }).sort({ createdAt: -1 }).select('store').lean()
  return saved.map(t => String(t.store.id))
}

/**
 * Called with whatever tracks an answer is about to show. If a saved song is
 * among them, find out in the background about every saved song of the member
 * that this API knows nothing about: the cover route only serves ids it knows,
 * and after a restart it knows none.
 *
 * This is the server's own housekeeping. Nobody waits for it here, and it takes
 * none of the member's searches (the ids are from the database, not from them);
 * each batch does count toward the instance's limit, which is there for the
 * provider. One job per member at a time; a failed batch or a full instance
 * window ends it, and a later screen starts again.
 */
export const warmCatalogCovers = (userId: string, shown: ReadonlyArray<{ store: { kind: string } }>): void => {
  if (warmSteps.has(userId) || !shown.some(t => t.store.kind === 'catalog')) return

  let reached = () => {}
  // The next promise is in place before the last one resolves, so a waiter
  // always finds one that is still to come.
  const step = () => {
    const last = reached
    warmSteps.set(userId, new Promise<void>(r => { reached = r }))
    last()
  }
  step()

  const run = async () => {
    const unknown = (await savedSongIds(userId))
      .filter(id => COVER_ID.test(id) && !searchIds.get(id) && !lookups.get(id) && !warmed.get(id))
    if (!unknown.length || (await catalogStatusFresh()) !== 'ready') return
    for (let i = 0; i < unknown.length; i += LOOKUP_BATCH) {
      if (!perInstance.room('*')) return
      perInstance.record('*')
      const batch = unknown.slice(i, i + LOOKUP_BATCH)
      const answer = await fetchSongs(batch)
      // Remembered once answered (or failed), not before: until then another
      // member with the same song must ask too, or their cover would not wait.
      for (const id of batch) warmed.set(id, true)
      if (!answer) return
      step()
    }
  }
  void run()
    .catch(() => console.warn('[music] saved song covers failed'))
    .finally(() => {
      warmSteps.delete(userId)
      reached()
    })
}

/**
 * Where to load a song's cover, only from what this API already holds about it:
 * no lookup, no search spent, no waiting. Null unless it is known to have one,
 * which is when the cover route will serve it.
 */
export const knownCoverPath = (id: string): string | null => {
  const song = searchIds.get(id) ?? lookups.get(id)
  return song?.hasCover ? catalogCoverPath(id) : null
}

// ── What a client is shown ──────────────────────────────────────────────────

/** Said for an id the private music db does not know, and for anything that is not an id. */
export const UNKNOWN_SONG = "That song isn't available."

/** Where a client loads a catalog song's cover, or null for an id the cover route will not take. */
export const catalogCoverPath = (id: string): string | null =>
  COVER_ID.test(id) ? `/music/cover/catalog/${id}` : null

/**
 * A catalog song as a client sees it. Every field is named; nothing is spread
 * from the track, so a field a provider adds one day (an address, an opaque
 * value of its own) cannot ride along. The cover path is only given for a cover the cover
 * route will serve: a song without one gets none, so no request is made that
 * would end in a 404, and a 404 from the service would only make it re-check
 * what it can do.
 */
export const catalogHit = (t: ProviderTrack): Hit => ({
  source: 'catalog',
  id: t.id,
  title: t.title,
  artist: t.artist,
  durationSec: t.durationSec,
  cover: null,
  coverPath: t.hasCover ? catalogCoverPath(t.id) : null,
})

// ── Covers ──────────────────────────────────────────────────────────────────

/**
 * Pictures a browser shows without running anything. Not "any image": the
 * answer comes from a third party and is served from this origin, and a vector
 * image is a document that can carry script.
 */
const SHOWABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

/**
 * The cover for a song this API has handed out, or null for any reason there
 * is not one: a malformed id, an id nobody was shown, a song with no cover, or
 * the service having none to give. Checked in that order, and only the last
 * reaches the service. While a warm-up of the asking member's is running, an id
 * not known yet is waited for before it counts as one nobody was shown.
 *
 * Kept (the hundred most recently used) once fetched; asked for twice at once,
 * it is fetched once. A cover that could not be had is not remembered, and
 * one refused because the member or the instance has fetched too many in the
 * last minute is the same: null now, asked for again later.
 */
export const catalogCoverFor = async (id: string, userId = ''): Promise<Cover | null> => {
  if (typeof id !== 'string' || !COVER_ID.test(id)) return null
  while (!searchIds.get(id) && !lookups.get(id) && warmSteps.has(userId)) await warmSteps.get(userId)
  const song = searchIds.get(id) ?? lookups.get(id)
  if (!song || !song.hasCover) return null

  const kept = covers.get(id)
  if (kept) return kept
  const running = coversInFlight.get(id)
  if (running) return running

  // Only what gets this far costs the service anything.
  if (!coversPerMember.room(userId) || !coversPerInstance.room('*')) return null
  coversPerMember.record(userId)
  coversPerInstance.record('*')

  const job = (async (): Promise<Cover | null> => {
    try {
      const got = await catalogCover(id)
      if (!got || !SHOWABLE.has(got.type)) return null
      covers.set(id, got)
      return got
    } catch {
      return null
    }
  })().finally(() => { coversInFlight.delete(id) })
  coversInFlight.set(id, job)
  return job
}
