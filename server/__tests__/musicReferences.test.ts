/**
 * Saved catalog songs ("references"), the heart, and Liked songs.
 *
 * A reference is a Track with no audio of its own: it names a song in the
 * catalog by id and keeps what a list needs to show it. So what is checked here
 * is that nothing ever treats one as a stored file, that the provider's opaque
 * `data` is never written or sent, that the library's caps still hold, and that
 * the library list never waits on the music service for the covers.
 *
 * The music service client is mocked, as in musicSearch.test.ts: the lookup
 * layer between it and these routes is the real one.
 */
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import { Types } from 'mongoose'
import { Readable } from 'stream'
import { app, auth, connectDb, disconnectDb, register, resetDb, type TestUser } from './helpers'
import { Track } from '../models/Track'
import { Playlist } from '../models/Playlist'
import { trackStore } from '../utils/trackStore'
import { internalMusicRouter } from '../routes/internalMusic'
import {
  catalogSearch, catalogTracks, catalogCover, catalogStatusFresh, catalogStatus, type ProviderTrack,
  musicConfigured, musicIngestLink, musicCollect, catalogStream,
} from '../utils/musicService'
import {
  resetMusicSearch, setMusicSearchClock, searchCatalog, SEARCHES_PER_MEMBER, SEARCHES_PER_INSTANCE,
} from '../utils/musicSearch'

vi.mock('../utils/musicService', async (orig) => ({
  ...(await orig<typeof import('../utils/musicService')>()),
  catalogSearch: vi.fn(),
  catalogTracks: vi.fn(),
  catalogCover: vi.fn(),
  catalogStatusFresh: vi.fn(),
  catalogStatus: vi.fn(),
  catalogStream: vi.fn(),
  // Off unless a test turns it on: these three are how an import reaches the library.
  musicConfigured: vi.fn(),
  musicIngestLink: vi.fn(),
  musicCollect: vi.fn(),
}))

const lookup = vi.mocked(catalogTracks)
const cover = vi.mocked(catalogCover)

/** The things a provider hands over that must never be stored or sent. */
const OPAQUE = 'opaque-token-9f2c'
const AUDIO = Buffer.from('pretend this is opus; the bytes only have to come back')
const PICTURE = Buffer.from('pretend this is a jpeg')
const NOT_AVAILABLE = "That song isn't available."

let me: TestUser
let someoneElse: TestUser
let now = 1_800_000_000_000
/** What the provider can describe. A test adds to it or empties it. */
let known: Map<string, ProviderTrack>
const savedCap = process.env.MUSIC_TRACKS_PER_MEMBER

const song = (id: string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id, title: `Title ${id}`, artist: 'Ebi', artistId: 'artist-1', album: 'Album',
  durationSec: 200, hasCover: true, data: `${OPAQUE}-${id}`, ...over,
})

/** Forget everything the lookup layer holds, as an API that has just started. */
const restart = () => {
  resetMusicSearch()
  setMusicSearchClock(() => now)
}

beforeAll(async () => {
  await connectDb()
  // The unique index is what keeps one reference per song: it must be there
  // before the first parallel save.
  await Track.init()
})
afterAll(async () => { await disconnectDb() })
beforeEach(async () => {
  await resetDb()
  now = 1_800_000_000_000
  restart()
  vi.resetAllMocks()
  known = new Map([['m1', song('m1', { title: 'Chera Rafti' })], ['m2', song('m2')]])
  vi.mocked(catalogStatusFresh).mockResolvedValue('ready')
  vi.mocked(catalogStatus).mockReturnValue('ready')
  lookup.mockImplementation(async ids => ids.flatMap(id => known.get(id) ?? []))
  cover.mockResolvedValue({ type: 'image/jpeg', body: PICTURE })
  vi.mocked(catalogSearch).mockResolvedValue([])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  me = await register()
  someoneElse = await register()
})
afterEach(() => {
  vi.restoreAllMocks()
  resetMusicSearch()
  if (savedCap === undefined) delete process.env.MUSIC_TRACKS_PER_MEMBER
  else process.env.MUSIC_TRACKS_PER_MEMBER = savedCap
})

