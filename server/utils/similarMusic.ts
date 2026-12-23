/**
 * Which singers go together, for Autoplay to choose from.
 *
 * Two open services know: MusicBrainz says who a name is, and ListenBrainz who
 * people listen to beside them, with a few songs of each. They are told a
 * singer's name or public id and nothing else: not who asked, not where, not
 * what is playing.
 *
 * They are also free, shared and run on donations, so this file is mostly
 * manners. Each service is asked one question at a time and at most one a
 * second, its own limit headers are obeyed, a question that fails is asked again
 * after 2, 10, 60 and 300 seconds and then left, and what was learned is kept
 * for weeks, in memory and in the database (models/SimilarSingers.ts). Autoplay asks while a song is still playing, so none of that waiting
 * is heard.
 *
 * What can be had is a list, or an empty list (they were asked and know nobody),
 * or null (not known in time: ask again later). A failure is never turned into
 * "nobody".
 */
import mongoose from 'mongoose'
import { config } from '../config/env'
import { SimilarSingers, type ISimilarSingers } from '../models/SimilarSingers'
import type { Seed } from '../sockets/musicRules'
import { BoundedCache } from './musicSearch'
import { cleanTitle, foldName, sameName, singersIn } from './songNames'

export interface SimilarSinger {
  name: string
  /** Everything they are known as, `name` first. Only `name` until the rest has been looked up. */
  names: string[]
  /** Songs of theirs people listen to: at most three, and none when no title was found. */
  titles: string[]
}

const MUSICBRAINZ = 'https://musicbrainz.org'
const LISTENBRAINZ = 'https://api.listenbrainz.org'

/** Both services ask for the program, its version and where to reach its makers. */
const USER_AGENT = `Skycord/${config.version} ( https://github.com/xSMDx/skycord )`

const DAY_MS = 24 * 60 * 60_000
/** How long each kind of answer is good for. An old one is still used while a new one is fetched. */
const SINGER_MS = 90 * DAY_MS
const SIMILAR_MS = 30 * DAY_MS
const NOBODY_MS = 7 * DAY_MS

const BETWEEN_MS = 1_000
const TIMEOUT_MS = 8_000
const RETRY_MS = [2_000, 10_000, 60_000, 300_000]
/** The longest a service's own "come back later" is believed. */
const MAX_HOLD_MS = 10 * 60_000
/** Failures in a row before the log says so. */
const FAILING_AFTER = 3

const SINGERS = 10
const SONGS_EACH = 3
/**
 * The service picks a singer's songs at random, however little they are played.
 * So many are asked for, the most played looked up, and the first few kept:
 * a couple more than needed, because one song often comes in several copies.
 */
const SONGS_ASKED = 50
const SONGS_LOOKED_UP = 5
const NAMES_EACH = 30
const MAX_TEXT = 200
const MIN_SCORE = 90
const KEPT = 1_000

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

type Row = Omit<SimilarSinger, 'names'> & { mbid: string }
interface Known<T> { value: T; at: number }

let fetchIt: typeof fetch = (...a) => fetch(...a)

const sleep = (ms: number): Promise<void> => new Promise(done => {
  // Never a reason to keep the process open.
  setTimeout(done, ms).unref?.()
})

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT) : '')
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

// ── Asking ──────────────────────────────────────────────────────────────────

/** One service's queue: one question at a time, a second apart, and no sooner than the service says. */
class Lane {
  private waiting: { run: () => Promise<void>; soon: boolean }[] = []
  private busy = false
  private free = 0
  private failures = 0
  constructor(private readonly base: string, private readonly headers: () => Record<string, string>) {}

  /** `soon` goes ahead of what is not: somebody's next song waits on it. */
  private turn<T>(run: () => Promise<T>, soon: boolean): Promise<T> {
    return new Promise((done, no) => {
      const job = { soon, run: () => run().then(done, no) }
      const at = soon ? this.waiting.findIndex(j => !j.soon) : -1
      if (at < 0) this.waiting.push(job)
      else this.waiting.splice(at, 0, job)
      void this.work()
    })
  }

  private async work(): Promise<void> {
    if (this.busy) return
    this.busy = true
    while (this.waiting.length) {
      const wait = this.free - Date.now()
      if (wait > 0) { await sleep(wait); continue }
      this.free = Date.now() + BETWEEN_MS
      await this.waiting.shift()!.run()
    }
    this.busy = false
  }

