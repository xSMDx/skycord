/**
 * The API's side of the line to the music service.
 *
 * Deliberately thin, and deliberately forgiving. The service is a separate
 * container that a host may simply not run — `MUSIC_SERVICE_URL` unset is
 * the normal case, not an error — so every call here is a no-op when music
 * is not configured, and a logged failure when it is configured and
 * unreachable.
 *
 * Nothing here throws into a socket handler. A member whose music did not
 * start sees a channel playing nothing, which the UI already has a shape
 * for; a member whose socket handler threw sees the whole app misbehave.
 */
import { Readable } from 'stream'
import { config } from '../config/env'

export interface MusicServiceConfig {
  url: string
  secret: string
  /** Milliseconds. The service answers immediately and plays in the background. */
  timeoutMs?: number
}

export const musicConfigured = (): boolean =>
  Boolean(config.music?.url && config.music?.secret)

/*
 * How long the API waits on the service, for the calls that reach into its
 * catalog provider.
 *
 * Each is deliberately longer than the service's own bound on the same call
 * (music/src/server.ts CATALOG_WAIT_MS: status 5 s, search / lookup / cover
 * 10 s, stream 15 s). The service gives up on a slow provider and says so, in
 * a quick answer; if the API gave up first it would never hear that, and would
 * report a timeout for what the service already knows is "unavailable".
 */
/** `GET /capabilities`, which asks the provider for its status. */
export const CAPABILITIES_TIMEOUT_MS = 8_000
/** Search, lookup and cover: the whole answer, body included. */
export const CATALOG_LOOKUP_TIMEOUT_MS = 15_000
/** A stream: the wait for the answer to BEGIN. Once the audio is flowing it is not a limit on the song. */
export const CATALOG_STREAM_TIMEOUT_MS = 20_000

/**
 * A request's time limit, as an abort signal.
 *
 * A timer of our own rather than AbortSignal.timeout, for two reasons: it can
 * be stopped when the answer has begun (a song must not be cut off by the
 * limit on how long to wait for it to start), and it runs on the clock the
 * tests can move.
 */
const deadline = (ms: number) => {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  timer.unref?.()
  return {
    signal: ctl.signal,
    /** End the request now. */
    abort: () => ctl.abort(),
    /** Stop the clock. The request, if it is still going, carries on. */
    stop: () => clearTimeout(timer),
  }
}

/**
 * Send one playback call. The status it was answered with, or null when
 * music is not configured or the service could not be reached.
 */
const send = async (path: string, body: unknown): Promise<number | null> => {
  const url = config.music?.url
  const secret = config.music?.secret
  if (!url || !secret) return null
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-music-secret': secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.music?.timeoutMs ?? 5_000),
    })
    // Read and dropped, so the connection goes back to the pool.
    await res.arrayBuffer().catch(() => {})
    if (!res.ok) console.warn(`[music] ${path} answered ${res.status}`)
    return res.status
  } catch (err) {
    // Unreachable, slow, or not running. Said once, plainly, without a stack
    // — a host who has not started the container does not need a trace.
    console.warn(`[music] ${path} failed: ${err instanceof Error ? err.message : String(err)}`)
    // Possibly restarting, possibly as a different version: what it said it
    // could do is asked again rather than trusted.
    staleCapabilities()
    return null
  }
}

const post = async (path: string, body: unknown): Promise<boolean> => {
  const status = await send(path, body)
  return status !== null && status >= 200 && status < 300
}

/**
 * Start (or replace) what is playing on a channel, optionally part-way in.
 * Whole seconds; the service refuses anything else.
 */
export const musicPlay = (room: string, channelId: string, url: string, startSec = 0): Promise<boolean> =>
  post('/play', { room, channelId, url, ...(startSec ? { startSec } : {}) })