const save = (body: unknown, who = me) =>
  app().post('/music/tracks/catalog').set(auth(who)).send(body as object)
const list = (who = me, q = '') => app().get(`/music/tracks${q}`).set(auth(who))
const like = (id: string, liked: unknown, who = me) =>
  app().patch(`/music/tracks/${id}`).set(auth(who)).send({ liked })

const stored = () => Track.collection.find({}).toArray()

/** An uploaded track with real bytes behind it. */
const upload = async (owner: TestUser) => {
  const ownerId = new Types.ObjectId(owner.id)
  const file = await trackStore.put(Readable.from([AUDIO]), { ownerId, mimeType: 'audio/webm' })
  const doc = await Track.create({
    ownerId, title: 'Blue Monday', artist: 'New Order', album: 'PCL',
    durationSec: 270, bytes: file.bytes, store: file.ref, source: 'upload', scan: 'skipped',
  })
  return String(doc._id)
}

/** Holds every lookup until `n` of them have arrived, so that saves really do overlap. */
const overlap = (n: number) => {
  let arrived = 0
  let open: () => void = () => {}
  const all = new Promise<void>(r => { open = r })
  lookup.mockImplementation(async ids => {
    if (++arrived === n) open()
    await all
    return ids.map(id => known.get(id) ?? song(id))
  })
}

// ── Saving ──────────────────────────────────────────────────────────────────