  /** What the service says about its limit: none left, or come back later. */
  private obey(res: Response): void {
    const sec = (name: string) => Number(res.headers.get(name) ?? NaN)
    const later = res.status === 429 || res.status === 503 ? sec('retry-after') : NaN
    const reset = sec('x-ratelimit-remaining') <= 0 ? sec('x-ratelimit-reset-in') : NaN
    const hold = Math.max(...[later, reset].filter(n => n > 0), 0) * 1_000
    if (hold) this.free = Math.max(this.free, Date.now() + Math.min(hold, MAX_HOLD_MS))
  }

  /** One question. Its data, null for "there is no such thing" (a 400 or 404), undefined for a failure of any kind. */
  private async once(path: string, body?: unknown): Promise<unknown> {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS)
    try {
      const res = await fetchIt(this.base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'application/json', 'user-agent': USER_AGENT, ...this.headers(),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: stop.signal,
      })
      this.obey(res)
      if (res.status === 400 || res.status === 404) { void res.body?.cancel().catch(() => {}); return null }
      if (!res.ok) { void res.body?.cancel().catch(() => {}); return undefined }
      const data: unknown = await res.json()
      return isObject(data) ? data : undefined
    } catch {
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }

  async ask(path: string, soon: boolean, body?: unknown): Promise<unknown> {
    for (let i = 0; ; i++) {
      const said = await this.turn(() => this.once(path, body), soon)
      if (said !== undefined) { this.failures = 0; return said }
      if (++this.failures === FAILING_AFTER) console.warn(`[music] Autoplay: ${new URL(this.base).host} is not answering`)
      if (i >= RETRY_MS.length) return undefined
      await sleep(RETRY_MS[i])
    }
  }
}

const lanes = () => ({
  musicBrainz: new Lane(MUSICBRAINZ, () => ({})),
  listenBrainz: new Lane(LISTENBRAINZ, (): Record<string, string> => {
    const token = config.music.listenBrainzToken
    return token ? { authorization: `Token ${token}` } : {}
  }),
})

// ── What is known ───────────────────────────────────────────────────────────

const now = () => Date.now()
/** A folded name -> their MusicBrainz id, or null for nobody. */
const singers = new BoundedCache<Known<string | null>>({ max: KEPT, now, lru: true })
/** A MusicBrainz id -> the singers beside them. */
const beside = new BoundedCache<Known<Row[]>>({ max: KEPT, now, lru: true })
/** A MusicBrainz id -> what they are also known as. */
const known = new BoundedCache<Known<string[]>>({ max: KEPT * 2, now, lru: true })
const jobs = new Map<string, Promise<Row[] | null>>()
/** Singers whose other names are being asked for, so that nobody is asked about twice at once. */
const naming = new Set<string>()
let services = lanes()

/** Forget everything, and ask through `fetch`. For tests. */
export const resetSimilarMusic = (o: { fetch?: typeof fetch } = {}): void => {
  fetchIt = o.fetch ?? ((...a) => fetch(...a))
  singers.clear(); beside.clear(); known.clear(); jobs.clear(); naming.clear()
  services = lanes()
}

// ── The database's copy ─────────────────────────────────────────────────────

// Memory is asked first and is enough by itself: with no database, or one that
// fails, Autoplay only has more to ask after a restart.
const connected = () => mongoose.connection.readyState === 1
const READ_MS = 1_000

/** What the database has under these keys; nothing when it cannot say. */
const stored = async (ids: string[]): Promise<ISimilarSingers[]> => {
  if (!connected() || !ids.length) return []
  try { return await SimilarSingers.find({ _id: { $in: ids } }).maxTimeMS(READ_MS).lean<ISimilarSingers[]>() } catch { return [] }
}

/** Keep one answer. Nobody waits for it, and two that are kept at once are the same answer. */
const store = (id: string, fields: Partial<ISimilarSingers>, at: number): void => {
  if (!connected()) return
  void (async () => {
    try { await SimilarSingers.updateOne({ _id: id }, { $set: { ...fields, checkedAt: new Date(at) } }, { upsert: true }) } catch { /* asked again another day */ }
  })()
}

/** Bring into memory who this name is, if memory does not know. */
const recallSinger = async (key: string): Promise<void> => {
  if (singers.get(key)) return
  const [d] = await stored([`singer:${key}`])
  if (d && d.mbid !== undefined && !singers.get(key)) singers.set(key, { value: d.mbid, at: d.checkedAt.getTime() })
}