/**
 * Play a track from the library.
 *
 * No URL crosses this call. The service composes the address from its own
 * `API_INTERNAL_URL` and reads it back with the shared secret, which is why
 * a library track needs none of the SSRF machinery a pasted link does.
 */
export const musicPlayTrack = (room: string, channelId: string, trackId: string, startSec = 0): Promise<boolean> =>
  post('/play-track', { room, channelId, trackId, ...(startSec ? { startSec } : {}) })

/**
 * A song from the catalog, as the service needs it to find it again: its id,
 * the provider's opaque `data` for it, and its name (which lets the provider
 * look it up if `data` has gone stale). Nothing else travels.
 */
export interface CatalogSong { id: string; data: string | null; title: string; artist: string }

/**
 * Play a song out of the catalog. The same call as a library track, with the
 * song in place of the track id; the service refuses both at once.
 */
export const musicPlayCatalog = async (room: string, channelId: string, t: CatalogSong, startSec = 0): Promise<boolean> => {
  let body: unknown
  try {
    body = {
      room, channelId,
      catalog: { id: t.id, data: t.data, title: t.title, artist: t.artist },
      ...(startSec ? { startSec } : {}),
    }
  } catch {
    // Not a song. Nothing to say to the service about it, and nothing thrown.
    return false
  }
  return post('/play-track', body)
}

/** Stop a channel and unpublish its track. */
export const musicClose = (room: string, channelId: string): Promise<boolean> =>
  post('/close', { room, channelId })

/**
 * Hold the song on a channel where it is. `paused` once the service has.
 *
 * Listeners stay subscribed to the track and hear silence; nothing is torn
 * down. `not-yet` is a 409: nothing there to hold right now — usually the
 * next song is still being fetched, which a retry a moment later gets past.
 * A 404 is an older service with no such route, which also settles the
 * capability question: it cannot pause, whatever was cached.
 */
export const musicPause = async (room: string, channelId: string): Promise<'paused' | 'not-yet' | 'failed'> => {
  const status = await send('/pause', { room, channelId })
  if (status === 200) return 'paused'
  if (status === 409) return 'not-yet'
  if (status === 404) settle(false)
  return 'failed'
}

/**
 * Release a held song. `not-held` is the service saying it holds nothing on
 * that channel — it restarted during the pause, or the song stopped — and
 * the caller then starts the song again from the room's frozen point.
 *
 * A 404 is `not-held` too: an older service, rolled back during the pause.
 * Its restart lost the song, so starting it again is exactly right, and
 * calling it a failure would leave a song nobody could ever resume.
 */
export const musicResume = async (room: string, channelId: string): Promise<'resumed' | 'not-held' | 'failed'> => {
  const status = await send('/resume', { room, channelId })
  if (status === 200) return 'resumed'
  if (status === 409) return 'not-held'
  if (status === 404) { settle(false); return 'not-held' }
  return 'failed'
}

// ── What the service can do ─────────────────────────────────────────────────

/**
 * Whether the service can pause, learned from `GET /capabilities` and cached.
 *
 * Every state broadcast asks, so the answer has to be synchronous; the probe
 * runs beside it and a change is announced through onMusicCapabilitiesChange
 * so the rooms can be told again. Stale-while-revalidate, in short.
 *
 * Kept for different lengths by what it says. A yes holds for ten minutes
 * and is re-checked when a state is next built: a service that stops being
 * able to pause is a downgrade, rare, and a refused pause or resume catches
 * it at once anyway (a 404 above). A no is asked again a minute later, on a
 * timer, because the normal way to get one is a host who updated the server
 * before the service: within a minute of updating the service, Pause
 * appears in every room without anyone touching one. A probe that fails
 * outright says nothing either way, and is retried on a timer after 15 s.
 */
const KEEP_YES_MS = 10 * 60_000
const KEEP_NO_MS = 60_000
const RETRY_MS = 15_000