describe('POST /music/tracks/catalog', () => {
  it('saves a reference with what the lookup says, not what the client says', async () => {
    const r = await save({ id: 'm1', title: 'x', artist: 'y', durationSec: 1, data: 'evil' }).expect(200)

    expect(r.body.track).toEqual({
      id: expect.any(String), title: 'Chera Rafti', artist: 'Ebi', album: 'Album', durationSec: 200,
      bytes: 0, cover: null, coverPath: '/music/cover/catalog/m1', source: 'catalog', sourceUrl: null, scan: 'skipped',
      likedAt: null, createdAt: expect.any(String),
    })
    expect(lookup).toHaveBeenCalledWith(['m1'])
    const [doc] = await stored()
    expect(doc.store).toEqual({ kind: 'catalog', id: 'm1' })
    expect(doc.artistId).toBe('artist-1')
    expect(String(doc.ownerId)).toBe(me.id)
  })

  it('a reference costs no bytes and counts as a track', async () => {
    await save({ id: 'm1' }).expect(200)

    const r = await list().expect(200)

    expect(r.body.usage).toEqual({ tracks: 1, bytes: 0 })
    expect(r.body.tracks[0]).toMatchObject({ bytes: 0, source: 'catalog', scan: 'skipped' })
  })

  it('saving the same song twice at once keeps one reference', async () => {
    overlap(2)

    const [a, b] = await Promise.all([save({ id: 'm1' }), save({ id: 'm1' })])

    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.track.id).toBe(b.body.track.id)
    expect(await stored()).toHaveLength(1)
  })

  it('an upsert that loses the race on the unique index is run again, not answered with a 500', async () => {
    vi.spyOn(Track, 'findOneAndUpdate').mockImplementationOnce(
      () => Promise.reject(Object.assign(new Error('E11000 duplicate key error'), { code: 11000 })) as never,
    )

    const r = await save({ id: 'm1' }).expect(200)

    expect(r.body.track.title).toBe('Chera Rafti')
    expect(await stored()).toHaveLength(1)
  })

  it('two members each keep their own reference to the same song', async () => {
    const a = await save({ id: 'm1' }).expect(200)
    const b = await save({ id: 'm1' }, someoneElse).expect(200)

    expect(a.body.track.id).not.toBe(b.body.track.id)
    expect((await list().expect(200)).body.tracks).toHaveLength(1)
    expect((await list(someoneElse).expect(200)).body.tracks).toHaveLength(1)
  })

  it('a song saved already needs no lookup, so it can be saved again with the catalog down', async () => {
    const first = await save({ id: 'm1' }).expect(200)
    restart()
    vi.mocked(catalogStatusFresh).mockResolvedValue('unavailable')
    lookup.mockClear()

    const again = await save({ id: 'm1' }).expect(200)

    expect(again.body.track.id).toBe(first.body.track.id)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('an unknown id is refused', async () => {
    const r = await save({ id: 'nope' }).expect(404)

    expect(r.body.message).toBe(NOT_AVAILABLE)
    expect(await stored()).toHaveLength(0)
  })

  it('an id that is not a string is refused, and never reaches a query or the lookup', async () => {
    await save({ id: 'm1' }).expect(200)
    lookup.mockClear()

    // A query operator where the id should be must not match the song above.
    for (const body of [{ id: { $ne: null } }, { id: ['m1'] }, { id: 5 }, { id: '' }, {}]) {
      const r = await save(body).expect(404)
      expect(r.body.message, JSON.stringify(body)).toBe(NOT_AVAILABLE)
    }

    expect(lookup).not.toHaveBeenCalled()
    expect(await stored()).toHaveLength(1)
  })

  it('a song the provider describes thinly is still saved, and tidied', async () => {
    known.set('thin', song('thin', {
      title: ' \n ', artist: `${'a'.repeat(250)}`, album: null, artistId: null, durationSec: null,
    }))

    const r = await save({ id: 'thin' }).expect(200)

    expect(r.body.track).toMatchObject({ title: 'Untitled', album: '', durationSec: 0 })
    expect(r.body.track.artist).toBe('a'.repeat(200))
    expect((await stored())[0]).not.toHaveProperty('artistId')
  })

  it('needs a session', async () => {
    await app().post('/music/tracks/catalog').send({ id: 'm1' }).expect(401)
  })
})

// ── The cap ─────────────────────────────────────────────────────────────────

describe('the track cap', () => {
  const FULL = 'Your library is full — 2 tracks at most.'
  beforeEach(() => { process.env.MUSIC_TRACKS_PER_MEMBER = '2' })

  it("a reference past tracksPerMember is refused with today's limit text", async () => {
    await upload(me)
    await save({ id: 'm1' }).expect(200)

    const r = await save({ id: 'm2' }).expect(409)

    expect(r.body.message).toBe(FULL)
    expect(await stored()).toHaveLength(2)
  })

  it('at the cap, a song already saved can still be saved again and liked', async () => {
    await upload(me)
    await save({ id: 'm1' }).expect(200)

    await save({ id: 'm1' }).expect(200)
    const r = await save({ id: 'm1', like: true }).expect(200)

    expect(r.body.track.likedAt).toEqual(expect.any(String))
  })

  const FILES = () => Track.db.db!.collection('musicAudio.files').countDocuments()

  /** An import whose audio is handed over only when told to. */
  const heldImport = () => {
    let release: () => void = () => {}
    const go = new Promise<void>(r => { release = r })
    vi.mocked(musicConfigured).mockReturnValue(true)
    vi.mocked(musicIngestLink).mockResolvedValue({
      ok: true, id: 'held',
      track: {
        title: 'Imported', artist: '', album: '', durationSec: 10, bytes: AUDIO.length,
        mimeType: 'audio/webm', scan: 'skipped',
      },
    })
    vi.mocked(musicCollect).mockImplementation(async () => {
      await go
      return Readable.toWeb(Readable.from([AUDIO])) as never
    })
    const answer = app().post('/music/tracks/import').set(auth(me))
      .send({ url: 'https://example.com/a.mp3' }).then(r => r)
    return { answer, release: () => release() }
  }

  it('a burst of different songs fills the free slots exactly', async () => {
    overlap(6)

    const all = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map(id => save({ id })))

    expect(await stored()).toHaveLength(2)
    expect(all.map(r => r.status).sort()).toEqual([200, 200, 409, 409, 409, 409])
    for (const r of all.filter(r => r.status === 409)) expect(r.body.message).toBe(FULL)
  })

  it('a double tap on the last free slot is answered 200 twice and keeps one', async () => {
    await upload(me)
    overlap(2)

    const [a, b] = await Promise.all([save({ id: 'm1' }), save({ id: 'm1' })])

    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.track.id).toBe(b.body.track.id)
    expect(await stored()).toHaveLength(2)
  })

  it('a second tap that counts after the first has saved is not told the library is full', async () => {
    await upload(me)
    // The second count of the library waits for one of the taps to be answered.
    let answered: () => void = () => {}
    const oneDone = new Promise<void>(r => { answered = r })
    const real = Track.aggregate.bind(Track)
    let counts = 0
    vi.spyOn(Track, 'aggregate').mockImplementation(((pipeline: never) => (++counts === 2
      ? Promise.race([oneDone, new Promise(r => setTimeout(r, 500))]).then(() => real(pipeline))
      : real(pipeline))) as never)
    const tap = () => save({ id: 'm1' }).then(r => { answered(); return r })

    const [a, b] = await Promise.all([tap(), tap()])

    expect([a.status, b.status]).toEqual([200, 200])
    expect(await stored()).toHaveLength(2)
  })

  it('never answers 200 with a track that is not there afterwards', async () => {
    await upload(me)
    overlap(4)

    const all = await Promise.all(['m1', 'm1', 'm2', 'm2'].map(id => save({ id })))

    const there = (await stored()).map(d => String(d._id))
    expect(there).toHaveLength(2)
    const answered = all.filter(r => r.status === 200)
    // Both taps on the song that got the slot, and neither on the other.
    expect(answered).toHaveLength(2)
    for (const r of answered) expect(there).toContain(r.body.track.id)
  })

  it('a save that lands while an upload is in flight cannot take the library past the cap', async () => {
    await upload(me)
    const importing = heldImport()
    await vi.waitFor(() => expect(musicCollect).toHaveBeenCalled())

    await save({ id: 'm1' }).expect(200)
    importing.release()

    const r = await importing.answer
    expect(r.status).toBe(409)
    expect(r.body.message).toBe(FULL)
    expect(await stored()).toHaveLength(2)
    // The imported audio went with it: only the first upload's file is left.
    await vi.waitFor(async () => expect(await FILES()).toBe(1))
  })

  it('a save that arrives while an upload is being written waits its turn', async () => {
    await upload(me)
    let release: () => void = () => {}
    const go = new Promise<void>(r => { release = r })
    const real = Track.create.bind(Track)
    const create = vi.spyOn(Track, 'create')
      .mockImplementationOnce((async (doc: never) => { await go; return real(doc) }) as never)
    const importing = heldImport()
    importing.release()
    await vi.waitFor(() => expect(create).toHaveBeenCalled())

    const saving = save({ id: 'm1' }).then(r => r)
    // Let in beside the write, the save would be answered inside this wait.
    await Promise.race([saving, new Promise(r => setTimeout(r, 500))])
    release()

    expect((await importing.answer).status).toBe(201)
    expect((await saving).status).toBe(409)
    expect(await stored()).toHaveLength(2)
  })

  it('an import with room is stored as before', async () => {
    const importing = heldImport()
    importing.release()

    const r = await importing.answer

    expect(r.status).toBe(201)
    expect(r.body.track).toMatchObject({ title: 'Imported', source: 'link', bytes: AUDIO.length })
    expect(await stored()).toHaveLength(1)
    expect(await FILES()).toBe(1)
  })
})

