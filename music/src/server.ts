/**
 * The music service's own HTTP interface.
 *
 * Playback, ingest, and (when a provider module is loaded) a catalog. Spoken
 * only by the API. Node's built-in `http` rather than Express on purpose: this
 * is the container that fetches URLs a member typed, and every dependency
 * added to it is more code running next to that capability. A handful of
 * routes do not need a router.
 *
 * ## Who may call this
 *
 * A shared secret in `X-Music-Secret`, compared in constant time. The
 * service binds inside the compose network and publishes no port, so this
 * is defence in depth rather than the only control — but a service whose
 * whole job is "fetch this URL for me" must not take that instruction from
 * anything that can reach its socket.
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'http'
import { timingSafeEqual } from 'crypto'
import type { MusicPublisher } from './publisher.js'
import { check } from './urlGuard.js'
import { fetchFollowing, type Approved } from './safeFetch.js'
import { ingest, type IngestLimits } from './ingest.js'
import { IngestHold } from './ingestHold.js'
import { startOffset } from './decode.js'
import type { ClamConfig } from './clamav.js'
import { Readable, pipeline } from 'stream'
import { createReadStream } from 'fs'
import { stat } from 'fs/promises'
import { isBusy, questionsPerMinute } from './provider.js'
import type { MusicProvider, ProviderStatus, ProviderTrack } from './provider.js'

export interface ServerConfig {
  port: number
  host?: string
  secret: string
  maxBytes: number
  /** Where the API answers internal calls. Needed to read library tracks. */
  apiInternalUrl?: string
  /** Ceilings for ingest. Shared with playback where they overlap. */
  ingestLimits?: IngestLimits
  /** Null when no scanner is configured; ingest then reports `skipped`. */
  clam?: ClamConfig | null
  /**
   * The catalog provider, when a module was loaded (see provider.ts). Null or
   * absent: the catalog routes answer 404 `catalog-unavailable` and nothing
   * else about the service changes.
   */
  provider?: MusicProvider | null
  /** Overrides CATALOG_WAIT_MS, for a test that should not wait real seconds. */
  catalogWaitMs?: Partial<CatalogWait>
  /**
   * Told when a track finishes, so the API can advance its queue. `failed` is
   * true when the song could not be played: the link or the track could not be
   * read, the source closed early and could not be fetched again, or it
   * decoded to nothing. The room can then be told, and the song is never repeated.
   */
  onEnded?: (room: string, channelId: string, failed?: boolean) => void
  log?: (msg: string) => void
}

const ok = (res: ServerResponse, body: unknown = { ok: true }): void => {
  const json = JSON.stringify(body)
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) })
  res.end(json)
}
const fail = (res: ServerResponse, status: number, reason: string): void => {
  const json = JSON.stringify({ ok: false, reason })
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) })
  res.end(json)
}

/** Constant time, and length-safe: timingSafeEqual throws on a length mismatch. */
const secretOk = (given: string | string[] | undefined, want: string): boolean => {
  if (typeof given !== 'string' || !want) return false
  const a = Buffer.from(given)
  const b = Buffer.from(want)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

const readJson = (req: IncomingMessage, limit = 16 * 1024): Promise<unknown> =>
  new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      // A body cap even here: the caller is trusted, and a trusted caller
      // with a bug should still not be able to exhaust this process.
      if (size > limit) { req.destroy(); reject(new Error('body too large')); return }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())) } catch { reject(new Error('bad json')) }
    })
    req.on('error', reject)
  })

/**
 * startSec from a request: absent or 0 is the start; anything else must be a
 * whole number of seconds in range, and null says it was not.
 */
const readStart = (v: unknown): number | null =>
  v === undefined || v === 0 ? 0 : (startOffset(v) || null)

// ── the catalog seam ────────────────────────────────────────────────────────
// What comes back from a provider is a stranger's output, and what is sent to
// one is the API's, so both sides are checked here rather than trusted.

/** Largest cover passed on, in bytes. */
const MAX_COVER_BYTES = 512 * 1024
/** Largest `data` a provider may keep with a track, in bytes. */
const MAX_TRACK_DATA = 2048
const MAX_LOOKUP_IDS = 50
const MAX_RESULTS = 50
const DEFAULT_RESULTS = 20
const MAX_QUERY = 200
/** Ids, titles and artist names: far beyond any real one, short of a memory problem. */
const MAX_TEXT = 300