/**
 * The catalog's status: `ready` (a provider is loaded and can serve),
 * `unavailable` (loaded, and cannot right now) or `absent` (no provider, an
 * older service, or music off). Learned from the same probe as pause, and kept
 * beside it rather than in it: a provider comes and goes within the lifetime of
 * one service, so it is asked again a minute after it was last heard, where a
 * pause Yes holds for ten.
 */
export type CatalogStatus = 'ready' | 'unavailable' | 'absent'
const KEEP_CATALOG_MS = 60_000

let known: { pause: boolean; until: number } | null = null
let retryAt = 0
let catalog: CatalogStatus = 'absent'
/** When the catalog's status next needs asking again. 0 is "now". */
let catalogUntil = 0
/** Questions a minute the source takes, by its own word; null when it named none. */
let perMinute: number | null = null
let probing: Promise<boolean> | null = null
let changed: () => void = () => {}
/** The next unprompted probe, after a No or after no answer at all. One at a time. */
let recheck: ReturnType<typeof setTimeout> | null = null

const canPauseNow = (): boolean => known?.pause ?? false

/** Record an answer. Null is no answer: unknown, so no pausable, and retried soon. */
function settle(pause: boolean | null): void {
  const before = canPauseNow()
  const now = Date.now()
  if (pause === null) { known = null; retryAt = now + RETRY_MS }
  else known = { pause, until: now + (pause ? KEEP_YES_MS : KEEP_NO_MS) }
  if (recheck) { clearTimeout(recheck); recheck = null }
  if (pause !== true && musicConfigured()) {
    // Asked again without waiting for a room to change; the change hook
    // tells every room if the answer flips. Unref'd: a question about
    // music never holds the process open.
    recheck = setTimeout(() => { recheck = null; void refreshMusicCapabilities() }, pause === null ? RETRY_MS : KEEP_NO_MS)
    recheck.unref?.()
  }
  if (canPauseNow() !== before) changed()
}

/**
 * Record what a probe said about the catalog, or null for no answer.
 *
 * No answer says nothing about a provider that was never seen, but a catalog
 * that was ready is not known to be now: it goes to `unavailable`, which keeps
 * it in the list of sources with its state told, instead of making it vanish
 * for as long as the service restarts. It is asked again sooner, as for pause.
 */
function settleCatalog(answer: CatalogStatus | null): void {
  const now = Date.now()
  const before = catalog
  if (answer === null) {
    if (catalog === 'ready') catalog = 'unavailable'
    catalogUntil = now + RETRY_MS
  } else {
    catalog = answer
    catalogUntil = now + KEEP_CATALOG_MS
  }
  // Whether a room can be offered Autoplay, and whether it can go on, hang on this.
  if (catalog !== before) changed()
}

/** Only the two words the service speaks are taken; anything else, or nothing, is absent. */
const readCatalog = (v: unknown): CatalogStatus => (v === 'ready' || v === 'unavailable' ? v : 'absent')

/** A limit the source named, or null: a service from before it could, or a number that is no limit. */
const readPerMinute = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10_000 ? v : null

/** Keep what is known, but ask again on the next look. */
function staleCapabilities(): void {
  if (known) known.until = 0
  retryAt = 0
  catalogUntil = 0
}

/** Called when the answer changes, so every room's state can be sent again. */
export const onMusicCapabilitiesChange = (fn: () => void): void => { changed = fn }