// ── The heart ───────────────────────────────────────────────────────────────

describe('liked songs', () => {
  it('liking and unliking sets and clears likedAt', async () => {
    const first = await save({ id: 'm1', like: true }).expect(200)
    const at = first.body.track.likedAt
    expect(new Date(at).toISOString()).toBe(at)

    // Liking again, or saving without the heart, leaves the first moment alone.
    expect((await save({ id: 'm1', like: true }).expect(200)).body.track.likedAt).toBe(at)
    expect((await save({ id: 'm1' }).expect(200)).body.track.likedAt).toBe(at)
    expect((await save({ id: 'm1', like: false }).expect(200)).body.track.likedAt).toBe(at)
    const id = first.body.track.id
    expect((await like(id, true).expect(200)).body.track.likedAt).toBe(at)

    const off = await like(id, false).expect(200)
    expect(off.body.track.likedAt).toBeNull()
    expect((await stored())[0]).not.toHaveProperty('likedAt')

    const on = await like(id, true).expect(200)
    expect(on.body.track.likedAt).toEqual(expect.any(String))
    expect((await list().expect(200)).body.tracks[0].likedAt).toBe(on.body.track.likedAt)
  })

  it('a song already saved without the heart gets it from a like', async () => {
    await save({ id: 'm1' }).expect(200)

    const r = await save({ id: 'm1', like: true }).expect(200)

    expect(r.body.track.likedAt).toEqual(expect.any(String))
    expect(await stored()).toHaveLength(1)
  })

  it('a member marks their own uploaded track', async () => {
    const id = await upload(me)

    const r = await like(id, true).expect(200)

    expect(r.body.track).toMatchObject({ id, source: 'upload', coverPath: null })
    expect(r.body.track.likedAt).toEqual(expect.any(String))
  })

  it("will not mark someone else's track, and says the same as for one that is not there", async () => {
    const theirs = await upload(someoneElse)

    const a = await like(theirs, true).expect(404)
    const b = await like(String(new Types.ObjectId()), true).expect(404)
    await like('not-an-id', true).expect(404)

    expect(a.body.message).toBe(b.body.message)
    expect((await stored())[0]).not.toHaveProperty('likedAt')
  })

  it('liked must be true or false', async () => {
    const id = await upload(me)
    for (const liked of ['true', 1, null, undefined]) await like(id, liked).expect(400)
    expect((await stored())[0]).not.toHaveProperty('likedAt')
  })
})

