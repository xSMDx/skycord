/**
 * Combined search: the member's own library first, then the catalog, behind a
 * cache, two sliding limits and a cover proxy.
 *
 * The music service client is mocked, so nothing here needs a service or a
 * provider. What is checked is what the API does with what the client says:
 * what it caches, what it counts, what it refuses to ask, and above all what
 * it lets out. A provider's opaque `data` and any address it hands back stay
 * in the API's memory; no response may carry either.
 *
 * Time is the module's own clock (`setMusicSearchClock`), not a faked Date:
 * access tokens are checked against Date.now, and a test that jumps half an
 * hour would sign its own member out.
 */
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { app, auth, connectDb, disconnectDb, register, resetDb, type TestUser } from './helpers'
import { Track } from '../models/Track'
import {
  catalogSearch, catalogTracks, catalogCover, catalogStatusFresh, catalogPerMinute, catalogStatus, catalogTop,
  type ProviderTrack,
} from '../utils/musicService'
import {
  BoundedCache, SlidingWindow, normaliseQuery, searchCatalog, lookupCatalog, catalogCoverFor,
  resetMusicSearch, setMusicSearchClock, musicSearchSizes,
  autoplaySearch, autoplayTop, autoplaySong, singerMemory, catalogSource, TOP_SONGS, LOOKUP_TTL_MS,
  MAX_QUERIES, MAX_SEARCH_IDS, MAX_LOOKUPS, MAX_COVERS, SEARCH_TTL_MS, LOOKUP_BATCH,
  SEARCHES_PER_MEMBER, SEARCHES_PER_INSTANCE,
} from '../utils/musicSearch'

vi.mock('../utils/musicService', async (orig) => ({
  ...(await orig<typeof import('../utils/musicService')>()),
  catalogSearch: vi.fn(),
  catalogTracks: vi.fn(),
  catalogCover: vi.fn(),
  catalogStatusFresh: vi.fn(),
  catalogStatus: vi.fn(),
  catalogPerMinute: vi.fn(),
  catalogTop: vi.fn(),
}))

const search = vi.mocked(catalogSearch)
const lookup = vi.mocked(catalogTracks)
const cover = vi.mocked(catalogCover)
const statusFresh = vi.mocked(catalogStatusFresh)
const statusNow = vi.mocked(catalogStatus)
const perMinute = vi.mocked(catalogPerMinute)
const top = vi.mocked(catalogTop)

let me: TestUser
let someoneElse: TestUser
let now = 1_800_000_000_000
const tick = (ms: number) => { now += ms }

beforeAll(async () => {
  await connectDb()
  // A $text query needs its index; the first test must not race the build.
  await Track.init()
})
afterAll(async () => { await disconnectDb() })
beforeEach(async () => {
  await resetDb()
  resetMusicSearch()
  now = 1_800_000_000_000
  setMusicSearchClock(() => now)
  vi.resetAllMocks()
  statusFresh.mockResolvedValue('ready')
  statusNow.mockReturnValue('ready')
  perMinute.mockReturnValue(null)
  search.mockResolvedValue([])
  top.mockResolvedValue([])
  lookup.mockResolvedValue([])
  cover.mockResolvedValue(null)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  me = await register()
  someoneElse = await register()
})
afterEach(() => {
  vi.restoreAllMocks()
  resetMusicSearch()
})

/** A song as the provider describes it, with the things that must never leave. */
const song = (n: number | string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id: `song-${n}`, title: `Chera Rafti ${n}`, artist: 'Ebi', artistId: 'artist-1', album: 'Album',
  durationSec: 200, hasCover: true, data: 'https://cdn.example.test/raw?k=abc',
  // Not a field of ProviderTrack: a provider that sends one anyway must not be copied from.
  ...({ coverUrl: 'https://img.example.test/c.jpg' } as object),
  ...over,
})

const songs = (from: number, count: number) => Array.from({ length: count }, (_, i) => song(from + i))

const giveTrack = (owner: TestUser, over: Record<string, unknown> = {}) =>
  Track.create({
    ownerId: new Types.ObjectId(owner.id),
    title: 'Chera Rafti Live', artist: 'Ebi', album: '', durationSec: 270, bytes: 10,
    coverWebp: 'data:image/webp;base64,AAAA',
    store: { kind: 'gridfs', id: new Types.ObjectId() }, source: 'upload', scan: 'skipped',
    ...over,
  })

const find = (q: string, extra = '', who = me) =>
  app().get(`/music/search?q=${encodeURIComponent(q)}${extra}`).set(auth(who))

// ── The combined answer ─────────────────────────────────────────────────────