/**
 * How long each kind of call into a provider may take, in milliseconds.
 *
 * Every call is bounded here, because nothing outside this service can bound
 * them all: /play-track answers before it opens the song, so the API's own
 * timeout never sees that call. A call that hangs would leave the channel
 * "starting" for good (so /pause answers 409 for ever) and no end would ever
 * be reported. A call that outlasts its limit is treated exactly like one that
 * threw.
 */
export interface CatalogWait { status: number; search: number; resolve: number; cover: number; stream: number }
export const CATALOG_WAIT_MS: CatalogWait = {
  status: 5_000,
  search: 10_000,
  resolve: 10_000,
  cover: 10_000,
  stream: 15_000,
}

/**
 * Wait for a provider's promise, but not for ever: rejects once `ms` has passed.
 *
 * The call itself cannot be cancelled, so if it settles late its result is
 * handed to `late` (a body that must be let go, not left open and unread) and
 * a late rejection is swallowed, not reported as unhandled and not logged.
 */
const within = <T>(ms: number, call: Promise<T> | T, late?: (v: T) => void): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let over = false
    const timer = setTimeout(() => { over = true; reject(new Error('timed out')) }, ms)
    Promise.resolve(call).then(
      v => { if (over) late?.(v); else { clearTimeout(timer); resolve(v) } },
      e => { if (!over) { clearTimeout(timer); reject(e) } },
    )
  })

/** An id as it is written to a log: printable, and short. It is never a message. */
const shown = (id: string): string => id.replace(/[^\x20-\x7e]/g, '?').slice(0, 64)

/** A bare `type/subtype`, or null. Parameters are dropped; nothing else is passed on. */
const mime = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = v.split(';')[0].trim().toLowerCase()
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(t) ? t : null
}

/** At most MAX_TEXT units, which readSong insists on, never halving a surrogate pair. */
const clip = (s: string): string => {
  if (s.length <= MAX_TEXT) return s
  const last = s.charCodeAt(MAX_TEXT - 1)
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_TEXT - 1 : MAX_TEXT)
}

/** A track as the API gets it: the known fields only, or null for something that is not a track. */
const cleanTrack = (v: unknown): ProviderTrack | null => {
  if (typeof v !== 'object' || v === null) return null
  const t = v as Record<string, unknown>
  if (typeof t.id !== 'string' || !t.id || typeof t.title !== 'string' || typeof t.artist !== 'string') return null
  const text = (x: unknown) => typeof x === 'string' ? x : null
  const data = text(t.data)
  // Left out rather than null when there is none: most sources have no use for them.
  const latin = (key: 'latinTitle' | 'latinArtist') => {
    const v = text(t[key])
    return v ? { [key]: clip(v) } : {}
  }
  return {
    id: t.id,
    title: clip(t.title),
    artist: clip(t.artist),
    artistId: text(t.artistId),
    album: text(t.album),
    durationSec: typeof t.durationSec === 'number' && Number.isFinite(t.durationSec) && t.durationSec >= 0 ? t.durationSec : null,
    hasCover: t.hasCover === true,
    data: data !== null && Buffer.byteLength(data) <= MAX_TRACK_DATA ? data : null,
    ...latin('latinTitle'),
    ...latin('latinArtist'),
  }
}

interface Song { id: string; data: string | null; title: string; artist: string }

/** The song a request names: an id, and what the provider needs to open it again. */
const readSong = (v: unknown): Song | null => {
  if (typeof v !== 'object' || v === null) return null
  const s = v as Record<string, unknown>
  const data = s.data ?? null
  const title = s.title ?? ''
  const artist = s.artist ?? ''
  if (typeof s.id !== 'string' || !s.id || s.id.length > MAX_TEXT) return null
  if (data !== null && (typeof data !== 'string' || Buffer.byteLength(data) > MAX_TRACK_DATA)) return null
  if (typeof title !== 'string' || title.length > MAX_TEXT || typeof artist !== 'string' || artist.length > MAX_TEXT) return null
  return { id: s.id, data, title, artist }
}

const hasBody = (v: unknown): v is { body: Readable; type: string; length: number | null } =>
  typeof v === 'object' && v !== null && typeof (v as { body?: { pipe?: unknown } }).body?.pipe === 'function'

/** For a result that arrived after nobody was waiting: let go of the body, if it has one. */
const release = (v: unknown): void => { if (hasBody(v)) v.body.destroy() }