// ── A reference is never a stored file ──────────────────────────────────────

describe('a reference has no stored file', () => {
  const saveOne = async (): Promise<string> => (await save({ id: 'm1' }).expect(200)).body.track.id

  it('deleting a reference opens no stored file', async () => {
    const id = await saveOne()
    const open = vi.spyOn(trackStore, 'open')
    const remove = vi.spyOn(trackStore, 'remove')

    await app().delete(`/music/tracks/${id}`).set(auth(me)).expect(200)

    expect(await stored()).toHaveLength(0)
    expect(open).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('streaming a reference opens no stored file: it asks the catalog, and says so when there is no stream', async () => {
    const id = await saveOne()
    const open = vi.spyOn(trackStore, 'open')
    vi.mocked(catalogStream).mockResolvedValue(null)

    const r = await app().get(`/music/tracks/${id}/audio`).set(auth(me)).set('range', 'bytes=0-10').expect(404)

    expect(r.body.message).toBe(NOT_AVAILABLE)
    expect(catalogStream).toHaveBeenCalledWith(
      { id: 'm1', data: `${OPAQUE}-m1`, title: 'Chera Rafti', artist: 'Ebi' }, expect.any(AbortSignal),
    )
    expect(open).not.toHaveBeenCalled()
  })

  it('the music service cannot read a reference as a stored file', async () => {
    const id = await saveOne()
    const open = vi.spyOn(trackStore, 'open')
    const internal = express()
    internal.use('/internal', internalMusicRouter({ secret: 'shh' }))

    await request(internal).get(`/internal/music/track/${id}/audio`).set('x-music-secret', 'shh').expect(404)

    expect(open).not.toHaveBeenCalled()
  })
})

// ── What leaves the server ──────────────────────────────────────────────────

describe('the opaque value', () => {
  it('the track card never carries opaque data', async () => {
    const saved = await save({ id: 'm1', like: true }).expect(200)
    const id = saved.body.track.id
    const pl = await app().post('/music/playlists').set(auth(me)).send({ name: 'Mine' }).expect(201)
    await app().post(`/music/playlists/${pl.body.playlist.id}/tracks`).set(auth(me)).send({ trackId: id }).expect(200)

    const answers = [
      saved.body,
      (await list().expect(200)).body,
      (await like(id, false).expect(200)).body,
      (await app().get(`/music/playlists/${pl.body.playlist.id}`).set(auth(me)).expect(200)).body,
      (await app().get('/music/search?q=chera&scope=library').set(auth(me)).expect(200)).body,
    ]

    for (const body of [...answers, await stored()]) {
      const text = JSON.stringify(body)
      expect(text).not.toContain(OPAQUE)
      expect(text).not.toMatch(/"data":/)
    }
    // The card says nothing about where the song is kept, either.
    expect(saved.body.track).not.toHaveProperty('store')
    expect(saved.body.track).not.toHaveProperty('ownerId')
    expect(answers[3].playlist.tracks[0].coverPath).toBe('/music/cover/catalog/m1')
  })
})

// ── Songs stored before there were references ───────────────────────────────

describe('a track written the old way', () => {
  it('still lists, plays and deletes', async () => {
    const ownerId = new Types.ObjectId(me.id)
    const file = await trackStore.put(Readable.from([AUDIO]), { ownerId, mimeType: 'audio/webm' })
    // Straight into the collection: only the fields a track had before.
    const { insertedId } = await Track.collection.insertOne({
      ownerId, title: 'Old Song', artist: 'Someone', album: '', durationSec: 100, bytes: file.bytes,
      store: { kind: 'gridfs', id: file.ref.id }, source: 'upload', scan: 'clean',
      createdAt: new Date(), updatedAt: new Date(),
    })
    const id = String(insertedId)

    const r = await list().expect(200)
    expect(r.body.tracks).toEqual([{
      id, title: 'Old Song', artist: 'Someone', album: '', durationSec: 100, bytes: AUDIO.length,
      cover: null, coverPath: null, source: 'upload', sourceUrl: null, scan: 'clean', likedAt: null,
      createdAt: expect.any(String),
    }])
    expect(lookup).not.toHaveBeenCalled()

    const whole = await app().get(`/music/tracks/${id}/audio`).set(auth(me)).buffer(true).expect(200)
    expect(Buffer.from(whole.body)).toEqual(AUDIO)
    const part = await app().get(`/music/tracks/${id}/audio`).set(auth(me)).set('range', 'bytes=0-6').buffer(true).expect(206)
    expect(Buffer.from(part.body).toString()).toBe('pretend')

    const remove = vi.spyOn(trackStore, 'remove')
    await app().delete(`/music/tracks/${id}`).set(auth(me)).expect(200)
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ kind: 'gridfs' }))
    await vi.waitFor(async () => expect(await Track.db.db!.collection('musicAudio.files').countDocuments()).toBe(0))
  })
})