describe('GET /music/search', () => {
  it('library hits come first and catalog hits follow', async () => {
    await giveTrack(me)
    search.mockResolvedValue([song(1), song(2)])

    const r = await find('chera rafti').expect(200)

    expect(Object.keys(r.body)).toEqual(['library', 'catalog', 'catalogStatus'])
    expect(r.body.catalogStatus).toBe('ready')
    expect(r.body.library).toEqual([{
      source: 'library', id: expect.any(String), title: 'Chera Rafti Live', artist: 'Ebi',
      durationSec: 270, cover: 'data:image/webp;base64,AAAA', coverPath: null,
    }])
    expect(r.body.catalog).toEqual([
      { source: 'catalog', id: 'song-1', title: 'Chera Rafti 1', artist: 'Ebi', durationSec: 200, cover: null, coverPath: '/music/cover/catalog/song-1' },
      { source: 'catalog', id: 'song-2', title: 'Chera Rafti 2', artist: 'Ebi', durationSec: 200, cover: null, coverPath: '/music/cover/catalog/song-2' },
    ])
  })

  it('a saved song is listed once: the catalog group leaves out what the library group returns, and never the reverse', async () => {
    await giveTrack(me, { title: 'Chera Rafti Saved', store: { kind: 'catalog', id: 'song-1' }, source: 'catalog' })
    await giveTrack(me, { title: 'Chera Rafti Own' })
    search.mockResolvedValue([song(1), song(2)])

    const r = await find('chera rafti').expect(200)

    expect(r.body.library.map((h: { title: string }) => h.title).sort()).toEqual(['Chera Rafti Own', 'Chera Rafti Saved'])
    expect(r.body.catalog.map((h: { id: string }) => h.id)).toEqual(['song-2'])
  })

  it('a catalog-only search keeps every hit: no library was asked, so nothing is left out', async () => {
    await giveTrack(me, { title: 'Chera Rafti Saved', store: { kind: 'catalog', id: 'song-1' }, source: 'catalog' })
    search.mockResolvedValue([song(1), song(2)])
    const r = await find('chera rafti', '&scope=catalog').expect(200)
    expect(r.body.catalog.map((h: { id: string }) => h.id)).toEqual(['song-1', 'song-2'])
  })

  it('a saved song the library group did not return (not matching) stays in the catalog group', async () => {
    await giveTrack(me, { title: 'Something Else Entirely', store: { kind: 'catalog', id: 'song-1' }, source: 'catalog' })
    search.mockResolvedValue([song(1)])
    const r = await find('chera rafti').expect(200)
    expect(r.body.library).toEqual([])
    expect(r.body.catalog.map((h: { id: string }) => h.id)).toEqual(['song-1'])
  })

  it('scope=library never calls the music service', async () => {
    await giveTrack(me)

    const r = await find('chera', '&scope=library').expect(200)

    expect(r.body.library).toHaveLength(1)
    expect(r.body.catalog).toEqual([])
    expect(r.body.catalogStatus).toBe('ready')
    expect(search).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
    expect(cover).not.toHaveBeenCalled()
    expect(statusFresh).not.toHaveBeenCalled()
  })

  it('a library-only search is answered at once with what the API last learned, however the service is', async () => {
    await giveTrack(me)
    statusNow.mockReturnValue('unavailable')
    // A service that never answers its status probe: nothing here may wait on it.
    statusFresh.mockReturnValue(new Promise(() => {}))

    const r = await find('chera', '&scope=library').expect(200)

    expect(r.body.library).toHaveLength(1)
    expect(r.body.catalog).toEqual([])
    expect(r.body.catalogStatus).toBe('unavailable')
    expect(statusFresh).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
  })

  it('scope=catalog leaves the library out', async () => {
    await giveTrack(me)
    search.mockResolvedValue([song(1)])

    const r = await find('chera', '&scope=catalog').expect(200)

    expect(r.body.library).toEqual([])
    expect(r.body.catalog).toHaveLength(1)
  })

  it('asks the service for the normalised query and twenty songs', async () => {
    await find('  Chera   RAFTI ').expect(200)
    expect(search).toHaveBeenCalledWith('chera rafti', 20)
  })

  it('a repeated query within 30 minutes is served from the cache', async () => {
    search.mockResolvedValue([song(1)])

    const first = await find('Chera  Rafti').expect(200)
    const second = await find('chera rafti').expect(200)

    expect(search).toHaveBeenCalledTimes(1)
    expect(second.body.catalog).toEqual(first.body.catalog)
    expect(second.body.catalogStatus).toBe('ready')
  })

  it('a cached query is asked again once 30 minutes have passed', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera rafti').expect(200)
    tick(SEARCH_TTL_MS - 1_000)
    await find('chera rafti').expect(200)
    expect(search).toHaveBeenCalledTimes(1)
    tick(2_000)
    await find('chera rafti').expect(200)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('the 21st search in a minute is rate-limited but library hits still return', async () => {
    await giveTrack(me)
    for (let i = 0; i < SEARCHES_PER_MEMBER; i++) {
      const r = await find(`chera ${i}`).expect(200)
      expect(r.body.catalogStatus).toBe('ready')
    }
    expect(search).toHaveBeenCalledTimes(20)

    const r = await find('chera one more').expect(200)

    expect(r.body.catalogStatus).toBe('rate-limited')
    expect(r.body.catalog).toEqual([])
    expect(r.body.library).toHaveLength(1)
    expect(search).toHaveBeenCalledTimes(20)

    // Cached answers cost nothing, even now.
    const again = await find('chera 3').expect(200)
    expect(again.body.catalogStatus).toBe('ready')

    // And the window slides: a minute on, the member can search again.
    tick(61_000)
    const later = await find('chera one more').expect(200)
    expect(later.body.catalogStatus).toBe('ready')
  })

  it('catalog unavailable still returns library hits and the status', async () => {
    await giveTrack(me)
    statusFresh.mockResolvedValue('unavailable')

    const down = await find('chera').expect(200)
    expect(down.body.catalogStatus).toBe('unavailable')
    expect(down.body.catalog).toEqual([])
    expect(down.body.library).toHaveLength(1)
    expect(search).not.toHaveBeenCalled()

    statusFresh.mockResolvedValue('absent')
    const none = await find('chera').expect(200)
    expect(none.body.catalogStatus).toBe('absent')
    expect(none.body.library).toHaveLength(1)

    // Ready on paper, but the service could not answer: told as unavailable.
    statusFresh.mockResolvedValue('ready')
    search.mockResolvedValue(null)
    const failed = await find('chera').expect(200)
    expect(failed.body.catalogStatus).toBe('unavailable')
    expect(failed.body.library).toHaveLength(1)
  })

  it('hits never carry an address or opaque data', async () => {
    await giveTrack(me)
    search.mockResolvedValue([song(1), song(2, { hasCover: false })])

    const r = await find('chera').expect(200)
    const text = JSON.stringify(r.body)

    expect(text).not.toContain('http')
    expect(text).not.toMatch(/"data"\s*:/)
    expect(text).not.toContain('k=abc')
    expect(text).not.toContain('coverUrl')
    expect(text).not.toContain('artistId')
    // Field by field, and nothing else.
    for (const hit of [...r.body.library, ...r.body.catalog]) {
      expect(Object.keys(hit).sort()).toEqual(['artist', 'cover', 'coverPath', 'durationSec', 'id', 'source', 'title'])
    }
  })

  it('hits never carry the Latin names or the singer\'s id', async () => {
    search.mockResolvedValue([song(1, { latinTitle: 'LATIN-TITLE', latinArtist: 'LATIN-ARTIST', artistId: 'ARTIST-ID' })])
    const text = JSON.stringify((await find('chera rafti').expect(200)).body)
    for (const secret of ['LATIN-TITLE', 'LATIN-ARTIST', 'ARTIST-ID', 'latin', 'artistId']) expect(text).not.toContain(secret)
  })

  it('a song without a cover gets no cover path, and neither does an id the cover route would refuse', async () => {
    search.mockResolvedValue([
      song(1, { hasCover: false }),
      song(2, { id: 'has.a.dot/and:more' }),
      song(3, { id: 'x'.repeat(65) }),
      song(4),
    ])

    const r = await find('chera').expect(200)

    expect(r.body.catalog.map((h: { coverPath: string | null }) => h.coverPath)).toEqual([
      null, null, null, '/music/cover/catalog/song-4',
    ])
    expect(r.body.catalog).toHaveLength(4)   // still listed: it can be played
  })

  it('a catalog answer is cut to twenty and has no repeated song', async () => {
    search.mockResolvedValue([...songs(1, 25), song(1)])
    const r = await find('chera').expect(200)
    expect(r.body.catalog).toHaveLength(20)
    expect(new Set(r.body.catalog.map((h: { id: string }) => h.id)).size).toBe(20)
  })

  it('library hits are the caller\'s own, newest first, at most twenty', async () => {
    for (let i = 0; i < 22; i++) await giveTrack(me, { title: `Chera ${i}`, createdAt: new Date(now - i * 1000) })
    await giveTrack(someoneElse, { title: 'Chera Secret' })

    const r = await find('chera', '&scope=library').expect(200)

    expect(r.body.library).toHaveLength(20)
    expect(r.body.library[0].title).toBe('Chera 0')
    expect(JSON.stringify(r.body)).not.toContain('Secret')
  })

  it('a query full of regex characters is just words, and does not error', async () => {
    await giveTrack(me, { title: 'a b' })
    for (const q of ['a.*(b', '[', '(', '\\', '^$', 'a|b)(', '"', '-a', '\\Q']) {
      const r = await find(q).expect(200)
      expect(Array.isArray(r.body.library)).toBe(true)
    }
  })

  it('a library failure is answered plainly and logs no query', async () => {
    vi.spyOn(Track, 'find').mockImplementation((() => { throw new Error('exploded on needle-in-the-query') }) as never)

    const r = await find('needle-in-the-query').expect(500)

    expect(JSON.stringify(r.body)).not.toContain('needle')
    const said = JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls])
    expect(said).not.toContain('needle')
    expect(said).toContain('library search failed')
  })

  it('needs a session', async () => {
    await app().get('/music/search?q=chera').expect(401)
    await app().get('/music/cover/catalog/song-1').expect(401)
  })
})