/** Bring into memory who goes with this singer, and what those are also known as. */
const recallNear = async (mbid: string): Promise<void> => {
  if (beside.get(mbid)) return
  const [d] = await stored([`near:${mbid}`])
  if (!d?.similar || beside.get(mbid)) return
  const names = await stored(d.similar.filter(r => !known.get(r.mbid)).map(r => `names:${r.mbid}`))
  for (const n of names) if (n.names) known.set(n._id.slice('names:'.length), { value: n.names, at: n.checkedAt.getTime() })
  if (!beside.get(mbid)) beside.set(mbid, { value: d.similar, at: d.checkedAt.getTime() })
}

const singerIsOld = (k: Known<string | null>) => now() - k.at > (k.value === null ? NOBODY_MS : SINGER_MS)
const namesAreOld = (k: Known<string[]>) => now() - k.at > SINGER_MS
const listIsOld = (k: Known<Row[]>) => now() - k.at > (k.value.length ? SIMILAR_MS : NOBODY_MS)

/** The list for a name as far as it is known, and whether any of it is old. Undefined: not known. */
const recall = (key: string): { rows: Row[]; old: boolean } | undefined => {
  const who = singers.get(key)
  if (!who) return undefined
  if (who.value === null) return { rows: [], old: singerIsOld(who) }
  const near = beside.get(who.value)
  return near && { rows: near.value, old: singerIsOld(who) || listIsOld(near) }
}

// ── The two questions ───────────────────────────────────────────────────────

/** Inside a quoted phrase only the quote and the backslash mean anything. */
const quoted = (s: string): string => `"${s.replace(/[\\"]/g, '\\$&')}"`

const namesIn = (v: Record<string, unknown>): string[] =>
  [text(v.name), ...list(v.aliases).map(a => (isObject(a) ? text(a.name) : ''))].filter(Boolean)

/** Who this is: their id, null for nobody by that name, undefined when it could not be asked. */
const findSinger = async (name: string): Promise<string | null | undefined> => {
  const q = encodeURIComponent(`artist:${quoted(name)} OR alias:${quoted(name)}`)
  const said = await services.musicBrainz.ask(`/ws/2/artist?fmt=json&limit=3&query=${q}`, true)
  if (said === undefined) return undefined
  // The best match or nobody: a wrong singer would choose a whole evening's songs.
  const best = isObject(said) ? list(said.artists)[0] : null
  if (!isObject(best) || !(Number(best.score) >= MIN_SCORE)) return null
  if (typeof best.id !== 'string' || !UUID.test(best.id)) return null
  return namesIn(best).some(n => sameName(n, name)) ? best.id : null
}

/** The singers beside this one, with a few songs of each. Undefined when it could not be asked. */
const findSimilar = async (mbid: string): Promise<Row[] | undefined> => {
  const radio = await services.listenBrainz.ask(
    `/1/lb-radio/artist/${mbid}?mode=easy&max_similar_artists=${SINGERS}&max_recordings_per_artist=${SONGS_ASKED}&pop_begin=0&pop_end=100`, true)
  if (radio === undefined) return undefined
  const rows = new Map<string, { row: Row; songs: { id: string; plays: number }[] }>()
  for (const r of Object.values(radio ?? {}).flatMap(list)) {
    if (!isObject(r)) continue
    const [who, song, name] = [text(r.similar_artist_mbid), text(r.recording_mbid), text(r.similar_artist_name)]
    if (!UUID.test(who) || !name || who === mbid) continue
    if (!rows.has(who) && rows.size >= SINGERS) continue
    const at = rows.get(who) ?? { row: { mbid: who, name, titles: [] }, songs: [] }
    if (UUID.test(song)) at.songs.push({ id: song, plays: Number(r.total_listen_count) || 0 })
    rows.set(who, at)
  }
  for (const r of rows.values()) r.songs = r.songs.sort((a, b) => b.plays - a.plays).slice(0, SONGS_LOOKED_UP)
  const wanted = [...rows.values()].flatMap(r => r.songs.map(s => s.id))
  if (wanted.length) {
    const titles = await services.listenBrainz.ask('/1/metadata/recording/', true, { recording_mbids: wanted, inc: 'artist' })
    if (titles === undefined) return undefined
    for (const { row, songs } of rows.values()) {
      const had = new Set<string>()
      for (const { id } of songs) {
        const about = isObject(titles) ? titles[id] : null
        const title = isObject(about) && isObject(about.recording) ? text(about.recording.name) : ''
        const same = foldName(cleanTitle(title)) || title
        if (!title || had.has(same) || row.titles.length >= SONGS_EACH) continue
        had.add(same)
        row.titles.push(title)
      }
    }
  }
  return [...rows.values()].map(r => r.row)
}