/** Ask the service what it can do. One probe at a time; callers share it. */
export const refreshMusicCapabilities = (): Promise<boolean> => {
  if (!musicConfigured()) return Promise.resolve(false)
  if (probing) return probing
  probing = (async () => {
    const limit = deadline(CAPABILITIES_TIMEOUT_MS)
    try {
      const res = await fetch(`${config.music.url.replace(/\/$/, '')}/capabilities`, {
        headers: { 'x-music-secret': config.music.secret },
        signal: limit.signal,
      })
      const body = await res.json().catch(() => null) as { pause?: unknown; catalog?: unknown; catalogPerMinute?: unknown } | null
      // 404: a service from before this route existed, which cannot pause
      // and has no catalog.
      // No answer leaves the limit as it was: the source has not changed its mind.
      if (res.status === 404) perMinute = null
      else if (res.ok && body) perMinute = readPerMinute(body.catalogPerMinute)
      if (res.status === 404) { settle(false); settleCatalog('absent') }
      else if (!res.ok) { settle(null); settleCatalog(null) }
      else { settle(body?.pause === true); settleCatalog(body ? readCatalog(body.catalog) : null) }
    } catch {
      settle(null)
      settleCatalog(null)
    } finally {
      limit.stop()
      probing = null
    }
    return canPauseNow()
  })()
  return probing
}

/**
 * Whether to tell clients they can pause. Synchronous and cheap; starts a
 * probe in the background when the cached answer is missing or old.
 */
export const musicCanPause = (): boolean => {
  if (musicConfigured() && !probing) {
    const now = Date.now()
    if (known ? now >= known.until : now >= retryAt) void refreshMusicCapabilities()
  }
  return canPauseNow()
}

/**
 * The catalog's status as last learned. Synchronous and cheap, like
 * musicCanPause: when what is cached is a minute old (or was never learned) a
 * probe starts beside the read, and the answer given is the old one.
 */
export const catalogStatus = (): CatalogStatus => {
  if (!musicConfigured()) return 'absent'
  if (!probing && Date.now() >= catalogUntil) void refreshMusicCapabilities()
  return catalog
}

/**
 * The same, but asked first when it is old or was never learned, for a caller
 * that answers a member and must not report `absent` just because the API has
 * only just started. Never rejects; waits at most CAPABILITIES_TIMEOUT_MS.
 */
export const catalogStatusFresh = async (): Promise<CatalogStatus> => {
  if (!musicConfigured()) return 'absent'
  if (Date.now() >= catalogUntil) await refreshMusicCapabilities()
  return catalog
}

/**
 * How many searches and lookups a minute the source takes, for this whole
 * instance, or null when it named no limit. As last learned, like the status.
 */
export const catalogPerMinute = (): number | null => perMinute

/** Forget everything learned. For tests, which point music at a service of their own. */
export const forgetMusicCapabilities = (): void => {
  known = null
  retryAt = 0
  catalog = 'absent'
  catalogUntil = 0
  perMinute = null
  probing = null
  if (recheck) { clearTimeout(recheck); recheck = null }
}

// ── The catalog ─────────────────────────────────────────────────────────────

/**
 * A song as the provider describes it, mirrored from music/src/provider.ts:
 * the API never imports from the service, and this is the line between them.
 * `data` is the provider's own token for the song, opaque to everything here;
 * it goes back to the service when the song is played and is not for anyone
 * else, so whoever hands tracks on to a client strips it first.
 */
export interface ProviderTrack {
  id: string
  title: string
  artist: string
  artistId: string | null
  album: string | null
  durationSec: number | null
  hasCover: boolean
  data: string | null
  /** The names in Latin letters, when the source has them. For comparing only, and kept from clients like `data`. */
  latinTitle?: string | null
  latinArtist?: string | null
}

/** Largest cover taken from the service, in bytes. The service's own cap, so a longer one has already been refused there. */
const MAX_COVER_BYTES = 512 * 1024

/** A track from the service's answer, or null for something that is not one. */
const readTrack = (v: unknown): ProviderTrack | null => {
  if (typeof v !== 'object' || v === null) return null
  const t = v as Record<string, unknown>
  if (typeof t.id !== 'string' || !t.id || typeof t.title !== 'string' || typeof t.artist !== 'string') return null
  const text = (x: unknown) => (typeof x === 'string' ? x : null)
  return {
    id: t.id,
    title: t.title,
    artist: t.artist,
    artistId: text(t.artistId),
    album: text(t.album),
    durationSec: typeof t.durationSec === 'number' && Number.isFinite(t.durationSec) && t.durationSec >= 0 ? t.durationSec : null,
    hasCover: t.hasCover === true,
    data: text(t.data),
    ...(text(t.latinTitle) ? { latinTitle: text(t.latinTitle) } : {}),
    ...(text(t.latinArtist) ? { latinArtist: text(t.latinArtist) } : {}),
  }
}