export const createMusicServer = (pub: MusicPublisher, cfg: ServerConfig): Server => {
  const log = (m: string) => cfg.log?.(m)

  const hold = new IngestHold()
  hold.start()
  const limits: IngestLimits = cfg.ingestLimits ?? {
    maxBytes: cfg.maxBytes,
    maxDurationSec: 30 * 60,
  }

  /**
   * Both ways in converge here, because the bytes are equally untrusted
   * either way: a member who uploads a file is the same member who pastes a
   * link. The only difference is where the stream comes from.
   */
  const runIngest = async (src: NodeJS.ReadableStream, res: ServerResponse): Promise<void> => {
    const out = await ingest(src as never, { limits, clam: cfg.clam ?? null })
    if (!out.ok) return fail(res, 422, out.reason)
    const id = hold.put(out.track, out.cleanup)
    const { audioPath: _audioPath, ...card } = out.track
    ok(res, { ok: true, id, track: card })
  }

  /*
   * Channels with a play call whose song is still being fetched.
   *
   * /play and /play-track answer at once and fetch in the background, and
   * the song already playing carries on until the new one starts. A pause
   * in that gap would hold the OUTGOING song; the new one would then start
   * unpaused under a room that says Paused. So /pause is refused (409, the
   * API says "try again in a moment") from the moment a play call arrives
   * until its song is the one playing — the same answer as a pause at the
   * very start of a channel, before any song exists to hold.
   *
   * Counted rather than flagged: two quick skips are two calls in flight.
   */
  const starting = new Map<string, number>()
  const key = (room: string, channelId: string) => `${room}\u0000${channelId}`
  /** Mark a play call in flight. The answer says it is over; saying so twice is harmless. */
  const cue = (room: string, channelId: string): (() => void) => {
    const k = key(room, channelId)
    starting.set(k, (starting.get(k) ?? 0) + 1)
    let over = false
    return () => {
      if (over) return
      over = true
      const left = (starting.get(k) ?? 1) - 1
      if (left > 0) starting.set(k, left)
      else starting.delete(k)
    }
  }

  /*
   * The latest play call per channel.
   *
   * Two quick skips are two fetches in flight, and the first can be the one
   * that answers last. Handed to the publisher then, it would replace the
   * song that is already playing — the newer one — and its end, or its
   * failure, would be reported as that song's, moving the API's queue past
   * what everyone is hearing. So each play call takes a number, and a fetch
   * that lands after a newer call (or a /close) lets go of its body and
   * says nothing. Numbers are never reused, so a close can simply forget.
   */
  const latest = new Map<string, number>()
  let plays = 0
  const claim = (room: string, channelId: string): (() => boolean) => {
    const k = key(room, channelId)
    const mine = ++plays
    latest.set(k, mine)
    return () => latest.get(k) === mine
  }

  /**
   * Hand a fetched body to the publisher and close the starting window in
   * the same tick: play() installs the new song before its first await, so
   * there is no moment at which a pause could reach the old one.
   */
  const playNow = (
    room: string, channelId: string, body: Readable, startSec: number,
    reopen: () => Promise<Readable | null>, started: () => void,
  ) => {
    const playing = pub.play(room, channelId, body, startSec, reopen)
    started()
    return playing
  }

  /**
   * Report how a play finished, so the API can move its queue on.
   *
   * 'replaced' means something else is already playing on this channel —
   * reporting an end then would advance a queue that has already moved. A
   * 'failed' play is reported as failed, never as a natural end: the API
   * repeats a song that ends naturally (loop song, loop queue) and must not
   * repeat one that could not be played, or an unplayable link would loop
   * without limit. Both ways of playing end here, so they cannot disagree.
   */
  const finished = (room: string, channelId: string, how: 'ended' | 'replaced' | 'failed'): void => {
    if (how !== 'replaced') cfg.onEnded?.(room, channelId, how === 'failed')
  }

  /** Fetch and play, reporting the end so the API can move its queue on. */
  const start = async (
    room: string, channelId: string, url: string, startSec: number,
    started: () => void, current: () => boolean,
  ): Promise<void> => {
    const guard = async (u: string) => {
      const r = await check(u, { anyExtension: u !== url })
      return r.ok
        ? { ok: true as const, value: { address: r.address, hostname: r.hostname, port: r.port, href: r.href } as Approved }
        : { ok: false as const, reason: r.reason }
    }

    try {
      const got = await fetchFollowing(url, guard, { maxBytes: cfg.maxBytes })
      if (!current()) {
        if (got.kind === 'stream') got.body.destroy()
        log(`${room}/${channelId}: a newer play arrived while this link was fetched; dropped`)
        return
      }
      if (got.kind !== 'stream') {
        log(`${room}/${channelId}: ${got.kind === 'error' ? got.reason : 'unexpected redirect'}`)
        started()
        cfg.onEnded?.(room, channelId, true)  // nothing to play: finished, and failed
        return
      }

      // A paused link's socket times out after seconds of silence, so a long
      // pause usually ends with this: the same link, through the same guard.
      let tooBig = got.tooBig
      const reopen = async () => {
        log(`${room}/${channelId}: the link closed early; fetching it again`)
        const again = await fetchFollowing(url, guard, { maxBytes: cfg.maxBytes })
        if (again.kind !== 'stream') {
          log(`${room}/${channelId}: ${again.kind === 'error' ? again.reason : 'unexpected redirect'}`)
          return null
        }
        tooBig = again.tooBig
        return again.body
      }

      if (startSec) log(`${room}/${channelId}: starting at ${startSec}s`)
      const how = await playNow(room, channelId, got.body, startSec, reopen, started)
      if (tooBig()) log(`${room}/${channelId}: stopped at the size limit`)
      finished(room, channelId, how)
    } finally {
      started()
    }
  }

  /**
   * Play a track out of the member's library.
   *
   * The URL guard is deliberately not used here, and that is not a gap.
   * The guard exists because a pasted link is text a member chose, and the
   * attack is making us connect somewhere we should not. This address is
   * not chosen by anyone: the host comes from this container's own
   * `API_INTERNAL_URL`, and the only variable part is an id that has to look
   * like a Mongo ObjectId. Running it through a guard whose whole job is to
   * reject private addresses would reject our own API, which is private by
   * design — so the honest answer is that this path has no untrusted input
   * rather than that it has been checked.
   */
  const startTrack = async (
    room: string, channelId: string, trackId: string, startSec: number,
    started: () => void, current: () => boolean,
  ): Promise<void> => {
    const base = cfg.apiInternalUrl
    const stale = () => {
      log(`${room}/${channelId}: a newer play arrived while track ${trackId} was read; dropped`)
    }
    if (!base) {
      log(`${room}/${channelId}: no API_INTERNAL_URL, cannot read library tracks`)
      started()
      cfg.onEnded?.(room, channelId, true)
      return
    }
    const read = async (): Promise<Readable | null> => {
      const res = await fetch(`${base.replace(/\/$/, '')}/internal/music/track/${trackId}/audio`, {
        headers: { 'x-music-secret': cfg.secret },
      })
      if (!res.ok || !res.body) {
        log(`${room}/${channelId}: the API answered ${res.status} for track ${trackId}`)
        return null
      }
      return Readable.fromWeb(res.body as never)
    }
    // fetch() gives up on a body nobody reads for five minutes, which is
    // what a long pause does to it. Read again, from the top; the publisher
    // decodes from where the listener is.
    const reopen = async () => {
      log(`${room}/${channelId}: track ${trackId} closed early; reading it again`)
      return read().catch(() => null)
    }
    try {
      const body = await read()
      if (!current()) { body?.destroy(); stale(); return }
      if (!body) {
        started()
        cfg.onEnded?.(room, channelId, true)
        return
      }
      if (startSec) log(`${room}/${channelId}: starting at ${startSec}s`)
      const how = await playNow(room, channelId, body, startSec, reopen, started)
      finished(room, channelId, how)
    } catch (e) {
      if (!current()) { stale(); return }
      log(`${room}/${channelId}: could not read track ${trackId}: ${String(e).slice(0, 160)}`)
      started()
      cfg.onEnded?.(room, channelId, true)
    } finally {
      started()
    }
  }

  const provider = cfg.provider ?? null
  const wait: CatalogWait = { ...CATALOG_WAIT_MS, ...cfg.catalogWaitMs }

  /**
   * Play a song out of the catalog.
   *
   * Opened through the provider, which is the one thing that differs from a
   * library track; the rest is shared with it (playNow, the numbered play
   * calls, finished). A song the provider cannot open ends as failed, the same
   * report as a library track that cannot be read, so the API tells the room
   * and never repeats it.
   *
   * What gets logged is fixed text and the song's id, never anything the
   * provider threw: its message is not ours to know the contents of.
   */
  const startCatalog = async (
    p: MusicProvider, room: string, channelId: string, song: Song, startSec: number,
    started: () => void, current: () => boolean,
  ): Promise<void> => {
    const label = shown(song.id)
    const read = async (): Promise<Readable | null> => {
      try {
        const s = await within(wait.stream, p.openStream(song.id, song.data, { title: song.title, artist: song.artist }), release)
        if (hasBody(s)) return s.body
        log(s === null
          ? `${room}/${channelId}: catalog track ${label} could not be opened`
          : `${room}/${channelId}: catalog open failed for ${label}`)
        return null
      } catch {
        log(`${room}/${channelId}: catalog open failed for ${label}`)
        return null
      }
    }
    // The stored data may have gone stale or the stream's address may have
    // expired while the song was held: open it again, from the top. The
    // publisher decodes from where the listener is.
    const reopen = async () => {
      log(`${room}/${channelId}: catalog track ${label} closed early; opening it again`)
      return read()
    }
    try {
      const body = await read()
      if (!current()) {
        body?.destroy()
        log(`${room}/${channelId}: a newer play arrived while catalog track ${label} was opened; dropped`)
        return
      }
      if (!body) {
        started()
        cfg.onEnded?.(room, channelId, true)
        return
      }
      if (startSec) log(`${room}/${channelId}: starting at ${startSec}s`)
      const how = await playNow(room, channelId, body, startSec, reopen, started)
      finished(room, channelId, how)
    } finally {
      started()
    }
  }

  /**
   * One call into the provider. Whatever it throws, or taking longer than
   * `ms`, is answered and logged as `catalog <op> failed` (and the song's id,
   * when there is one) and nothing more: the message of an error from outside
   * this process can carry an address or a credential, and the log and the
   * response both travel.
   */
  const via = async <T>(
    op: string, id: string | null, ms: number, call: () => Promise<T>, late?: (v: T) => void,
  ): Promise<{ ok: true; value: T } | { ok: false; busy: boolean }> => {
    try {
      return { ok: true, value: await within(ms, call(), late) }
    } catch (e) {
      const busy = isBusy(e)
      log(`catalog ${op} ${busy ? 'busy' : 'failed'}${id === null ? '' : ` for ${shown(id)}`}`)
      return { ok: false, busy }
    }
  }

  /** A list of tracks from the provider, cleaned; null when the call failed or was not a list. */
  const trackList = async (op: string, ms: number, call: () => Promise<ProviderTrack[]>): Promise<ProviderTrack[] | 'busy' | null> => {
    const r = await via(op, null, ms, call)
    if (!r.ok) return r.busy ? 'busy' : null
    if (!Array.isArray(r.value)) { log(`catalog ${op} failed`); return null }
    return r.value.map(cleanTrack).filter((t): t is ProviderTrack => t !== null)
  }

  const catalogGone = (res: ServerResponse, status = 404) => fail(res, status, 'catalog-unavailable')
  /** The source is working and was asked too often: the API must not read it as down. */
  const catalogBusy = (res: ServerResponse) => fail(res, 429, 'catalog-busy')

  /** `ready` only when the provider says so; a provider that throws is not ready. */
  const catalogStatus = async (): Promise<ProviderStatus | 'absent'> => {
    if (!provider) return 'absent'
    const r = await via('status', null, wait.status, () => provider.status())
    return r.ok && r.value === 'ready' ? 'ready' : 'unavailable'
  }

  /** A result count from the API, capped; null for something that is not one. */
  const readLimit = (v: unknown): number | null => {
    const asked = v ?? DEFAULT_RESULTS
    return typeof asked === 'number' && Number.isInteger(asked) && asked >= 1 ? Math.min(asked, MAX_RESULTS) : null
  }

  /**
   * /catalog/*: search, lookup, a singer's popular songs, a song's audio, a cover. Spoken only by the
   * API, behind the secret like everything else. Without a provider every one
   * of them says the catalog is unavailable, whatever was asked.
   */
  const catalog = async (req: IncomingMessage, res: ServerResponse, path: string): Promise<void> => {
    if (!provider) return catalogGone(res)

    if (req.method === 'POST' && path === '/catalog/search') {
      const b = await readJson(req) as { q?: unknown; limit?: unknown }
      const q = typeof b.q === 'string' ? b.q.trim() : ''
      if (!q || q.length > MAX_QUERY) return fail(res, 400, `q must be 1 to ${MAX_QUERY} characters`)
      const limit = readLimit(b.limit)
      if (limit === null) return fail(res, 400, 'limit must be a whole number above 0')
      const tracks = await trackList('search', wait.search, () => provider.search(q, 'songs', limit))
      if (tracks === 'busy') return catalogBusy(res)
      if (!tracks) return catalogGone(res, 502)
      return ok(res, { ok: true, tracks: tracks.slice(0, limit) })
    }

    if (req.method === 'POST' && path === '/catalog/tracks') {
      const b = await readJson(req) as { ids?: unknown }
      const ids = b.ids
      if (!Array.isArray(ids) || ids.length > MAX_LOOKUP_IDS
        || !ids.every(i => typeof i === 'string' && i.length > 0 && i.length <= MAX_TEXT)) {
        return fail(res, 400, `ids must be a list of at most ${MAX_LOOKUP_IDS} ids`)
      }
      if (!ids.length) return ok(res, { ok: true, tracks: [] })
      const tracks = await trackList('tracks', wait.resolve, () => provider.resolve(ids as string[]))
      if (tracks === 'busy') return catalogBusy(res)
      if (!tracks) return catalogGone(res, 502)
      return ok(res, { ok: true, tracks: tracks.slice(0, ids.length) })
    }

    if (req.method === 'POST' && path === '/catalog/top') {
      const b = await readJson(req) as { artistId?: unknown; limit?: unknown }
      const artistId = b.artistId
      if (typeof artistId !== 'string' || !artistId || artistId.length > MAX_TEXT) return fail(res, 400, 'artistId is required')
      const limit = readLimit(b.limit)
      if (limit === null) return fail(res, 400, 'limit must be a whole number above 0')
      // Optional in a module, so not having it is an answer and not a failure.
      if (typeof provider.topSongs !== 'function') return ok(res, { ok: true, supported: false, tracks: [] })
      const tracks = await trackList('top', wait.search, () => provider.topSongs!(artistId, limit))
      if (tracks === 'busy') return catalogBusy(res)
      if (!tracks) return catalogGone(res, 502)
      return ok(res, { ok: true, supported: true, tracks: tracks.slice(0, limit) })
    }

    if (req.method === 'POST' && path === '/catalog/stream') {
      const song = readSong(await readJson(req))
      if (!song) return fail(res, 400, 'id is required, and data, title and artist must fit')
      const r = await via('stream', song.id, wait.stream, () => provider.openStream(song.id, song.data, { title: song.title, artist: song.artist }), release)
      if (!r.ok) return catalogGone(res, 502)
      if (r.value === null) return catalogGone(res)
      if (!hasBody(r.value)) { log(`catalog stream failed for ${shown(song.id)}`); return catalogGone(res, 502) }
      const { body, type, length } = r.value
      res.writeHead(200, {
        'content-type': mime(type) ?? 'application/octet-stream',
        ...(typeof length === 'number' && Number.isInteger(length) && length >= 0 ? { 'content-length': String(length) } : {}),
      })
      // pipeline lets go of the provider's body when the caller goes away, and
      // of the response when the body breaks: a stream cut off midway is an
      // aborted response, which is all the caller needs to know. A caller
      // leaving is ordinary and says nothing.
      pipeline(body, res, err => {
        if (err && (err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          log(`catalog stream failed for ${shown(song.id)}`)
        }
      })
      return
    }

    const cover = req.method === 'GET' ? /^\/catalog\/cover\/([^/]+)$/.exec(path) : null
    if (cover) {
      const id = decodeURIComponent(cover[1])
      if (id.length > MAX_TEXT) return fail(res, 400, 'that is not a cover id')
      const r = await via('cover', id, wait.cover, () => provider.openCover(id), release)
      if (!r.ok) return catalogGone(res, 502)
      if (r.value === null) return catalogGone(res)
      if (!hasBody(r.value)) { log(`catalog cover failed for ${shown(id)}`); return catalogGone(res, 502) }
      const { body } = r.value
      // An image and nothing else: the API may pass the type on to a browser.
      const type = mime(r.value.type)
      if (!type?.startsWith('image/')) {
        body.destroy()
        log(`catalog cover failed for ${shown(id)}`)
        return catalogGone(res, 502)
      }
      // Read whole before any byte is sent: a cover over the cap has to end as
      // an answer that says so, which a response already started cannot.
      const chunks: Buffer[] = []
      let size = 0
      // The same limit covers reading it: a body that stalls is destroyed,
      // which ends the loop below as a failed read.
      const stalled = setTimeout(() => body.destroy(), wait.cover)
      try {
        for await (const c of body) {
          const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array)
          size += chunk.length
          if (size > MAX_COVER_BYTES) { body.destroy(); log(`catalog cover failed for ${shown(id)}`); return catalogGone(res, 502) }
          chunks.push(chunk)
        }
      } catch {
        body.destroy()
        log(`catalog cover failed for ${shown(id)}`)
        return catalogGone(res, 502)
      } finally {
        clearTimeout(stalled)
      }
      res.writeHead(200, { 'content-type': type, 'content-length': String(size) })
      res.end(Buffer.concat(chunks))
      return
    }

    return fail(res, 404, 'no such endpoint')
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://music')

      if (req.method === 'GET' && url.pathname === '/health') return ok(res, { ok: true })

      if (!secretOk(req.headers['x-music-secret'], cfg.secret)) return fail(res, 401, 'not allowed')

      try {
        if (url.pathname.startsWith('/catalog/')) return await catalog(req, res, url.pathname)

        if (req.method === 'POST' && url.pathname === '/play') {
          const b = await readJson(req) as { room?: string; channelId?: string; url?: string; startSec?: unknown }
          if (!b.room || !b.channelId || !b.url) return fail(res, 400, 'room, channelId and url are required')
          const startSec = readStart(b.startSec)
          if (startSec === null) return fail(res, 400, 'startSec must be a whole number of seconds')
          await pub.open(b.room, b.channelId)
          // Marked before answering, so no /pause can slip in between.
          const started = cue(b.room, b.channelId)
          const current = claim(b.room, b.channelId)
          // Answered immediately: a track is minutes long and the API is not
          // going to hold a request open for it. The end arrives by callback.
          ok(res)
          void start(b.room, b.channelId, b.url, startSec, started, current)
          return
        }

        if (req.method === 'POST' && url.pathname === '/play-track') {
          const b = await readJson(req) as { room?: string; channelId?: string; trackId?: string; catalog?: unknown; startSec?: unknown }

          // A catalog song, in place of a library track.
          if (b.catalog !== undefined) {
            if (!provider) return catalogGone(res)
            if (!b.room || !b.channelId) return fail(res, 400, 'room and channelId are required')
            if (b.trackId !== undefined) return fail(res, 400, 'send a trackId or a catalog song, not both')
            const song = readSong(b.catalog)
            if (!song) return fail(res, 400, 'catalog needs an id, and its data, title and artist must fit')
            const startSec = readStart(b.startSec)
            if (startSec === null) return fail(res, 400, 'startSec must be a whole number of seconds')
            await pub.open(b.room, b.channelId)
            const started = cue(b.room, b.channelId)
            const current = claim(b.room, b.channelId)
            ok(res)
            void startCatalog(provider, b.room, b.channelId, song, startSec, started, current)
            return
          }

          if (!b.room || !b.channelId || !b.trackId) return fail(res, 400, 'room, channelId and trackId are required')
          const startSec = readStart(b.startSec)
          if (startSec === null) return fail(res, 400, 'startSec must be a whole number of seconds')
          // Shape-checked before it is put in a path, even though the API
          // composed it: one hex id is cheaper to verify than to trust.
          if (!/^[0-9a-f]{24}$/i.test(b.trackId)) return fail(res, 400, 'that is not a track id')
          await pub.open(b.room, b.channelId)
          const started = cue(b.room, b.channelId)
          const current = claim(b.room, b.channelId)
          ok(res)
          void startTrack(b.room, b.channelId, b.trackId, startSec, started, current)
          return
        }

        if (req.method === 'POST' && url.pathname === '/close') {
          const b = await readJson(req) as { room?: string; channelId?: string }
          if (!b.room || !b.channelId) return fail(res, 400, 'room and channelId are required')
          // A fetch still in flight for this channel is over too.
          latest.delete(key(b.room, b.channelId))
          await pub.close(b.room, b.channelId)
          return ok(res)
        }

        /*
         * What this service can do, so the API knows whether to offer Pause.
         *
         * A route rather than a version number: the API asks about the one
         * thing it needs. A service from before this existed answers 404,
         * and the API reads that as "cannot pause" and sends no `pausable`.
         * Also whether a catalog provider is loaded, and whether it can serve:
         * `absent`, `ready` or `unavailable`. Behind the secret like
         * everything but /health.
         */
        if (req.method === 'GET' && url.pathname === '/capabilities') {
          // Always a 200: a provider that is down says so in `catalog` and
          // does not make the service look like one that cannot pause.
          const perMinute = questionsPerMinute(provider)
          return ok(res, {
            ok: true, pause: true, catalog: await catalogStatus(),
            // Left out when the module names none: the API then keeps its own.
            ...(perMinute === null ? {} : { catalogPerMinute: perMinute }),
          })
        }

        // Hold or release the song on a channel. 200 once done; 409 when
        // there is no song there to act on — a service restarted during a
        // pause says this, and the API then starts the song again itself.
        if (req.method === 'POST' && (url.pathname === '/pause' || url.pathname === '/resume')) {
          const b = await readJson(req) as { room?: string; channelId?: string }
          if (!b.room || !b.channelId) return fail(res, 400, 'room and channelId are required')
          // A song on its way in: pausing now would hold the one on its way
          // out. See `starting`.
          if (url.pathname === '/pause' && starting.has(key(b.room, b.channelId))) {
            return fail(res, 409, 'the next song is still starting')
          }
          const done = url.pathname === '/pause'
            ? pub.pause(b.room, b.channelId)
            : pub.resume(b.room, b.channelId)
          return done ? ok(res) : fail(res, 409, 'nothing is playing there')
        }

        // ── ingest ──────────────────────────────────────────────────────
        // Raw bytes on the wire rather than multipart: there is exactly one
        // file and no fields, so a parser would be a dependency bought for
        // nothing in the container that most needs fewer of them.
        if (req.method === 'POST' && url.pathname === '/ingest/upload') {
          await runIngest(req, res)
          return
        }

        if (req.method === 'POST' && url.pathname === '/ingest/link') {
          const b = await readJson(req) as { url?: string }
          if (!b.url) return fail(res, 400, 'url is required')
          const target = b.url
          const guard = async (u: string) => {
            const r = await check(u, { anyExtension: u !== target })
            return r.ok
              ? { ok: true as const, value: { address: r.address, hostname: r.hostname, port: r.port, href: r.href } as Approved }
              : { ok: false as const, reason: r.reason }
          }
          const got = await fetchFollowing(target, guard, { maxBytes: limits.maxBytes })
          if (got.kind !== 'stream') {
            return fail(res, 422, got.kind === 'error' ? got.reason : 'that link did not lead to a file')
          }
          await runIngest(got.body, res)
          return
        }

        // Collection. The file is deleted once it has been handed over —
        // the API is putting it in GridFS and a second copy here is just
        // disk nobody is accounting for.
        if (req.method === 'GET' && /^\/ingest\/[\w-]+\/audio$/.test(url.pathname)) {
          const id = url.pathname.split('/')[2]
          const h = hold.get(id)
          if (!h) return fail(res, 404, 'that upload has expired')
          const size = await stat(h.track.audioPath).catch(() => null)
          if (!size) { await hold.drop(id); return fail(res, 404, 'that upload has expired') }
          res.writeHead(200, {
            'content-type': h.track.mimeType,
            'content-length': String(size.size),
          })
          const file = createReadStream(h.track.audioPath)
          file.pipe(res)
          // Only on a complete hand-over. Dropping on 'close' would delete
          // the file when the API's connection dropped mid-transfer, and
          // its retry would find nothing.
          file.on('end', () => { void hold.drop(id) })
          file.on('error', () => res.destroy())
          return
        }

        if (req.method === 'DELETE' && /^\/ingest\/[\w-]+$/.test(url.pathname)) {
          await hold.drop(url.pathname.split('/')[2])
          return ok(res)
        }

        return fail(res, 404, 'no such endpoint')
      } catch (e) {
        log(`request failed: ${String(e).slice(0, 200)}`)
        return fail(res, 400, 'bad request')
      }
    })()
  })

  server.listen(cfg.port, cfg.host ?? '0.0.0.0', () => log(`listening on ${cfg.host ?? '0.0.0.0'}:${cfg.port}`))
  return server
}
