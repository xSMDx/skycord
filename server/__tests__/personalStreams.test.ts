/// <reference types="node" />
/**
 * Playing a private music db song on your own: one stream per member, a ceiling
 * for the instance, and a response that is cut, never quietly ended, when it
 * cannot be finished. One taken over before anything was sent is answered 409.
 *
 * The music service here is a small HTTP server of the test's own, so the API's
 * client, lookup and routes run as they do in production, and a dropped
 * connection is a real one.
 */
import http from 'http'
import type { AddressInfo } from 'net'
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { createApp } from '../app'
import { config } from '../config/env'
import { signAccessToken } from '../utils/jwt'
import { app, auth, connectDb, disconnectDb, register, resetDb, type TestUser } from './helpers'
import { Track } from '../models/Track'
import { PersonalStreams } from '../utils/personalStreams'
import { capsFromEnv } from '../utils/musicLimits'
import { forgetMusicCapabilities, type ProviderTrack } from '../utils/musicService'
import { resetMusicSearch } from '../utils/musicSearch'

const AUDIO = Buffer.from('pretend this is a song; the bytes only have to come back')
const OPAQUE = 'opaque-token-7c1d'
const BUSY = 'Too many people are playing private music db songs on their own right now. Try again soon.'
const GONE = "That song isn't available."
const SUPERSEDED = 'Another song was started.'

// ── The slots ───────────────────────────────────────────────────────────────

describe('PersonalStreams', () => {
  it('a second stream for the same member ends the first, and only the first', () => {
    const slots = new PersonalStreams(5)
    const first = slots.open('ana')!
    const other = slots.open('ben')!
    const second = slots.open('ana')!

    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(false)
    expect(other.signal.aborted).toBe(false)
  })

  it('a prefetch after the current download finished is allowed, and aborts nothing', () => {
    const slots = new PersonalStreams(1)
    const first = slots.open('ana')!
    first.done()

    expect(slots.open('ana')).not.toBeNull()
    expect(first.signal.aborted).toBe(false)
  })

  it('refuses a new member at the cap, never a member replacing their own', () => {
    const slots = new PersonalStreams(2)
    slots.open('ana')
    const ben = slots.open('ben')!

    expect(slots.open('cam')).toBeNull()
    expect(slots.open('ana')).not.toBeNull()
    expect(slots.open('cam')).toBeNull()
    ben.done()
    expect(slots.open('cam')).not.toBeNull()
  })

  it('a superseded stream that finishes does not free the newer one', () => {
    const slots = new PersonalStreams(1)
    const first = slots.open('ana')!
    const second = slots.open('ana')!
    first.done()

    expect(slots.open('ben')).toBeNull()
    second.done()
    expect(slots.open('ben')).not.toBeNull()
  })

  it('the cap is 20 unless the host says otherwise', () => {
    expect(capsFromEnv({}).personalStreams).toBe(20)
    expect(capsFromEnv({ MUSIC_PERSONAL_STREAMS: '3' }).personalStreams).toBe(3)
    expect(capsFromEnv({ MUSIC_PERSONAL_STREAMS: 'many' }).personalStreams).toBe(20)
  })
})

// ── Over HTTP ───────────────────────────────────────────────────────────────

/** What the service does with a request for a song's audio. */
type Play = (res: http.ServerResponse) => void
const whole = (type = 'audio/mpeg'): Play => res => {
  res.writeHead(200, { 'content-type': type, 'content-length': String(AUDIO.length) })
  res.end(AUDIO)
}
/** A first piece and then nothing: a song still arriving. No length, so only a cut shows as one. */
const held: Play = res => {
  res.writeHead(200, { 'content-type': 'audio/mpeg' })
  res.write('first')
}
/** No answer at all, yet. */
const silent: Play = () => {}
/** The answer has begun, and not one byte of the song. */
const headersOnly: Play = res => {
  res.writeHead(200, { 'content-type': 'audio/mpeg' })
  res.flushHeaders()
}
const refused: Play = res => {
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: false, reason: 'catalog-unavailable' }))
}

let play: Play
/** The streams the API asked the service for, in order. */
let streams: Array<{ body: unknown; res: http.ServerResponse; dropped: boolean }>
let known: Map<string, ProviderTrack>
/** A lookup of this id is not answered until `until`; `asked` says it has arrived. */
let holdLookup: { id: string; asked: () => void; until: Promise<void> } | null