/** A bare `type/subtype`, or null. */
const bareType = (v: string | null): string | null => {
  const t = v?.split(';')[0].trim().toLowerCase() ?? ''
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(t) ? t : null
}

/**
 * One failed catalog call, said in fixed words: not what was asked (a search
 * is a member's own business, and a song's id and data are the provider's) and
 * not what the service or the provider answered, which can carry an address.
 *
 * What it does with the answer's status: a service that is not serving its
 * catalog (a 5xx, a 404, or no answer at all) is asked about again at the next
 * look; one that refused a bad request (a 400) is working, and is not.
 */
const catalogFailed = (op: string, status?: number): void => {
  console.warn(`[music] catalog ${op} failed`)
  if (status === undefined || status >= 500 || status === 404) staleCapabilities()
}

/** The service's address and secret, or null when music is not configured. */
const serviceAt = (path: string): { url: string; secret: string } | null => {
  const url = config.music?.url
  const secret = config.music?.secret
  return url && secret ? { url: `${url.replace(/\/$/, '')}${path}`, secret } : null
}

const postJson = (secret: string, body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-music-secret': secret },
  body: JSON.stringify(body),
})

/**
 * One request whose whole answer is read here: the limit covers the body too.
 * Null for every way it can go wrong, which is said once, in fixed words.
 */
const catalogRequest = async <T>(
  op: string, path: string, init: (secret: string) => RequestInit,
  read: (res: Response) => Promise<T | null>,
  /** An answer that is not a 200 and is still an answer. Null: it is a failure. */
  refused: (res: Response) => T | null = () => null,
): Promise<T | null> => {
  const at = serviceAt(path)
  if (!at) return null
  const limit = deadline(CATALOG_LOOKUP_TIMEOUT_MS)
  try {
    const res = await fetch(at.url, { ...init(at.secret), signal: limit.signal })
    if (!res.ok) {
      // Let go of the answer unread: a reason in it is not ours to pass on.
      void res.body?.cancel().catch(() => {})
      const said = refused(res)
      if (said !== null) return said
      catalogFailed(op, res.status)
      return null
    }
    const out = await read(res)
    if (out === null) catalogFailed(op)
    return out
  } catch {
    catalogFailed(op)
    return null
  } finally {
    limit.stop()
  }
}

/**
 * A list of songs, `'busy'` when the source says it was asked too often (a
 * 429), or null when it could not be asked. Busy is not a failure: the source
 * works, so nothing is logged and its status is not looked at again. `missing`
 * is what a 404 means, for a route an older service may not have.
 */
const trackRequest = (
  op: string, path: string, body: unknown, missing: ProviderTrack[] | null = null,
): Promise<ProviderTrack[] | 'busy' | null> =>
  catalogRequest<ProviderTrack[] | 'busy'>(op, path, secret => postJson(secret, body), readTracks,
    res => (res.status === 429 ? 'busy' : res.status === 404 ? missing : null))

const readTracks = async (res: Response): Promise<ProviderTrack[] | null> => {
  const body = await res.json().catch(() => null) as { tracks?: unknown } | null
  if (!Array.isArray(body?.tracks)) return null
  return body!.tracks.map(readTrack).filter((t): t is ProviderTrack => t !== null)
}

/**
 * Search the catalog. Null when it cannot be searched, whatever the reason;
 * `'busy'` when the source has been asked too often and can be asked again in a
 * moment; an empty list is a search that found nothing. A request the service refuses as
 * malformed (an empty query, a limit under 1) is null too, so callers check
 * what they send: null here means "unavailable", and a member is not told
 * their own typo is an outage.
 */