// ── Covers ──────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const coverPathOf = (id: string) => `/music/cover/catalog/${id}`
const coverOf = (id: string, who = me) => app().get(coverPathOf(id)).set(auth(who))

/**
 * Saved songs as they are after the API has restarted: in the database, and
 * unknown to the lookup layer. The first id is the newest, so it is listed first.
 */
const keep = async (who: TestUser, ...ids: string[]): Promise<string[]> => {
  const base = Date.now()
  for (const id of ids) if (!known.has(id)) known.set(id, song(id))
  const made = await Track.collection.insertMany(ids.map((id, i) => ({
    ownerId: new Types.ObjectId(who.id), title: `Title ${id}`, artist: 'Ebi', album: '', durationSec: 200, bytes: 0,
    store: { kind: 'catalog', id }, source: 'catalog', scan: 'skipped',
    createdAt: new Date(base - i * 1000), updatedAt: new Date(base),
  })))
  return Object.values(made.insertedIds).map(String)
}

const many = (n: number) => Array.from({ length: n }, (_, i) => `k${String(i).padStart(3, '0')}`)

/** A lookup that answers only when told to. */
const held = () => {
  let release: () => void = () => {}
  const go = new Promise<void>(r => { release = r })
  lookup.mockImplementation(async ids => { await go; return ids.flatMap(id => known.get(id) ?? []) })
  return () => release()
}