const service = http.createServer((req, res) => {
  void (async () => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
    const json = (v: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
    if (req.url === '/capabilities') return json({ pause: true, catalog: 'ready' })
    if (req.url === '/catalog/tracks') {
      if (holdLookup && (body.ids as string[]).includes(holdLookup.id)) {
        holdLookup.asked()
        await holdLookup.until
      }
      return json({ tracks: (body.ids as string[]).flatMap(id => known.get(id) ?? []) })
    }
    const stream = { body: body as unknown, res, dropped: false }
    res.on('close', () => { stream.dropped = !res.writableFinished })
    streams.push(stream)
    play(res)
  })()
})

const api = http.createServer(createApp())
let apiUrl = ''
/** Responses the API has not finished with, so a test can leave no slot held behind it. */
const serving = new Set<http.ServerResponse>()
api.on('request', (_req, res) => {
  serving.add(res)
  res.once('close', () => serving.delete(res))
})
const clients = new Set<http.ClientRequest>()

interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Buffer; complete: boolean }

/**
 * A request from one member's player. `answered` is the headers arriving (it
 * rejects when the connection dies first); `over` is the end of it, however it
 * ends, with `complete` false for a response that was cut off.
 */
const get = (path: string, who: { token: string }, opts: { headers?: Record<string, string>; agent?: http.Agent } = {}) => {
  const req = http.get(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${who.token}`, ...opts.headers },
    agent: opts.agent ?? false,
  })
  clients.add(req)
  const chunks: Buffer[] = []
  const answered = new Promise<http.IncomingMessage>((resolve, reject) => {
    req.once('response', res => {
      res.on('data', c => chunks.push(c as Buffer))
      res.on('error', () => {})
      resolve(res)
    })
    req.on('error', reject)
  })
  const over = answered.then(res => new Promise<Answer>(resolve => {
    const end = () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks), complete: res.complete })
    if (res.closed) end()
    else res.once('close', end)
  }))
  answered.catch(() => {})
  over.catch(() => {})
  return { req, answered, over }
}

const messageOf = (a: Answer) => (JSON.parse(String(a.body)) as { message: string }).message

/** A member who only ever listens: the routes need a token, not a user document. */
const listener = () => ({ token: signAccessToken(new Types.ObjectId(), 'listener') })
const hit = (who: { token: string }, id = 'm1') => get(`/music/catalog/${id}/audio`, who)

/** Take `n` of the instance's slots with songs still arriving. */
const fill = async (n: number) => {
  play = held
  const all = Array.from({ length: n }, () => hit(listener()))
  await Promise.all(all.map(a => a.answered))
  return all
}

const saveSong = async (who: TestUser): Promise<string> => {
  const r = await app().post('/music/tracks/catalog').set(auth(who)).send({ id: 'm1' }).expect(200)
  return r.body.track.id as string
}

const song = (id: string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id, title: `Title ${id}`, artist: 'Ebi', artistId: null, album: 'Album',
  durationSec: 200, hasCover: false, data: OPAQUE, ...over,
})

describe('a private music db song in the personal player', () => {
  const saved = { url: config.music.url, secret: config.music.secret }
  /** Everything any part of the API said while a test ran. */
  let said: string[]

  beforeAll(async () => {
    await connectDb()
    await new Promise<void>(r => service.listen(0, '127.0.0.1', r))
    await new Promise<void>(r => api.listen(0, '127.0.0.1', r))
    apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    Object.assign(config.music, saved)
    forgetMusicCapabilities()
    for (const s of [api, service]) {
      s.closeAllConnections()
      await new Promise(r => s.close(r))
    }
    await disconnectDb()
  })
  beforeEach(async () => {
    await resetDb()
    forgetMusicCapabilities()
    resetMusicSearch()
    Object.assign(config.music, { url: `http://127.0.0.1:${(service.address() as AddressInfo).port}`, secret: 'shh' })
    play = whole()
    streams = []
    holdLookup = null
    known = new Map([['m1', song('m1', { title: 'Chera Rafti' })], ['m2', song('m2')]])
    said = []
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { said.push(a.map(String).join(' ')) })
    }
  })
  afterEach(async () => {
    for (const c of clients) c.destroy()
    clients.clear()
    for (const s of streams) s.res.destroy()
    await vi.waitFor(() => expect(serving.size).toBe(0))
    vi.restoreAllMocks()
  })

  it('streaming an unsaved hit looks it up and refuses an unknown id', async () => {
    const who = listener()

    const a = await hit(who).over

    expect(a.status).toBe(200)
    expect(a.body).toEqual(AUDIO)
    expect(a.headers['content-type']).toBe('audio/mpeg')
    expect(a.headers['content-length']).toBe(String(AUDIO.length))
    expect(a.headers['x-content-type-options']).toBe('nosniff')
    expect(a.headers).not.toHaveProperty('accept-ranges')
    expect(a.headers).not.toHaveProperty('cache-control')
    expect(JSON.stringify(a.headers)).not.toContain(OPAQUE)
    expect(streams.map(s => s.body)).toEqual([{ id: 'm1', data: OPAQUE, title: 'Chera Rafti', artist: 'Ebi' }])

    const b = await hit(who, 'nope').over

    expect(b.status).toBe(404)
    expect(messageOf(b)).toBe(GONE)
    expect(streams).toHaveLength(1)
    expect(said.join('\n')).not.toContain(OPAQUE)
  })

  it('needs a session', async () => {
    expect((await hit({ token: 'not-a-token' }).over).status).toBe(401)
    expect(streams).toHaveLength(0)
  })

  it('a saved song is looked up again for fresh data, and arrives whole whatever Range says', async () => {
    const me = await register()
    const id = await saveSong(me)
    resetMusicSearch()
    known.set('m1', song('m1', { title: 'Chera Rafti', data: 'fresh-data-51' }))

    const a = await get(`/music/tracks/${id}/audio`, me, { headers: { range: 'bytes=0-3' } }).over

    expect(a.status).toBe(200)
    expect(a.body).toEqual(AUDIO)
    expect(streams.map(s => s.body)).toEqual([{ id: 'm1', data: 'fresh-data-51', title: 'Chera Rafti', artist: 'Ebi' }])
    expect(JSON.stringify(a.headers)).not.toContain('fresh-data-51')
    expect(JSON.stringify(await Track.collection.find({}).toArray())).not.toContain('fresh-data-51')
  })

  it('a saved song the lookup finds nothing for is still tried, without data, by the name it was saved under', async () => {
    const me = await register()
    const id = await saveSong(me)
    resetMusicSearch()
    known.clear()

    const a = await get(`/music/tracks/${id}/audio`, me).over

    expect(a.status).toBe(200)
    expect(streams.map(s => s.body)).toEqual([{ id: 'm1', data: null, title: 'Chera Rafti', artist: 'Ebi' }])
  })

  it("will not play someone else's saved song", async () => {
    const me = await register()
    const id = await saveSong(me)

    const a = await get(`/music/tracks/${id}/audio`, listener()).over

    expect(a.status).toBe(404)
    expect(messageOf(a)).toBe('No such track.')
    expect(streams).toHaveLength(0)
  })

  it('a type that is not audio is not passed on', async () => {
    play = whole('text/html')

    const a = await hit(listener()).over

    expect(a.headers['content-type']).toBe('application/octet-stream')
    expect(a.headers['x-content-type-options']).toBe('nosniff')
    expect(a.body).toEqual(AUDIO)
  })

  it('a song there is no stream for is a 404 that holds no slot', async () => {
    await fill(19)

    play = refused
    const a = await hit(listener()).over
    expect(a.status).toBe(404)
    expect(messageOf(a)).toBe(GONE)
    expect((await hit(listener(), 'nope').over).status).toBe(404)

    play = whole()
    expect((await hit(listener()).over).status).toBe(200)
  })

  it('a second stream for the same member ends the first and keeps the slot', async () => {
    await fill(19)
    const who = listener()
    const first = hit(who)
    await first.answered

    // At the cap, and not refused: it is this member's own slot.
    const second = hit(who)
    expect((await second.answered).statusCode).toBe(200)

    // Cut, not ended: a player keeps only a song that arrived whole.
    expect((await first.over).complete).toBe(false)
    await vi.waitFor(() => expect(streams[19]!.dropped).toBe(true))
    expect(streams[20]!.dropped).toBe(false)
    // The first one closing did not free the slot the second holds.
    expect((await hit(listener()).over).status).toBe(503)
  })

  it('a stream taken over while the service has not answered is answered 409, not cut', async () => {
    const who = listener()
    play = silent
    const first = hit(who)
    await vi.waitFor(() => expect(streams).toHaveLength(1))

    play = whole()
    const second = await hit(who).over
    const a = await first.over

    // An answer, so no browser asks again by itself; an error, so nothing is kept as a song.
    expect(a.status).toBe(409)
    expect(a.complete).toBe(true)
    expect(a.headers['content-type']).toMatch(/^text\/plain/)
    expect(String(a.body)).toBe(SUPERSEDED)
    expect(second.body).toEqual(AUDIO)
    await vi.waitFor(() => expect(streams[0]!.dropped).toBe(true))
    // And nothing tries to answer it a second time.
    await new Promise(r => setTimeout(r, 50))
    expect(said).toEqual([])
  })

  it('a stream taken over during its lookup is answered 409 at once, and its song is never asked for', async () => {
    const who = listener()
    let asked!: () => void
    let release!: () => void
    const reached = new Promise<void>(r => { asked = r })
    holdLookup = { id: 'm1', asked, until: new Promise<void>(r => { release = r }) }
    const first = hit(who)
    await reached

    const second = await hit(who, 'm2').over
    const a = await first.over

    expect(a.status).toBe(409)
    expect(String(a.body)).toBe(SUPERSEDED)
    expect(second.body).toEqual(AUDIO)
    release()
    await new Promise(r => setTimeout(r, 100))
    expect(streams.map(s => (s.body as { id: string }).id)).toEqual(['m2'])
    expect(said).toEqual([])
  })

  it('once there is a stream the headers go at once, so taking it over before the first byte cuts it', async () => {
    const who = listener()
    play = headersOnly
    const first = hit(who)
    let status: number | undefined
    void first.answered.then(res => { status = res.statusCode }, () => {})
    await vi.waitFor(() => expect(status).toBe(200))

    play = whole()
    const second = await hit(who).over

    expect((await first.over).complete).toBe(false)
    expect(second.body).toEqual(AUDIO)
    await vi.waitFor(() => expect(streams[0]!.dropped).toBe(true))
  })

  it('a prefetch after the current download finished is allowed, on the same connection', async () => {
    const who = listener()
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })

    const a = await get('/music/catalog/m1/audio', who, { agent }).over
    const b = await get('/music/catalog/m2/audio', who, { agent }).over

    expect([a.complete, b.complete]).toEqual([true, true])
    expect(b.body).toEqual(AUDIO)
    agent.destroy()
  })

  it('the 21st member gets 503', async () => {
    const playing = await fill(20)
    const late = listener()

    const no = await hit(late).over

    expect(no.status).toBe(503)
    expect(messageOf(no)).toBe(BUSY)
    // Refused before the service is asked for anything.
    expect(streams).toHaveLength(20)

    // One of the twenty leaving makes room.
    playing[0]!.req.destroy()
    await vi.waitFor(async () => expect((await hit(late).answered).statusCode).toBe(200))
  })

  it('a listener who leaves before the service answers cancels the request and frees the slot', async () => {
    await fill(19)
    play = silent
    const leaver = hit(listener())
    await vi.waitFor(() => expect(streams).toHaveLength(20))

    leaver.req.destroy()

    await vi.waitFor(() => expect(streams[19]!.dropped).toBe(true))
    play = whole()
    expect((await hit(listener()).over).status).toBe(200)
  })

  it("a listener gone before their stream could start takes no slot and ends nobody else's", async () => {
    const me = await register()
    const id = await saveSong(me)
    await fill(19)
    const mine = hit(me)
    const playing = await mine.answered

    // The saved song's database read is held until its request has been given up.
    let reading!: () => void
    let release!: () => void
    const started = new Promise<void>(r => { reading = r })
    const gate = new Promise<void>(r => { release = r })
    let read: Promise<unknown> = Promise.resolve()
    const findOne = Track.findOne.bind(Track)
    vi.spyOn(Track, 'findOne').mockImplementationOnce(((q: object) => {
      read = gate.then(() => findOne(q))
      reading()
      return read
    }) as never)
    const abandoned = new Promise<void>(r => api.once('request', (_req, res) => res.once('close', () => r())))
    const dead = get(`/music/tracks/${id}/audio`, me)
    await started
    dead.req.destroy()
    await abandoned
    release()
    await read
    await new Promise(r => setTimeout(r, 50))

    expect(playing.closed).toBe(false)
    expect(streams).toHaveLength(20)
    // And nothing is left held behind it.
    mine.req.destroy()
    await vi.waitFor(async () => expect((await hit(listener()).answered).statusCode).toBe(200))
  })

  it('a song that breaks off part-way cuts the response, says nothing and takes nothing down', async () => {
    const who = listener()
    play = held
    const a = hit(who)
    await a.answered

    streams[0]!.res.destroy()

    expect((await a.over).complete).toBe(false)
    expect(said).toEqual([])
    play = whole()
    expect((await hit(who).over).body).toEqual(AUDIO)
  })
})