export const catalogSearch = (q: string, limit: number): Promise<ProviderTrack[] | 'busy' | null> =>
  trackRequest('search', '/catalog/search', { q, limit })

/**
 * A singer's popular songs, most popular first. An empty list when the source
 * cannot list them, or the service is from before it could be asked; `'busy'`
 * and null as for a search.
 */
export const catalogTop = (artistId: string, limit: number): Promise<ProviderTrack[] | 'busy' | null> =>
  trackRequest('top', '/catalog/top', { artistId, limit }, [])

/** Look songs up by id. May return fewer than asked; `'busy'` and null as for a search. */
export const catalogTracks = async (ids: string[]): Promise<ProviderTrack[] | 'busy' | null> => {
  if (!musicConfigured()) return null
  // Not a list: whoever called has not checked what a member sent. A caller's
  // mistake, not the service's, so it is said but the service is not re-asked about.
  if (!Array.isArray(ids)) { catalogFailed('tracks', 400); return null }
  if (!ids.length) return []
  return trackRequest('tracks', '/catalog/tracks', { ids })
}

/** A song's cover, whole. Null when there is none, it is not an image, or it is over the limit. */
export const catalogCover = async (id: string): Promise<{ type: string; body: Buffer } | null> => {
  // Built here, inside the guard, and not in the argument list below: an id
  // with a lone surrogate in it makes encodeURIComponent throw. That is the
  // id's fault and not the service's, so it is said but not looked into further.
  let path: string
  try { path = `/catalog/cover/${encodeURIComponent(id)}` } catch { catalogFailed('cover', 400); return null }
  return catalogRequest('cover', path, secret => ({
    method: 'GET',
    headers: { 'x-music-secret': secret },
  }), async res => {
    const type = bareType(res.headers.get('content-type'))
    if (!type?.startsWith('image/')) { void res.body?.cancel().catch(() => {}); return null }
    const reader = res.body?.getReader()
    if (!reader) return null
    const chunks: Buffer[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_COVER_BYTES) { await reader.cancel().catch(() => {}); return null }
      chunks.push(Buffer.from(value))
    }
    return { type, body: Buffer.concat(chunks) }
  })
}

/**
 * A song's audio, as it arrives. Null when it cannot be opened.
 *
 * What the limit covers is the wait for the answer to begin; from then on the
 * song is simply as long as it is. The caller's `signal` ends it at any point:
 * the request to the service is cancelled and the stream destroyed, quietly:
 * nobody is handed an error event for a listener who walked away.
 *
 * The stream is a real Node stream, unlike the one musicCollect hands back.
 */
export const catalogStream = async (
  t: CatalogSong, signal: AbortSignal,
): Promise<{ type: string; length: number | null; body: Readable } | null> => {
  const at = serviceAt('/catalog/stream')
  if (!at || signal.aborted) return null

  const limit = deadline(CATALOG_STREAM_TIMEOUT_MS)
  let stream: Readable | null = null
  const callerLeft = () => { stream?.destroy(); limit.abort() }
  signal.addEventListener('abort', callerLeft, { once: true })
  const release = () => { limit.stop(); signal.removeEventListener('abort', callerLeft) }

  try {
    const res = await fetch(at.url, {
      ...postJson(at.secret, { id: t.id, data: t.data, title: t.title, artist: t.artist }),
      signal: limit.signal,
    })
    // The answer has begun: the limit was for this, and is not for the song.
    limit.stop()
    if (!res.ok || !res.body || signal.aborted) {
      void res.body?.cancel().catch(() => {})
      release()
      if (!signal.aborted) catalogFailed('stream', res.status)
      return null
    }
    const len = res.headers.get('content-length')
    stream = Readable.fromWeb(res.body as never)
    stream.once('close', release)
    return {
      type: bareType(res.headers.get('content-type')) ?? 'application/octet-stream',
      length: len && /^\d+$/.test(len) ? Number(len) : null,
      body: stream,
    }
  } catch {
    release()
    // A caller who left is ordinary; anything else is the service not answering.
    if (!signal.aborted) catalogFailed('stream')
    return null
  }
}