/**
 * Look up what they are also known as, one by one and behind everything else.
 * One that could not be had is asked for again the next time its list is used.
 */
const learnNames = (rows: Row[]): void => {
  for (const row of rows) {
    const have = known.get(row.mbid)
    if ((have && !namesAreOld(have)) || naming.has(row.mbid)) continue
    naming.add(row.mbid)
    void services.musicBrainz.ask(`/ws/2/artist/${row.mbid}?fmt=json&inc=aliases`, false).then(said => {
      naming.delete(row.mbid)
      if (said === undefined) return
      const names = isObject(said) ? namesIn(said).slice(0, NAMES_EACH) : []
      known.set(row.mbid, { value: names, at: now() })
      store(`names:${row.mbid}`, { names }, now())
    })
  }
}

// ── Looking somebody up ─────────────────────────────────────────────────────

const nameOf = (seed: Seed): string => text(seed.latinArtist) || text(seed.artist)

const lookUp = async (key: string, name: string): Promise<Row[] | null> => {
  const before = singers.get(key)
  let who = before && !singerIsOld(before) ? before.value : undefined
  if (who === undefined) {
    // A line with two singers in it is nobody's name: then the first of them.
    for (const n of singersIn(name).slice(0, 2)) {
      who = await findSinger(n)
      if (who !== null) break
    }
    if (who === undefined) return null
    singers.set(key, { value: who, at: now() })
    store(`singer:${key}`, { mbid: who }, now())
  }
  if (who === null) return []

  await recallNear(who)
  const near = beside.get(who)
  if (near && !listIsOld(near)) return near.value
  const rows = await findSimilar(who)
  if (!rows) return null
  beside.set(who, { value: rows, at: now() })
  store(`near:${who}`, { similar: rows }, now())
  learnNames(rows)
  return rows
}

/** One lookup per singer at a time, shared by everyone who wants it. */
const job = (key: string, name: string): Promise<Row[] | null> => {
  const running = jobs.get(key)
  if (running) return running
  const started = lookUp(key, name).catch(() => null).finally(() => {
    if (jobs.get(key) === started) jobs.delete(key)
  })
  jobs.set(key, started)
  return started
}

/** The list from the database, if a restart has emptied memory; else from the services. */
const learn = async (key: string, name: string): Promise<Row[] | null> => {
  await recallSinger(key)
  const who = singers.get(key)?.value
  if (who) await recallNear(who)
  const have = recall(key)
  if (have && !have.old) return have.rows
  const looking = job(key, name)
  return have ? have.rows : looking
}

/** The list as it is handed out, with every other name known by now; the ones that are not are asked for. */
const shown = (rows: Row[]): SimilarSinger[] => {
  learnNames(rows)
  return rows.map(r => ({
    name: r.name,
    names: [...new Set([r.name, ...(known.get(r.mbid)?.value ?? [])])].slice(0, NAMES_EACH),
    titles: [...r.titles],
  }))
}

/**
 * The singers who go with this one. An empty list: they were asked and know
 * nobody (or this instance does not ask). Null: not known within `waitMs`, or
 * the wait was ended; the lookup carries on, so a later call may have it.
 */
export const similarSingers = async (seed: Seed, waitMs: number, signal: AbortSignal): Promise<SimilarSinger[] | null> => {
  const name = nameOf(seed)
  const key = foldName(name)
  if (!config.music.autoplayLookup || !key) return []
  const have = recall(key)
  if (have) {
    if (have.old) void job(key, name)
    return shown(have.rows)
  }
  const looking = learn(key, name)
  if (signal.aborted) return null
  const rows = await new Promise<Row[] | null>(done => {
    const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done(null) }
    const timer = setTimeout(end, waitMs)
    timer.unref?.()
    signal.addEventListener('abort', end)
    void looking.then(r => { clearTimeout(timer); signal.removeEventListener('abort', end); done(r) })
  })
  return rows && shown(rows)
}

/** Start finding out, for a song that has just begun: the answer is wanted when it ends. */
export const warmSimilar = (seed: Seed): void => {
  void similarSingers(seed, 0, new AbortController().signal)
}