/** Ask for a cover and say whether it has been answered yet. */
const asking = (id: string, who = me) => {
  const out = { answered: false, done: Promise.resolve(null as unknown as request.Response) }
  out.done = coverOf(id, who).then(r => { out.answered = true; return r })
  return out
}

describe('every screen that shows a saved song gives it art', () => {
  type Card = { coverPath: string | null }
  const screens: Array<[string, (trackId: string) => Promise<Card>]> = [
    ['the library list', async () => (await list().expect(200)).body.tracks[0]],
    ['a playlist', async trackId => {
      const pl = await Playlist.create({ ownerId: new Types.ObjectId(me.id), name: 'Mine', trackIds: [new Types.ObjectId(trackId)] })
      return (await app().get(`/music/playlists/${pl._id}`).set(auth(me)).expect(200)).body.playlist.tracks[0]
    }],
    ['library hits in search', async () =>
      (await app().get('/music/search?q=ebi&scope=library').set(auth(me)).expect(200)).body.library[0]],
    ['a like', async trackId => (await like(trackId, true).expect(200)).body.track],
    ['saving it again', async () => (await save({ id: 'm1' }).expect(200)).body.track],
  ]

  it.each(screens)('%s: the path is there, nothing waits, and the cover is served', async (_name, open) => {
    const [trackId] = await keep(me, 'm1')
    const release = held()

    // The lookup cannot finish until released, so an answer here did not wait for it.
    const card = await open(trackId)
    expect(card.coverPath).toBe(coverPathOf('m1'))

    const picture = asking('m1')
    await sleep(200)
    expect(picture.answered).toBe(false)

    release()
    const r = await picture.done
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('image/jpeg')
    expect(Buffer.from(r.body)).toEqual(PICTURE)
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})

describe('the cover warm-up', () => {
  it('asks about every saved song of the member, fifty at a time, in the order they are listed', async () => {
    const ids = many(120)
    await keep(me, ...ids)

    await list().expect(200)

    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(3))
    expect(lookup.mock.calls.map(c => c[0].length)).toEqual([50, 50, 20])
    expect(lookup.mock.calls.flatMap(c => c[0])).toEqual(ids)
  })

  it('a screen that shows one saved song still asks about all of them', async () => {
    const [first] = await keep(me, 'a', 'b', 'c')
    const pl = await Playlist.create({ ownerId: new Types.ObjectId(me.id), name: 'One', trackIds: [new Types.ObjectId(first)] })

    await app().get(`/music/playlists/${pl._id}`).set(auth(me)).expect(200)

    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))
    expect([...lookup.mock.calls[0][0]].sort()).toEqual(['a', 'b', 'c'])
  })

  it('a cover waits for its own batch, not for the whole job', async () => {
    const ids = many(60)
    await keep(me, ...ids)
    const gates: Array<() => void> = []
    lookup.mockImplementation(async asked => {
      await new Promise<void>(r => gates.push(r))
      return asked.flatMap(id => known.get(id) ?? [])
    })
    await list().expect(200)

    const early = asking(ids[0])
    const late = asking(ids[55])
    await vi.waitFor(() => expect(gates).toHaveLength(1))
    await sleep(100)
    expect([early.answered, late.answered]).toEqual([false, false])

    gates[0]()
    expect((await early.done).status).toBe(200)
    expect(late.answered).toBe(false)

    await vi.waitFor(() => expect(gates).toHaveLength(2))
    gates[1]()
    expect((await late.done).status).toBe(200)
  })

  it('one job is in flight at a time for each member', async () => {
    // Two batches: a second job would find the second one not yet asked about.
    await keep(me, ...many(60))
    await keep(someoneElse, 'm2')
    const release = held()

    await list().expect(200)
    await list().expect(200)
    await list(me, '?q=ebi').expect(200)
    await sleep(100)
    expect(lookup).toHaveBeenCalledTimes(1)

    await list(someoneElse).expect(200)
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    release()
  })

  it("one member's job does not leave another without the same song", async () => {
    await keep(me, 'm1')
    await keep(someoneElse, 'm1')
    const release = held()
    await list().expect(200)
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))

    await list(someoneElse).expect(200)
    const picture = asking('m1', someoneElse)
    await sleep(200)
    expect(picture.answered).toBe(false)

    release()
    expect((await picture.done).status).toBe(200)
  })

  it("does not spend the member's searches, and runs when they have none left", async () => {
    for (let i = 0; i < SEARCHES_PER_MEMBER - 1; i++) await searchCatalog(`q ${i}`, me.id)
    await keep(me, ...many(60))

    await list().expect(200)
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    await sleep(100)

    expect((await searchCatalog('the last one', me.id)).ok).toBe(true)
    expect((await searchCatalog('one too many', me.id)).ok).toBe(false)

    await keep(me, 'later')
    await list().expect(200)
    await vi.waitFor(() => expect(lookup).toHaveBeenLastCalledWith(['later']))
  })

  it("stays inside the instance's limit, and carries on once there is room", async () => {
    for (let i = 0; i < SEARCHES_PER_INSTANCE; i++) await searchCatalog(`q ${i}`, `member-${i % 10}`)
    await keep(me, 'm1')

    await list().expect(200)
    await coverOf('m1').expect(404)
    expect(lookup).not.toHaveBeenCalled()

    now += 61_000
    await list().expect(200)
    await coverOf('m1').expect(200)
  })

  it('a service that stops answering ends the job after one batch', async () => {
    const ids = many(120)
    await keep(me, ...ids)
    lookup.mockResolvedValue(null)

    await list().expect(200)
    await coverOf(ids[0]).expect(404)
    await coverOf(ids[119]).expect(404)

    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('a catalog that is not ready is not asked, and nothing is held against the songs', async () => {
    await keep(me, 'm1')
    vi.mocked(catalogStatusFresh).mockResolvedValue('unavailable')
    await list().expect(200)
    await coverOf('m1').expect(404)
    expect(lookup).not.toHaveBeenCalled()

    // Back up: the very next list asks, with no minute to wait.
    vi.mocked(catalogStatusFresh).mockResolvedValue('ready')
    await list().expect(200)
    await coverOf('m1').expect(200)
  })

  it('a song the provider no longer knows is not asked about on every list', async () => {
    await keep(me, 'm1')
    known.clear()

    await list().expect(200)
    await coverOf('m1').expect(404)
    await list().expect(200)
    await list().expect(200)
    await sleep(100)
    expect(lookup).toHaveBeenCalledTimes(1)

    // A minute on it is worth one more try.
    now += 61_000
    await list().expect(200)
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
  })

  it('asks nothing when every saved song is already known', async () => {
    await save({ id: 'm1' }).expect(200)
    lookup.mockClear()

    await list().expect(200)
    await sleep(100)

    expect(lookup).not.toHaveBeenCalled()
  })

  it('a saved song whose id the cover route would refuse gets no cover path and is not asked about', async () => {
    await keep(me, 'odd.id')

    const r = await list().expect(200)

    expect(r.body.tracks[0].coverPath).toBeNull()
    await sleep(100)
    expect(lookup).not.toHaveBeenCalled()
  })
})