// ── Ingest ──────────────────────────────────────────────────────────────────

/**
 * The card the service returns for an accepted file. The audio itself stays
 * in the service until collected — see music/src/ingestHold.ts for why the
 * two are separate requests.
 */
export interface IngestCard {
  title: string
  artist: string
  album: string
  durationSec: number
  bytes: number
  mimeType: string
  coverWebp?: string
  scan: 'clean' | 'skipped'
}

export type IngestAnswer =
  | { ok: true; id: string; track: IngestCard }
  | { ok: false; reason: string }

/**
 * Ingest is minutes of work on a long track, not the seconds the playback
 * calls take: a transcode plus, when one is configured, a whole-file virus
 * scan. The default timeout here would abandon a perfectly good upload.
 */
const INGEST_TIMEOUT_MS = 10 * 60_000

const ingestFailed = (reason: string): IngestAnswer => ({ ok: false, reason })

const ingestCall = async (path: string, init: RequestInit): Promise<IngestAnswer> => {
  const url = config.music?.url
  const secret = config.music?.secret
  if (!url || !secret) return ingestFailed('Music is not available on this server.')
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), 'x-music-secret': secret },
      signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    })
    const body = await res.json().catch(() => null) as IngestAnswer | null
    // A refusal carries a reason written for the member — "that is a Windows
    // program, not audio" — and passing it through is the whole value of it.
    if (!res.ok) return ingestFailed(body && 'reason' in body ? body.reason : 'That file could not be added.')
    if (!body || !('ok' in body) || !body.ok) return ingestFailed('That file could not be added.')
    return body
  } catch (err) {
    console.warn(`[music] ${path} failed: ${err instanceof Error ? err.message : String(err)}`)
    return ingestFailed('The music service is not responding.')
  }
}

/** Hand the raw upload stream straight through. Never buffered in the API. */
export const musicIngestUpload = (body: NodeJS.ReadableStream, contentType: string): Promise<IngestAnswer> =>
  ingestCall('/ingest/upload', {
    method: 'POST',
    headers: { 'content-type': contentType || 'application/octet-stream' },
    // Cast because the server's lib has no DOM types; undici accepts a Node
    // stream here and streaming is the point — the API never holds the file.
    body: body as unknown as RequestInit['body'],
    // Required by undici whenever the body is a stream: without it the
    // request is rejected before it leaves the process.
    duplex: 'half',
  } as RequestInit)

export const musicIngestLink = (link: string): Promise<IngestAnswer> =>
  ingestCall('/ingest/link', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: link }),
  })

/** Collect the normalised audio. The service deletes its copy as it sends. */
export const musicCollect = async (id: string): Promise<NodeJS.ReadableStream | null> => {
  const url = config.music?.url
  const secret = config.music?.secret
  if (!url || !secret) return null
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/ingest/${encodeURIComponent(id)}/audio`, {
      headers: { 'x-music-secret': secret },
      signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    })
    if (!res.ok || !res.body) return null
    return res.body as unknown as NodeJS.ReadableStream
  } catch (err) {
    console.warn(`[music] collect failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** Give up on a held upload, so the service is not left holding the file. */
export const musicDropIngest = async (id: string): Promise<void> => {
  const url = config.music?.url
  const secret = config.music?.secret
  if (!url || !secret) return
  try {
    await fetch(`${url.replace(/\/$/, '')}/ingest/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'x-music-secret': secret },
      signal: AbortSignal.timeout(5_000),
    })
  } catch { /* the hold expires on its own; this is only politeness */ }
}