describe('what a search may be', () => {
  it('q is 1 to 100 characters after trimming', async () => {
    await app().get('/music/search').set(auth(me)).expect(400)
    await find('').expect(400)
    await find('    ').expect(400)
    await find('a'.repeat(101)).expect(400)
    await find(`  ${'a'.repeat(100)}  `).expect(200)
    await find('a').expect(200)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('q must be one string', async () => {
    await app().get('/music/search?q=a&q=b').set(auth(me)).expect(400)
    await app().get('/music/search?q[]=a').set(auth(me)).expect(400)
    await app().get('/music/search?q[x]=a').set(auth(me)).expect(400)
  })

  it('q is checked after normalising: letters that expand are counted as they will be sent', async () => {
    // One character that NFKC turns into eighteen.
    await find('\uFDFA'.repeat(10)).expect(400)
    await find('\uFDFA'.repeat(5)).expect(200)
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('control characters are refused', async () => {
    await find('a\u0000b').expect(400)
    await find('a\u0007b').expect(400)
    expect(search).not.toHaveBeenCalled()
  })

  it('an unknown scope or type is a 400, and the service is not asked', async () => {
    await find('chera', '&scope=everything').expect(400)
    await find('chera', '&scope=').expect(400)
    await find('chera', '&type=artists').expect(400)
    await find('chera', '&type=songs').expect(200)
    await find('chera', '&scope=all&type=songs').expect(200)
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('a bad query does not use up a search', async () => {
    for (let i = 0; i < 30; i++) await find('').expect(400)
    const r = await find('chera').expect(200)
    expect(r.body.catalogStatus).toBe('ready')
  })
})

describe('normaliseQuery', () => {
  it('folds width and case, trims, and collapses inner spaces', () => {
    expect(normaliseQuery('  Chera \t\n Rafti  ')).toBe('chera rafti')
    expect(normaliseQuery('ＣＨＥＲＡ')).toBe('chera')
    expect(normaliseQuery('')).toBe('')
  })
})

// ── The limits ──────────────────────────────────────────────────────────────

describe('the limits', () => {
  it('the instance limit applies across members', async () => {
    const members = Array.from({ length: 7 }, (_, i) => `member-${i}`)
    search.mockResolvedValue([song(1)])
    // 120 distinct searches, none from a member past their own 20.
    for (let i = 0; i < SEARCHES_PER_INSTANCE; i++) {
      const r = await searchCatalog(`query ${i}`, members[i % 7])
      expect(r.ok).toBe(true)
    }
    expect(search).toHaveBeenCalledTimes(SEARCHES_PER_INSTANCE)

    const over = await searchCatalog('query 121', members[0])
    expect(over).toEqual({ ok: false, reason: 'rate-limited' })
    expect(search).toHaveBeenCalledTimes(SEARCHES_PER_INSTANCE)

    // A cached answer is still free for everyone.
    expect((await searchCatalog('query 5', members[3])).ok).toBe(true)

    tick(61_000)
    expect((await searchCatalog('query 121', members[0])).ok).toBe(true)
  })

  it('the instance limit is the source\'s own when it says one', async () => {
    perMinute.mockReturnValue(3)
    search.mockResolvedValue([song(1)])
    for (const m of ['a', 'b', 'c']) expect((await searchCatalog(`by ${m}`, m)).ok).toBe(true)
    expect(await searchCatalog('by d', 'd')).toEqual({ ok: false, reason: 'rate-limited' })
    expect(search).toHaveBeenCalledTimes(3)
    // It can change while the server runs: the module was updated, or taken out.
    perMinute.mockReturnValue(null)
    expect((await searchCatalog('by d', 'd')).ok).toBe(true)
  })

  it('a busy source is rate-limited to the member, not unavailable, and is asked again', async () => {
    search.mockResolvedValue('busy')
    expect(await searchCatalog('ebi', me.id)).toEqual({ ok: false, reason: 'rate-limited' })
    search.mockResolvedValue([song(1)])
    expect(await searchCatalog('ebi', me.id)).toMatchObject({ ok: true, tracks: [{ id: 'song-1' }] })
  })

  it('a busy lookup leaves the ids unknown, and is asked again', async () => {
    lookup.mockResolvedValue('busy')
    expect((await lookupCatalog(['song-1'], me.id)).size).toBe(0)
    lookup.mockResolvedValue([song(1)])
    expect([...(await lookupCatalog(['song-1'], me.id)).keys()]).toEqual(['song-1'])
  })

  it('thirty searches at once from one member: twenty reach the service, ten are rate-limited', async () => {
    // The slot has to be taken before the service is awaited. Taken after, all
    // thirty would see room and all thirty would be sent.
    const waiting: Array<() => void> = []
    search.mockImplementation(() => new Promise(done => { waiting.push(() => done([song(1)])) }))

    const all = Array.from({ length: 30 }, (_, i) => searchCatalog(`query ${i}`, 'one-member'))
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(SEARCHES_PER_MEMBER))
    // Let anything that is going to go wrong go wrong before the service answers.
    await new Promise(r => setTimeout(r, 20))
    expect(search).toHaveBeenCalledTimes(SEARCHES_PER_MEMBER)
    waiting.forEach(done => done())

    const answers = await Promise.all(all)
    expect(answers.filter(a => a.ok)).toHaveLength(SEARCHES_PER_MEMBER)
    expect(answers.filter(a => !a.ok && a.reason === 'rate-limited')).toHaveLength(30 - SEARCHES_PER_MEMBER)
    expect(search).toHaveBeenCalledTimes(SEARCHES_PER_MEMBER)
  })

  it('a refused member does not use up a slot of the instance', async () => {
    search.mockResolvedValue([])
    for (let i = 0; i < SEARCHES_PER_MEMBER; i++) await searchCatalog(`q ${i}`, 'greedy')
    for (let i = 0; i < 50; i++) expect(await searchCatalog(`more ${i}`, 'greedy')).toEqual({ ok: false, reason: 'rate-limited' })
    // 20 slots used of the instance's 120; four other members have 100 left.
    for (let m = 0; m < 5; m++) for (let i = 0; i < 20; i++) {
      const r = await searchCatalog(`m${m} ${i}`, `other-${m}`)
      expect(r.ok).toBe(true)
    }
  })

  it('the catalog being down does not use up a search', async () => {
    statusFresh.mockResolvedValue('unavailable')
    for (let i = 0; i < 50; i++) expect(await searchCatalog(`q ${i}`, 'm')).toEqual({ ok: false, reason: 'unavailable' })
    statusFresh.mockResolvedValue('ready')
    expect((await searchCatalog('q 0', 'm')).ok).toBe(true)
  })

  it('the cache keeps at most 500 queries, oldest out', async () => {
    search.mockImplementation(async q => [song(`${q}-a`)])
    const total = MAX_QUERIES + 100
    const asked: string[] = []
    // 120 an instance per minute: six members, one minute apart, stay inside both limits.
    for (let i = 0; i < total; i++) {
      if (i && i % SEARCHES_PER_INSTANCE === 0) tick(61_000)
      asked.push(`query ${i}`)
      expect((await searchCatalog(`query ${i}`, `member-${i % 6}`)).ok).toBe(true)
    }
    expect(musicSearchSizes().searches).toBe(MAX_QUERIES)
    expect(musicSearchSizes().ids).toBeLessThanOrEqual(MAX_SEARCH_IDS)

    search.mockClear()
    tick(61_000)   // the last batch used up the instance's minute
    // The newest is still cached, the oldest was let go.
    await searchCatalog(asked[total - 1], 'fresh-member')
    expect(search).not.toHaveBeenCalled()
    await searchCatalog(asked[0], 'fresh-member')
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('the id index holds every id of every cached query, and no more than that', async () => {
    let n = 0
    search.mockImplementation(async () => songs((n += 20), 20))
    for (let i = 0; i < MAX_QUERIES + 50; i++) {
      if (i && i % SEARCHES_PER_INSTANCE === 0) tick(61_000)
      await searchCatalog(`query ${i}`, `member-${i % 6}`)
    }
    expect(musicSearchSizes().ids).toBe(MAX_SEARCH_IDS)
    expect(musicSearchSizes().searches).toBe(MAX_QUERIES)
    // The oldest query still cached is query 50; one of its songs must still be known.
    search.mockClear()
    const kept = await searchCatalog('query 50', 'fresh-member')
    expect(search).not.toHaveBeenCalled()
    expect(kept.ok && kept.tracks.length).toBe(20)
    const found = await lookupCatalog(kept.ok ? kept.tracks.map(t => t.id) : [], 'fresh-member')
    expect(found.size).toBe(20)
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('BoundedCache', () => {
  it('lets the oldest go at the limit, and a re-set counts as new', () => {
    const c = new BoundedCache<number>({ max: 3, ttlMs: 1000, now: () => now })
    c.set('a', 1); c.set('b', 2); c.set('c', 3)
    c.set('a', 10)           // a is now the newest
    c.set('d', 4)            // b goes
    expect(c.size).toBe(3)
    expect(c.get('b')).toBeUndefined()
    expect([c.get('a'), c.get('c'), c.get('d')]).toEqual([10, 3, 4])
  })

  it('forgets after its time, and counts nothing it has forgotten', () => {
    const c = new BoundedCache<number>({ max: 10, ttlMs: 1000, now: () => now })
    c.set('a', 1)
    tick(500); c.set('b', 2)
    tick(600)
    expect(c.get('a')).toBeUndefined()
    expect(c.get('b')).toBe(2)
    expect(c.size).toBe(1)
  })

  it('as an LRU, a read keeps an entry', () => {
    const c = new BoundedCache<number>({ max: 2, now: () => now, lru: true })
    c.set('a', 1); c.set('b', 2)
    expect(c.get('a')).toBe(1)
    c.set('c', 3)            // b is the least recently used
    expect(c.get('b')).toBeUndefined()
    expect(c.get('a')).toBe(1)
  })
})

describe('SlidingWindow', () => {
  it('counts the last minute and not a fixed one', () => {
    const w = new SlidingWindow(3, 60_000, () => now)
    for (let i = 0; i < 3; i++) { expect(w.room('k')).toBe(true); w.record('k'); tick(10_000) }
    expect(w.room('k')).toBe(false)   // 30 s in, three recorded
    tick(30_001)                       // the first is now more than a minute old
    expect(w.room('k')).toBe(true)
    w.record('k')
    expect(w.room('k')).toBe(false)
  })

  it('counts what was used in the last minute, and takes a limit that moves', () => {
    let at = 0
    let limit = 2
    const w = new SlidingWindow(() => limit, 60_000, () => at)
    expect(w.count('a')).toBe(0)
    w.record('a'); at = 30_000; w.record('a')
    expect(w.count('a')).toBe(2)
    expect(w.room('a')).toBe(false)
    limit = 3
    expect(w.room('a')).toBe(true)
    at = 60_001
    expect(w.count('a')).toBe(1)
    expect(w.count('nobody')).toBe(0)
  })

  it('forgets members who have gone quiet', () => {
    const w = new SlidingWindow(3, 60_000, () => now)
    for (let i = 0; i < 100; i++) w.record(`m${i}`)
    expect(w.size).toBe(100)
    tick(61_000)
    w.room('someone')                  // any look sweeps the idle ones
    expect(w.size).toBeLessThanOrEqual(1)
  })
})

// ── Lookups by id ───────────────────────────────────────────────────────────

describe('what Autoplay may ask', () => {
  const quiet = () => new AbortController().signal
  /** Moves the waiting and the counting together, as real time would. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 1_000) { tick(Math.min(1_000, left)); await vi.advanceTimersByTimeAsync(Math.min(1_000, left)) }
  }
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
  afterEach(() => { vi.useRealTimers() })

  it('waits until half of the allowance is free, then asks once', async () => {
    perMinute.mockReturnValue(20)
    for (let i = 0; i < 10; i++) await searchCatalog(`by people ${i}`, 'someone')
    search.mockClear()
    search.mockResolvedValue([song(1)])

    const answer = autoplaySearch('nazm doshanbe', quiet())
    await pass(50_000)
    expect(search).not.toHaveBeenCalled()
    await pass(12_000)
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith('nazm doshanbe', 20)
    expect((await answer)!.map(t => t.id)).toEqual(['song-1'])
  })

  it('with no limit named it goes as if there were twenty, and people keep theirs', async () => {
    for (let i = 0; i < 10; i++) await autoplaySearch(`by autoplay ${i}`, quiet())
    expect(search).toHaveBeenCalledTimes(10)
    const eleventh = autoplaySearch('one more', quiet())
    await pass(3_000)
    expect(search).toHaveBeenCalledTimes(10)
    expect((await searchCatalog('by a person', 'someone')).ok).toBe(true)
    await pass(60_000)
    expect(await eleventh).toEqual([])
  })

  it('people can use the whole allowance while Autoplay waits', async () => {
    perMinute.mockReturnValue(20)
    for (let i = 0; i < 10; i++) await searchCatalog(`first ${i}`, 'a')
    const waiting = new AbortController()
    void autoplaySearch('later', waiting.signal)
    for (let i = 0; i < 10; i++) expect((await searchCatalog(`second ${i}`, 'b')).ok).toBe(true)
    waiting.abort()
  })

  it('searches and popular lists both count toward the instance, and toward no member', async () => {
    perMinute.mockReturnValue(4)
    await autoplaySearch('one', quiet())
    await autoplayTop('artist-1', quiet())
    for (const m of ['a', 'b']) expect((await searchCatalog(`by ${m}`, m)).ok).toBe(true)
    expect(await searchCatalog('by c', 'c')).toEqual({ ok: false, reason: 'rate-limited' })
  })

  it('what is remembered costs nothing', async () => {
    search.mockResolvedValue([song(1)])
    top.mockResolvedValue([song(2), song(3)])
    await searchCatalog('Nazm  Doshanbe', 'someone')
    expect((await autoplaySearch('nazm doshanbe', quiet()))!.map(t => t.id)).toEqual(['song-1'])
    expect(search).toHaveBeenCalledTimes(1)

    expect((await autoplayTop('artist-1', quiet()))!.map(t => t.id)).toEqual(['song-2', 'song-3'])
    tick(LOOKUP_TTL_MS - 1)
    await autoplayTop('artist-1', quiet())
    expect(top).toHaveBeenCalledTimes(1)
    expect(top).toHaveBeenCalledWith('artist-1', TOP_SONGS)
    tick(2)
    await autoplayTop('artist-1', quiet())
    expect(top).toHaveBeenCalledTimes(2)
  })

  it('an ended wait answers null and asks nothing', async () => {
    perMinute.mockReturnValue(2)
    await searchCatalog('by someone', 'someone')
    search.mockClear()
    const stop = new AbortController()
    const answer = autoplaySearch('nazm', stop.signal)
    await pass(2_000)
    stop.abort()
    expect(await answer).toBeNull()
    await pass(70_000)
    expect(search).not.toHaveBeenCalled()
    expect(await autoplayTop('artist-1', AbortSignal.abort())).toBeNull()
    expect(top).not.toHaveBeenCalled()
  })

  it('a busy source is left alone for ten seconds and asked again', async () => {
    search.mockResolvedValueOnce('busy').mockResolvedValue([song(1)])
    const answer = autoplaySearch('nazm', quiet())
    await pass(9_000)
    expect(search).toHaveBeenCalledTimes(1)
    await pass(2_000)
    expect((await answer)!.map(t => t.id)).toEqual(['song-1'])
  })

  it('is null when the source cannot be asked, and nothing when the words cannot be', async () => {
    search.mockResolvedValue(null)
    expect(await autoplaySearch('nazm', quiet())).toBeNull()
    statusFresh.mockResolvedValue('unavailable')
    expect(await autoplayTop('artist-1', quiet())).toBeNull()
    statusFresh.mockResolvedValue('ready')
    search.mockClear()
    for (const q of ['', '   ', 'x'.repeat(101), 'a\u0007b']) expect(await autoplaySearch(q, quiet())).toEqual([])
    expect(search).not.toHaveBeenCalled()
  })

  it('remembers for a day which singer is which, and who is not there', async () => {
    expect(singerMemory.get('Nazm')).toBeUndefined()
    singerMemory.set('Nazm', 'artist-1')
    singerMemory.set('Nobody', null)
    expect(singerMemory.get('nazm')).toBe('artist-1')
    expect(singerMemory.get('Nobody')).toBeNull()
    tick(LOOKUP_TTL_MS + 1)
    expect(singerMemory.get('Nazm')).toBeUndefined()
  })

  it('a song it plays has its cover served, and carries the singer for next time', async () => {
    const t = song(9, { latinTitle: 'Doshanbe', latinArtist: 'Nazm' })
    expect(await catalogCoverFor('song-9', me.id)).toBeNull()
    expect(cover).not.toHaveBeenCalled()
    expect(autoplaySong(t)).toEqual(catalogSource(t))
    expect(catalogSource(t)).toEqual({
      kind: 'catalog', id: 'song-9', title: 'Chera Rafti 9', artist: 'Ebi', durationSec: 200, hasCover: true,
      data: t.data, artistId: 'artist-1', latinArtist: 'Nazm',
    })
    cover.mockResolvedValue({ type: 'image/png', body: Buffer.from([1]) })
    expect(await catalogCoverFor('song-9', me.id)).not.toBeNull()
  })
})

describe('lookupCatalog', () => {
  it('answers from the search cache, then the lookup cache, and asks the service only for the rest', async () => {
    search.mockResolvedValue([song(1), song(2)])
    await searchCatalog('chera', 'm')
    lookup.mockResolvedValue([song(3)])

    const got = await lookupCatalog(['song-1', 'song-3', 'song-2'], 'm')

    expect([...got.keys()].sort()).toEqual(['song-1', 'song-2', 'song-3'])
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith(['song-3'])
    // The server-side copy keeps what a client never sees.
    expect(got.get('song-1')!.data).toBe('https://cdn.example.test/raw?k=abc')

    lookup.mockClear()
    const again = await lookupCatalog(['song-3'], 'm')
    expect(again.has('song-3')).toBe(true)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('knows a looked-up song for a day, and a searched one for as long as the search', async () => {
    lookup.mockResolvedValue([song(3)])
    await lookupCatalog(['song-3'], 'm')
    tick(23 * 3_600_000)
    expect((await lookupCatalog(['song-3'], 'm')).has('song-3')).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(1)
    tick(2 * 3_600_000)
    lookup.mockResolvedValue([])
    expect((await lookupCatalog(['song-3'], 'm')).has('song-3')).toBe(false)
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('lookups that miss the cache count toward the search limits', async () => {
    for (let i = 0; i < SEARCHES_PER_MEMBER; i++) await searchCatalog(`query ${i}`, 'm')
    expect(search).toHaveBeenCalledTimes(20)

    const got = await lookupCatalog(['never-seen'], 'm')

    expect(got.size).toBe(0)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('a lookup that reaches the service uses one search of the member and of the instance', async () => {
    lookup.mockImplementation(async ids => ids.map(id => song(id.replace('song-', ''))))
    for (let i = 0; i < SEARCHES_PER_MEMBER; i++) await lookupCatalog([`song-${i}`], 'm')
    expect(lookup).toHaveBeenCalledTimes(20)
    expect((await lookupCatalog(['song-99'], 'm')).size).toBe(0)
    expect(lookup).toHaveBeenCalledTimes(20)
    // The search side of the same member is spent too.
    expect(await searchCatalog('a new query', 'm')).toEqual({ ok: false, reason: 'rate-limited' })
  })

  it('a lookup with nothing to fetch costs nothing', async () => {
    search.mockResolvedValue([song(1)])
    await searchCatalog('chera', 'm')
    for (let i = 0; i < 50; i++) await lookupCatalog(['song-1'], 'm')
    expect((await searchCatalog('another', 'm')).ok).toBe(true)
  })

  it('sends only well-formed, distinct ids, at most fifty of them', async () => {
    lookup.mockResolvedValue([])
    const ids = [
      'a', 'a', '', 'x'.repeat(301), 42 as unknown as string, null as unknown as string,
      ...Array.from({ length: 80 }, (_, i) => `id-${i}`),
    ]

    await lookupCatalog(ids, 'm')

    const sent = lookup.mock.calls[0][0]
    expect(sent).toHaveLength(LOOKUP_BATCH)
    expect(sent.slice(0, 3)).toEqual(['a', 'id-0', 'id-1'])
    expect(new Set(sent).size).toBe(LOOKUP_BATCH)
  })

  it('keeps at most 5,000 looked-up songs, oldest out', async () => {
    lookup.mockImplementation(async ids => ids.map(id => song(id.slice(5))))
    const batches = Math.floor(MAX_LOOKUPS / LOOKUP_BATCH) + 1   // 101 lookups of 50 new ids each
    for (let b = 0; b < batches; b++) {
      const ids = Array.from({ length: LOOKUP_BATCH }, (_, i) => `song-${b * LOOKUP_BATCH + i}`)
      // Six members, all inside one minute: 17 searches each, 101 of the instance's 120.
      expect((await lookupCatalog(ids, `m${b % 6}`)).size).toBe(LOOKUP_BATCH)
    }
    expect(musicSearchSizes().lookups).toBe(MAX_LOOKUPS)

    lookup.mockClear()
    await lookupCatalog([`song-${batches * LOOKUP_BATCH - 1}`], 'm0')    // the newest is kept
    expect(lookup).not.toHaveBeenCalled()
    await lookupCatalog(['song-0'], 'm0')                                  // the oldest was let go
    expect(lookup).toHaveBeenCalledWith(['song-0'])
  })

  it('keeps only the songs it asked for', async () => {
    lookup.mockResolvedValue([song(1), song('unasked')])
    const got = await lookupCatalog(['song-1'], 'm')
    expect([...got.keys()]).toEqual(['song-1'])
    expect(musicSearchSizes().lookups).toBe(1)
  })

  it('does not ask while the catalog is not ready, and a failed service just leaves ids absent', async () => {
    statusFresh.mockResolvedValue('unavailable')
    expect((await lookupCatalog(['song-1'], 'm')).size).toBe(0)
    expect(lookup).not.toHaveBeenCalled()

    statusFresh.mockResolvedValue('ready')
    lookup.mockResolvedValue(null)
    expect((await lookupCatalog(['song-1'], 'm')).size).toBe(0)
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})

// ── Covers ──────────────────────────────────────────────────────────────────

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

describe('GET /music/cover/catalog/:id', () => {
  it('cover answers 404 for a malformed id and for an id never handed out', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    cover.mockResolvedValue({ type: 'image/png', body: PNG })

    for (const id of ['song-9', 'has.a.dot', 'a%20b', 'x'.repeat(65), '%2e%2e', 'song-1%2f..']) {
      await app().get(`/music/cover/catalog/${id}`).set(auth(me)).expect(404)
    }
    expect(cover).not.toHaveBeenCalled()
  })

  it('an id that does not even decode is a 404, not a failure with its text in the log', async () => {
    await app().get('/music/cover/catalog/%E0%A4%A').set(auth(me)).expect(404)
    expect(console.error).not.toHaveBeenCalled()
    expect(cover).not.toHaveBeenCalled()
  })

  it('serves the image, cached privately for a day, and keeps it for the next request', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    cover.mockResolvedValue({ type: 'image/png', body: PNG })

    const r = await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(200)
    expect(r.headers['content-type']).toMatch(/^image\/png/)
    expect(r.headers['cache-control']).toBe('private, max-age=86400')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(r.body).equals(PNG)).toBe(true)
    expect(cover).toHaveBeenCalledWith('song-1')

    await app().get('/music/cover/catalog/song-1').set(auth(someoneElse)).expect(200)
    expect(cover).toHaveBeenCalledTimes(1)
  })

  it('a hit without a cover is a 404 and the service is not asked', async () => {
    search.mockResolvedValue([song(1, { hasCover: false })])
    await find('chera')

    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(404)

    expect(cover).not.toHaveBeenCalled()
  })

  it('an id known only from a lookup is handed out too', async () => {
    lookup.mockResolvedValue([song(7)])
    await lookupCatalog(['song-7'], 'm')
    cover.mockResolvedValue({ type: 'image/webp', body: PNG })
    await app().get('/music/cover/catalog/song-7').set(auth(me)).expect(200)
  })

  it('an id stops being handed out when its search has gone', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    tick(SEARCH_TTL_MS + 1_000)
    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(404)
    expect(cover).not.toHaveBeenCalled()
  })

  it('a cover already kept is not served once its id is no longer handed out', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    cover.mockResolvedValue({ type: 'image/png', body: PNG })
    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(200)
    expect(musicSearchSizes().covers).toBe(1)

    tick(SEARCH_TTL_MS + 1_000)

    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(404)
    expect(cover).toHaveBeenCalledTimes(1)
  })

  it('an unanswered cover is a 404 and is not remembered', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')

    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(404)
    cover.mockResolvedValue({ type: 'image/jpeg', body: PNG })
    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(200)
    expect(cover).toHaveBeenCalledTimes(2)
  })

  it('serves only the pictures a browser can show without running anything', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    cover.mockResolvedValue({ type: 'image/svg+xml', body: Buffer.from('<svg onload="x()"/>') })
    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(404)
  })

  it('two requests at once make one request to the service', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    let release!: () => void
    cover.mockImplementation(() => new Promise(r => { release = () => r({ type: 'image/png', body: PNG }) }))

    const a = app().get('/music/cover/catalog/song-1').set(auth(me)).then(r => r)
    const b = app().get('/music/cover/catalog/song-1').set(auth(someoneElse)).then(r => r)
    await vi.waitFor(() => expect(cover).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 50))
    release()

    expect((await a).status).toBe(200)
    expect((await b).status).toBe(200)
    expect(cover).toHaveBeenCalledTimes(1)
  })

  it('keeps the last hundred covers, least recently used out', async () => {
    const all = songs(0, MAX_COVERS + 1)
    for (let i = 0; i < all.length; i += 20) {
      search.mockResolvedValueOnce(all.slice(i, i + 20))
      tick(61_000)
      await searchCatalog(`group ${i}`, 'm')
    }
    cover.mockResolvedValue({ type: 'image/png', body: PNG })

    for (const t of all) expect((await catalogCoverFor(t.id))?.type).toBe('image/png')
    expect(musicSearchSizes().covers).toBe(MAX_COVERS)
    expect(cover).toHaveBeenCalledTimes(MAX_COVERS + 1)

    cover.mockClear()
    await catalogCoverFor(all[MAX_COVERS].id)     // the newest: kept
    expect(cover).not.toHaveBeenCalled()
    await catalogCoverFor(all[0].id)               // the oldest: let go
    expect(cover).toHaveBeenCalledTimes(1)
  })
})

describe('a cover outlives the search that showed the song', () => {
  it('a song queued or saved from a search still has its cover after the search has gone', async () => {
    search.mockResolvedValue([song(1)])
    await find('chera')
    // What queueing and saving both do with the id.
    await lookupCatalog(['song-1'], me.id)
    cover.mockResolvedValue({ type: 'image/png', body: PNG })

    tick(SEARCH_TTL_MS + 60_000)

    await app().get('/music/cover/catalog/song-1').set(auth(me)).expect(200)
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('cover requests have a limit of their own', () => {
  /** `n` songs the API knows for a day, asked for by members of their own so no search limit is in the way. */
  const known = async (n: number) => {
    lookup.mockImplementation(async ids => ids.map(id => song(id.slice(5))))
    const ids = Array.from({ length: n }, (_, i) => `song-${i}`)
    for (let i = 0; i < n; i += LOOKUP_BATCH) await lookupCatalog(ids.slice(i, i + LOOKUP_BATCH), `filler-${i}`)
    cover.mockResolvedValue({ type: 'image/png', body: PNG })
    return ids
  }
  const fetchAll = async (ids: string[], who: string) => {
    for (const id of ids) expect(await catalogCoverFor(id, who), id).not.toBeNull()
  }

  it('a kept cover and one already on its way are free', async () => {
    const ids = await known(202)
    let release!: () => void
    cover.mockImplementationOnce(() => new Promise(r => { release = () => r({ type: 'image/png', body: PNG }) }))
    const waiting = Array.from({ length: 300 }, () => catalogCoverFor(ids[0], 'm'))
    release()
    for (const c of await Promise.all(waiting)) expect(c).not.toBeNull()
    for (let i = 0; i < 300; i++) expect(await catalogCoverFor(ids[0], 'm')).not.toBeNull()

    await fetchAll(ids.slice(1, 200), 'm')       // 200 fetches in all
    expect(cover).toHaveBeenCalledTimes(200)
    expect(await catalogCoverFor(ids[200], 'm')).toBeNull()
  })

  it('the 201st fetch of a member is refused, not remembered, and works a minute later', async () => {
    const ids = await known(201)
    await fetchAll(ids.slice(0, 200), 'm')

    expect(await catalogCoverFor(ids[200], 'm')).toBeNull()
    expect(cover).toHaveBeenCalledTimes(200)
    // What is already kept is still served.
    expect(await catalogCoverFor(ids[199], 'm')).not.toBeNull()

    tick(61_000)
    expect(await catalogCoverFor(ids[200], 'm')).not.toBeNull()
    expect(cover).toHaveBeenCalledTimes(201)
  })

  it('the instance takes 600 a minute from all its members together', async () => {
    const ids = await known(601)
    await fetchAll(ids.slice(0, 200), 'a')
    await fetchAll(ids.slice(200, 400), 'b')
    await fetchAll(ids.slice(400, 600), 'c')

    expect(await catalogCoverFor(ids[600], 'd')).toBeNull()
    expect(cover).toHaveBeenCalledTimes(600)

    tick(61_000)
    expect(await catalogCoverFor(ids[600], 'd')).not.toBeNull()
  })

  it("cover fetches take nothing from the member's searches or the instance's lookups", async () => {
    const ids = await known(200)
    tick(61_000)
    await fetchAll(ids, 'm')

    for (let i = 0; i < SEARCHES_PER_MEMBER; i++) expect((await searchCatalog(`mine ${i}`, 'm')).ok, `mine ${i}`).toBe(true)
    for (let i = 0; i < SEARCHES_PER_INSTANCE - SEARCHES_PER_MEMBER; i++) {
      expect((await searchCatalog(`theirs ${i}`, `o${i % 10}`)).ok, `theirs ${i}`).toBe(true)
    }
  })
})
