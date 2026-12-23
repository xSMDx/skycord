/// <reference types="node" />
/**
 * The optional catalog provider seam.
 *
 * The service loads a provider module only when MUSIC_PROVIDER_MODULE names
 * one; without it everything else works as before and the catalog routes
 * answer "unavailable". These tests use a plain in-memory fake, so they say
 * nothing about any real provider: they pin the seam, the answers it gives,
 * and what it refuses to let out.
 *
 * The one rule worth a whole test of its own: an error thrown by a provider
 * carries a message the service knows nothing about (it may hold an address
 * or a token), so it must reach neither a response nor a log line.
 */
import { describe, it, expect, afterEach } from 'vitest'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import type { Readable } from 'stream'
import { mkdtemp, writeFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { fileURLToPath } from 'url'
import { createMusicServer, type CatalogWait } from '../src/server.js'
import type { MusicPublisher } from '../src/publisher.js'
import { loadProvider, type MusicProvider } from '../src/provider.js'
import { createFakeProvider, FAKE_AUDIO, FAKE_TRACKS, type FakeOptions } from './fixtures/fakeProvider.js'

const SECRET = 'a-shared-secret-of-some-length'
const LEAK = 'secret-xyz'
const FAKE_MODULE = fileURLToPath(new URL('./fixtures/fakeProvider.ts', import.meta.url))

type Play = { room: string; id: string; body: Readable; startSec: number; reopen?: () => Promise<Readable | null> }
type End = { room: string; id: string; failed: boolean | undefined }

const waitFor = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 20)) }

const open: Server[] = []
afterEach(async () => {
  for (const s of open.splice(0)) { s.closeAllConnections?.(); await new Promise<void>(r => s.close(() => r())) }
})

const setup = async (
  provider: MusicProvider | null,
  how: 'ended' | 'replaced' | 'failed' = 'ended',
  onPlay?: (p: Play) => Promise<void>,
  catalogWaitMs?: Partial<CatalogWait>,
) => {
  const logs: string[] = []
  const ends: End[] = []
  const played: Play[] = []
  const opened: string[] = []
  const pub = {
    open: async (room: string, id: string) => { opened.push(`${room}/${id}`) },
    // There is a song to hold on every channel that has played one.
    pause: () => true,
    resume: () => true,
    play: async (room: string, id: string, body: Readable, startSec = 0, reopen?: () => Promise<Readable | null>) => {
      const p = { room, id, body, startSec, reopen }
      played.push(p)
      await onPlay?.(p)
      return how
    },
  } as unknown as MusicPublisher
  const svc = createMusicServer(pub, {
    port: 0, host: '127.0.0.1', secret: SECRET, maxBytes: 1024,
    provider,
    catalogWaitMs,
    onEnded: (room, id, failed) => { ends.push({ room, id, failed }) },
    log: m => logs.push(m),
  })
  await new Promise<void>(r => svc.listening ? r() : svc.once('listening', () => r()))
  open.push(svc)
  const at = `http://127.0.0.1:${(svc.address() as AddressInfo).port}`
  const headers = { 'content-type': 'application/json', 'x-music-secret': SECRET }
  const send = (path: string, body: unknown, h: Record<string, string> = headers) =>
    fetch(at + path, { method: 'POST', headers: h, body: JSON.stringify(body) })
  const get = (path: string, h: Record<string, string> = { 'x-music-secret': SECRET }) => fetch(at + path, { headers: h })
  return { send, get, logs, ends, played, opened }
}

const withFake = (o: FakeOptions = {}) => ({ fake: createFakeProvider(o) })

describe('without a provider', () => {
  it('capabilities say absent and catalog routes answer catalog-unavailable', async () => {
    const { send, get, ends, opened } = await setup(null)

    const caps = await get('/capabilities')
    expect(caps.status).toBe(200)
    expect(await caps.json()).toEqual({ ok: true, pause: true, catalog: 'absent' })

    const answers = [
      await send('/catalog/search', { q: 'light', limit: 5 }),
      await send('/catalog/tracks', { ids: ['fake-1'] }),
      await send('/catalog/stream', { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' }),
      await get('/catalog/cover/fake-1'),
      await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' } }),
    ]
    for (const r of answers) {
      expect(r.status).toBe(404)
      expect(await r.json()).toEqual({ ok: false, reason: 'catalog-unavailable' })
    }
    // Refused before anything was opened or reported: there is no song to end.
    expect(opened).toEqual([])
    expect(ends).toEqual([])
  })
})

describe('with the fake provider', () => {
  it('search and tracks return its tracks', async () => {
    const { fake } = withFake()
    const { send, get } = await setup(fake)

    const found = await send('/catalog/search', { q: 'the examples', limit: 5 })
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ ok: true, tracks: FAKE_TRACKS.slice(0, 2) })

    const some = await send('/catalog/tracks', { ids: ['fake-3', 'fake-1', 'nope'] })
    expect(some.status).toBe(200)
    expect(await some.json()).toEqual({ ok: true, tracks: [FAKE_TRACKS[2], FAKE_TRACKS[0]] })

    expect(await (await get('/capabilities')).json()).toEqual({ ok: true, pause: true, catalog: 'ready' })
  })

  it('capabilities report the provider status as it is', async () => {
    const { fake } = withFake({ status: 'unavailable' })
    const { get } = await setup(fake)
    expect(await (await get('/capabilities')).json()).toEqual({ ok: true, pause: true, catalog: 'unavailable' })
  })

  it('capabilities say how many questions a minute the module takes', async () => {
    const said = async (questionsPerMinute: unknown) =>
      (await (await (await setup(createFakeProvider({ questionsPerMinute }))).get('/capabilities')).json() as { catalogPerMinute?: unknown }).catalogPerMinute
    expect(await said(20)).toBe(20)
    expect(await said(10_000)).toBe(10_000)
    // Not a number of questions: nothing is said, and the API keeps its own limit.
    for (const wrong of [undefined, 0, -5, 1.5, '20', 10_001, NaN, null]) expect(await said(wrong), String(wrong)).toBeUndefined()
  })

  it('a busy module is 429 on search and on tracks, and nothing else is', async () => {
    const busy = Object.assign(new Error('too many, see https://nowhere.example/limit'), { code: 'busy' })
    const { send, get, logs } = await setup(createFakeProvider({ fail: busy }))
    for (const r of [await send('/catalog/search', { q: 'light', limit: 5 }), await send('/catalog/tracks', { ids: ['fake-1'] })]) {
      expect(r.status).toBe(429)
      expect(await r.json()).toEqual({ ok: false, reason: 'catalog-busy' })
    }
    expect((await get('/catalog/cover/fake-1')).status).toBe(502)
    expect(logs).toContain('catalog search busy')
    expect(logs).toContain('catalog tracks busy')
    expect(logs.join('\n')).not.toContain('nowhere.example')
    expect(logs.join('\n')).not.toContain('light')

    // Any other throw, whatever it is, is still a source that is not serving.
    for (const thrown of [new Error('busy'), Object.assign(new Error('x'), { code: 'EBUSY' }), 'busy', null]) {
      const p = createFakeProvider()
      p.search = async () => { throw thrown }
      expect((await (await setup(p)).send('/catalog/search', { q: 'light', limit: 5 })).status).toBe(502)
    }
  })

  it('keeps only the fields of a track, and no more than was asked for', async () => {
    const extra = { ...FAKE_TRACKS[0], streamAddress: 'https://nowhere.example/x', token: 'abc' }
    const fake = createFakeProvider({ tracks: [extra, FAKE_TRACKS[1], FAKE_TRACKS[2]] })
    const { send } = await setup(fake)
    const body = await (await send('/catalog/search', { q: 'a', limit: 2 })).json() as { tracks: unknown[] }
    expect(body.tracks).toEqual(FAKE_TRACKS.slice(0, 2))
  })

  it('a song can carry its name in Latin letters, cut like any other text', async () => {
    const named = { ...FAKE_TRACKS[0], latinTitle: 'Nur-e Avval', latinArtist: 'x'.repeat(400) }
    const odd = { ...FAKE_TRACKS[1], latinTitle: 7, latinArtist: null }
    const { send } = await setup(createFakeProvider({ tracks: [named, odd] as never }))
    const { tracks } = await (await send('/catalog/search', { q: 'the examples', limit: 5 })).json() as { tracks: Record<string, unknown>[] }
    expect(tracks[0]).toMatchObject({ latinTitle: 'Nur-e Avval', latinArtist: 'x'.repeat(300) })
    // Nothing said, or nothing usable: the field is not there at all.
    expect(tracks[1]).toEqual(FAKE_TRACKS[1])
  })

  it('a singer\'s popular songs come from a module that can list them', async () => {
    const { send } = await setup(createFakeProvider({ top: true }))
    const r = await send('/catalog/top', { artistId: 'fake-artist-1', limit: 40 })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, supported: true, tracks: FAKE_TRACKS.slice(0, 2) })
    expect((await (await send('/catalog/top', { artistId: 'fake-artist-1', limit: 1 })).json() as { tracks: unknown[] }).tracks).toHaveLength(1)
  })

  it('a module that cannot is not a failure: no songs, and it says so', async () => {
    const { send, logs } = await setup(createFakeProvider())
    const r = await send('/catalog/top', { artistId: 'fake-artist-1', limit: 40 })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, supported: false, tracks: [] })
    expect(logs.filter(l => l.includes('catalog'))).toEqual([])
  })

  it('popular songs: a bad request is a 400, a busy module a 429, a broken one a 502, and all behind the secret', async () => {
    const { send } = await setup(createFakeProvider({ top: true }))
    for (const body of [{}, { artistId: '' }, { artistId: 7 }, { artistId: 'x'.repeat(301) }, { artistId: 'a', limit: 0 }, { artistId: 'a', limit: 'x' }]) {
      expect((await send('/catalog/top', body)).status, JSON.stringify(body)).toBe(400)
    }
    expect((await send('/catalog/top', { artistId: 'a' }, { 'content-type': 'application/json' })).status).toBe(401)
    const broken = await setup(createFakeProvider({ top: true, fail: new Error('x') }))
    expect((await broken.send('/catalog/top', { artistId: 'a' })).status).toBe(502)
    const busy = await setup(createFakeProvider({ top: true, fail: Object.assign(new Error('x'), { code: 'busy' }) }))
    expect((await busy.send('/catalog/top', { artistId: 'a' })).status).toBe(429)
  })

  it('refuses a bad search or lookup before the provider is asked', async () => {
    const { fake } = withFake()
    const { send } = await setup(fake)
    const ids51 = Array.from({ length: 51 }, (_, i) => `fake-${i}`)
    expect((await send('/catalog/search', { limit: 5 })).status).toBe(400)
    expect((await send('/catalog/search', { q: '   ', limit: 5 })).status).toBe(400)
    expect((await send('/catalog/search', { q: 'x'.repeat(201), limit: 5 })).status).toBe(400)
    expect((await send('/catalog/tracks', { ids: ids51 })).status).toBe(400)
    expect((await send('/catalog/tracks', { ids: ['ok', 7] })).status).toBe(400)
    expect((await send('/catalog/tracks', { ids: 'fake-1' })).status).toBe(400)
  })

  it('keeps every catalog route behind the secret', async () => {
    const { fake } = withFake()
    const { send, get } = await setup(fake)
    const none = { 'content-type': 'application/json' }
    expect((await send('/catalog/search', { q: 'a', limit: 1 }, none)).status).toBe(401)
    expect((await send('/catalog/tracks', { ids: ['fake-1'] }, none)).status).toBe(401)
    expect((await send('/catalog/stream', { id: 'fake-1' }, none)).status).toBe(401)
    expect((await get('/catalog/cover/fake-1', {})).status).toBe(401)
    expect((await send('/play-track', { room: 'r', channelId: 'c', catalog: { id: 'fake-1' } }, none)).status).toBe(401)
    expect(fake.opened).toEqual([])
  })

  it("stream answers the provider's bytes, type and length", async () => {
    const { fake } = withFake()
    const { send } = await setup(fake)
    const r = await send('/catalog/stream', { id: 'fake-1', data: 'opaque-1', title: 'First Light', artist: 'The Examples' })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('audio/mpeg')
    expect(r.headers.get('content-length')).toBe(String(FAKE_AUDIO.length))
    expect(Buffer.from(await r.arrayBuffer()).equals(FAKE_AUDIO)).toBe(true)
    // The stored data and the name come through to the provider, so it can find the song again.
    expect(fake.opened).toEqual([{ id: 'fake-1', data: 'opaque-1', hint: { title: 'First Light', artist: 'The Examples' } }])
  })

  it('stream sends no content-length when the provider does not know one', async () => {
    const { fake } = withFake({ length: null })
    const { send } = await setup(fake)
    const r = await send('/catalog/stream', { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-length')).toBeNull()
    expect(Buffer.from(await r.arrayBuffer()).equals(FAKE_AUDIO)).toBe(true)
  })

  it('stream answers 404 for a song the provider cannot open', async () => {
    const { fake } = withFake({ unplayable: ['fake-1'] })
    const { send } = await setup(fake)
    const r = await send('/catalog/stream', { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' })
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ ok: false, reason: 'catalog-unavailable' })
  })

  it('cover answers the image', async () => {
    const { fake } = withFake()
    const { get } = await setup(fake)
    const r = await get('/catalog/cover/fake-1')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/png')
    expect((await r.arrayBuffer()).byteLength).toBe(4)
    // No cover for this one: not found, not an error.
    expect((await get('/catalog/cover/fake-2')).status).toBe(404)
  })

  it('a cover over 512 KB is cut off and answered 502', async () => {
    const { fake } = withFake({ coverBytes: 512 * 1024 + 1 })
    const { get } = await setup(fake)
    const r = await get('/catalog/cover/fake-1')
    expect(r.status).toBe(502)
    expect(await r.json()).toEqual({ ok: false, reason: 'catalog-unavailable' })
    // Cut off: the body was let go rather than read to its end.
    await waitFor(() => fake.bodies[0]?.destroyed === true)
    expect(fake.bodies[0].destroyed).toBe(true)
  })

  it('a cover of exactly 512 KB still goes through, and a cover that is not an image does not', async () => {
    const edge = withFake({ coverBytes: 512 * 1024 })
    const a = await setup(edge.fake)
    const ok = await a.get('/catalog/cover/fake-1')
    expect(ok.status).toBe(200)
    expect((await ok.arrayBuffer()).byteLength).toBe(512 * 1024)

    const page = withFake({ coverType: 'text/html' })
    const b = await setup(page.fake)
    expect((await b.get('/catalog/cover/fake-1')).status).toBe(502)
  })
})

describe('play-track with a catalog song', () => {
  const song = { id: 'fake-1', data: 'opaque-1', title: 'First Light', artist: 'The Examples' }

  it("plays the provider's stream", async () => {
    const { fake } = withFake()
    const { send, played, ends, opened } = await setup(fake)
    const r = await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song, startSec: 12 })
    expect(r.status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(opened).toEqual(['voice:1/c'])
    expect(played).toHaveLength(1)
    // The very body the provider handed out, at the offset that was asked for.
    expect(played[0].body).toBe(fake.bodies[0])
    expect(played[0].startSec).toBe(12)
    expect(fake.opened).toEqual([{ id: 'fake-1', data: 'opaque-1', hint: { title: 'First Light', artist: 'The Examples' } }])
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: false }])
  })

  it('a source that closes early is opened again through the provider', async () => {
    const { fake } = withFake()
    let again: Readable | null | undefined
    const { send, ends } = await setup(fake, 'ended', async p => { again = await p.reopen?.() })
    await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })
    await waitFor(() => ends.length > 0)
    expect(fake.opened).toHaveLength(2)
    expect(fake.opened[1]).toEqual(fake.opened[0])
    expect(again).toBe(fake.bodies[1])
  })

  it('a reopen that cannot open the song gives nothing, rather than throwing', async () => {
    const fake = createFakeProvider()
    const once = fake.openStream.bind(fake)
    let calls = 0
    fake.openStream = async (...a) => { if (++calls > 1) throw new Error(LEAK); return once(...a) }
    let again: Readable | null | undefined = undefined
    const { send, ends, logs } = await setup(fake, 'ended', async p => { again = await p.reopen?.() })
    await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })
    await waitFor(() => ends.length > 0)
    expect(again).toBeNull()
    expect(logs.join('\n')).not.toContain(LEAK)
  })

  it("reports a play that failed as a failed end, like any other song", async () => {
    const { fake } = withFake()
    const { send, ends } = await setup(fake, 'failed')
    await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })
    await waitFor(() => ends.length > 0)
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: true }])
  })

  it('reports nothing for a replaced play', async () => {
    const { fake } = withFake()
    const { send, played, ends } = await setup(fake, 'replaced')
    await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })
    await waitFor(() => played.length > 0)
    await new Promise(r => setTimeout(r, 100))
    expect(ends).toEqual([])
  })

  it('a song the provider cannot open ends as failed', async () => {
    const { fake } = withFake({ unplayable: ['fake-1'] })
    const { send, played, ends } = await setup(fake)
    expect((await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })).status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(played).toEqual([])
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: true }])
  })

  it('refuses a request that is neither a library track nor a catalog song, or both', async () => {
    const { fake } = withFake()
    const { send, opened } = await setup(fake)
    const room = { room: 'voice:1', channelId: 'c' }
    const bad: unknown[] = [
      { ...room },
      { ...room, catalog: {} },
      { ...room, catalog: { ...song, id: '' } },
      { ...room, catalog: { ...song, data: 'x'.repeat(2049) } },
      { ...room, catalog: { ...song, title: 7 } },
      { ...room, catalog: song, trackId: 'a'.repeat(24) },
      { ...room, catalog: song, startSec: 1.5 },
    ]
    for (const body of bad) {
      const r = await send('/play-track', body)
      expect(r.status, JSON.stringify(body)).toBe(400)
    }
    expect(opened).toEqual([])
  })

  it('accepts data and names left out, as a song saved without them', async () => {
    const { fake } = withFake()
    const { send, ends } = await setup(fake)
    expect((await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: { id: 'fake-1' } })).status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(fake.opened[0]).toEqual({ id: 'fake-1', data: null, hint: { title: '', artist: '' } })
  })
})

describe('a provider that throws', () => {
  it('is answered without its message', async () => {
    const fake = createFakeProvider({ fail: new Error(LEAK) })
    const { send, get, logs, ends, played } = await setup(fake)
    const song = { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' }

    const bodies: string[] = []
    const answer = async (r: Response, status: number) => {
      expect(r.status).toBe(status)
      bodies.push(await r.text())
    }
    // Status first: the API reads anything but a 200 here as "cannot pause",
    // so a provider that is down must not make the service look that way.
    const caps = await get('/capabilities')
    expect(caps.status).toBe(200)
    expect(await caps.clone().json()).toEqual({ ok: true, pause: true, catalog: 'unavailable' })
    bodies.push(await caps.text())

    await answer(await send('/catalog/search', { q: 'light', limit: 5 }), 502)
    await answer(await send('/catalog/tracks', { ids: ['fake-1'] }), 502)
    await answer(await send('/catalog/stream', song), 502)
    await answer(await get('/catalog/cover/fake-1'), 502)

    expect((await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })).status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: true }])
    expect(played).toEqual([])

    for (const b of bodies.slice(1)) expect(JSON.parse(b)).toEqual({ ok: false, reason: 'catalog-unavailable' })
    for (const b of bodies) expect(b).not.toContain(LEAK)
    // And what was logged says only what failed, and for which song.
    const text = logs.join('\n')
    expect(text).not.toContain(LEAK)
    for (const line of ['catalog status failed', 'catalog search failed', 'catalog tracks failed', 'catalog stream failed for fake-1', 'catalog cover failed for fake-1', 'catalog open failed for fake-1']) {
      expect(text, line).toContain(line)
    }
  })

  it('does not log why a stream broke halfway', async () => {
    const fake = createFakeProvider({ streamError: new Error(LEAK) })
    const { send, logs } = await setup(fake)
    const r = await send('/catalog/stream', { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' })
    await r.arrayBuffer().catch(() => null)
    await waitFor(() => logs.some(l => l.includes('catalog stream failed')))
    expect(logs.join('\n')).not.toContain(LEAK)
    expect(logs.some(l => l.includes('catalog stream failed for fake-1'))).toBe(true)
  })

  it('does not trust what it returns', async () => {
    const fake = createFakeProvider()
    fake.search = async () => ({ not: 'a list' }) as never
    fake.resolve = async () => [{ id: 7 }, null, 'x'] as never
    const { send } = await setup(fake)
    expect((await send('/catalog/search', { q: 'a', limit: 5 })).status).toBe(502)
    // Entries that are not tracks are left out rather than passed on.
    expect(await (await send('/catalog/tracks', { ids: ['a'] })).json()).toEqual({ ok: true, tracks: [] })
  })
})

describe('a title or artist longer than the service takes', () => {
  // 299 letters, then a character of two UTF-16 units that a cut at 300 would halve.
  const title = `${'a'.repeat(299)}\u{1F600}tail`
  const artist = 'b'.repeat(400)

  it('is cut to 300, never through a surrogate pair, and the song is then accepted for playing', async () => {
    const fake = createFakeProvider({ tracks: [{ ...FAKE_TRACKS[0], title, artist }] })
    const { send, played } = await setup(fake)
    const found = await (await send('/catalog/search', { q: 'b', limit: 5 })).json() as { tracks: { id: string; data: string | null; title: string; artist: string }[] }
    const [t] = found.tracks

    const r = await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: { id: t.id, data: t.data, title: t.title, artist: t.artist } })
    expect(r.status).toBe(200)
    await waitFor(() => played.length > 0)
    expect(played).toHaveLength(1)
    expect(t.title).toBe('a'.repeat(299))
    expect(t.artist).toBe('b'.repeat(300))
  })
})

/** A provider call that never answers, and one that answers only after `ms` (with a body, or by throwing the leak). */
const never = () => new Promise<never>(() => {})
const lateError = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error(LEAK)), ms))

describe('a provider that hangs', () => {
  const song = { id: 'fake-1', data: null, title: 'First Light', artist: 'The Examples' }
  const SHORT = { status: 40, search: 40, resolve: 40, cover: 40, stream: 40 }

  it('a hung openStream in play-track ends as failed and frees the channel', async () => {
    const fake = createFakeProvider()
    const real = fake.openStream.bind(fake)
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    fake.openStream = async (...a) => { await gate; return real(...a) }
    // Long enough that the pause below lands inside it on a slow machine.
    const { send, ends, played, logs } = await setup(fake, 'ended', undefined, { ...SHORT, stream: 200 })

    expect((await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })).status).toBe(200)
    // While the song is still being opened a pause is refused, as for any song on its way in.
    const early = await send('/pause', { room: 'voice:1', channelId: 'c' })
    expect(early.status).toBe(409)
    expect((await early.json() as { reason: string }).reason).toBe('the next song is still starting')

    await waitFor(() => ends.length > 0)
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: true }])
    expect(played).toEqual([])
    expect(logs).toContain('voice:1/c: catalog open failed for fake-1')
    // The window is closed: a pause is no longer refused for starting.
    expect((await send('/pause', { room: 'voice:1', channelId: 'c' })).status).toBe(200)

    // The answer that arrives after the wait is let go, not played and not left open.
    release()
    await waitFor(() => fake.bodies.length > 0)
    await waitFor(() => fake.bodies[0].destroyed)
    expect(fake.bodies[0].destroyed).toBe(true)
    expect(played).toEqual([])
    expect(ends).toHaveLength(1)
  })

  it('a hung status answers unavailable on /capabilities', async () => {
    const fake = createFakeProvider()
    fake.status = never
    const { get, logs } = await setup(fake, 'ended', undefined, SHORT)
    const r = await get('/capabilities')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, pause: true, catalog: 'unavailable' })
    expect(logs).toContain('catalog status failed')
  })

  it('a hung search answers 502 catalog-unavailable', async () => {
    const fake = createFakeProvider()
    fake.search = never
    fake.resolve = never
    const { send, logs } = await setup(fake, 'ended', undefined, SHORT)
    for (const r of [await send('/catalog/search', { q: 'light', limit: 5 }), await send('/catalog/tracks', { ids: ['fake-1'] })]) {
      expect(r.status).toBe(502)
      expect(await r.json()).toEqual({ ok: false, reason: 'catalog-unavailable' })
    }
    expect(logs).toContain('catalog search failed')
    expect(logs).toContain('catalog tracks failed')
  })

  it('a hung stream or cover answers 502, and what arrives late is let go', async () => {
    const fake = createFakeProvider()
    const real = { stream: fake.openStream.bind(fake), cover: fake.openCover.bind(fake) }
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    fake.openStream = async (...a) => { await gate; return real.stream(...a) }
    fake.openCover = async (...a) => { await gate; return real.cover(...a) }
    const { send, get } = await setup(fake, 'ended', undefined, SHORT)
    expect((await send('/catalog/stream', song)).status).toBe(502)
    expect((await get('/catalog/cover/fake-1')).status).toBe(502)
    release()
    await waitFor(() => fake.bodies.length === 2 && fake.bodies.every(b => b.destroyed))
    expect(fake.bodies.map(b => b.destroyed)).toEqual([true, true])
  })

  it('a cover whose body stalls is cut off and answered 502', async () => {
    const fake = createFakeProvider()
    fake.openCover = async () => {
      const body = new (await import('stream')).Readable({ read() {} })   // never pushes
      fake.bodies.push(body)
      return { body, type: 'image/png' }
    }
    const { get } = await setup(fake, 'ended', undefined, SHORT)
    expect((await get('/catalog/cover/fake-1')).status).toBe(502)
    expect(fake.bodies[0].destroyed).toBe(true)
  })

  it('a provider timeout logs no provider message', async () => {
    // Every call outlasts its wait and then throws the leak, after the answer has gone.
    const fake = createFakeProvider()
    fake.status = () => lateError(120)
    fake.search = () => lateError(120)
    fake.resolve = () => lateError(120)
    fake.openStream = () => lateError(120)
    fake.openCover = () => lateError(120)
    const { send, get, logs, ends } = await setup(fake, 'ended', undefined, SHORT)

    const answers = [
      await get('/capabilities'),
      await send('/catalog/search', { q: 'light', limit: 5 }),
      await send('/catalog/tracks', { ids: ['fake-1'] }),
      await send('/catalog/stream', song),
      await get('/catalog/cover/fake-1'),
    ]
    expect(answers.map(r => r.status)).toEqual([200, 502, 502, 502, 502])
    expect((await send('/play-track', { room: 'voice:1', channelId: 'c', catalog: song })).status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(ends).toEqual([{ room: 'voice:1', id: 'c', failed: true }])
    for (const r of answers) expect(await r.text()).not.toContain(LEAK)

    // Past the point where the late rejections land: an unhandled one would fail the run.
    await new Promise(r => setTimeout(r, 250))
    const text = logs.join('\n')
    expect(text).not.toContain(LEAK)
    for (const line of ['catalog status failed', 'catalog search failed', 'catalog tracks failed', 'catalog stream failed for fake-1', 'catalog cover failed for fake-1', 'catalog open failed for fake-1']) {
      expect(text, line).toContain(line)
    }
  })
})

describe('loadProvider', () => {
  it('returns null for no path, and logs instead of throwing for a broken module', async () => {
    const logs: string[] = []
    const log = (m: string) => logs.push(m)
    expect(await loadProvider(undefined, '/data', log)).toBeNull()
    expect(await loadProvider('', '/data', log)).toBeNull()
    expect(logs.filter(l => l.includes('catalog'))).toEqual([])

    const dir = await mkdtemp(join(tmpdir(), 'provider-test-'))
    try {
      const write = async (name: string, src: string) => { const p = join(dir, name); await writeFile(p, src); return p }
      const broken = [
        join(dir, 'missing.mjs'),
        await write('throws-on-load.mjs', `throw new Error('${LEAK}')\nexport default () => ({})\n`),
        await write('no-default.mjs', `export const nothing = 1\n`),
        await write('default-not-a-function.mjs', `export default { name: 'catalog' }\n`),
        await write('factory-throws.mjs', `export default () => { throw new Error('${LEAK}') }\n`),
        await write('wrong-shape.mjs', `export default () => ({ name: 'catalog', status: async () => 'ready' })\n`),
        await write('wrong-name.mjs', `const f = async () => null\nexport default () => ({ name: 'other', status: f, search: f, resolve: f, openStream: f, openCover: f })\n`),
      ]
      for (const path of broken) {
        const before = logs.length
        expect(await loadProvider(path, '/data', log), path).toBeNull()
        expect(logs.length, path).toBeGreaterThan(before)
      }
      // Said that it failed, never why: the reason can hold a path or a token.
      expect(logs.join('\n')).not.toContain(LEAK)
      expect(logs.join('\n')).not.toContain(dir)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('loads a module from an absolute path, and hands it the data directory and the log', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'provider-test-'))
    try {
      const seen = join(dir, 'seen.json')
      const path = join(dir, 'mod.mjs')
      await writeFile(path, [
        `import { writeFileSync } from 'fs'`,
        `const f = async () => null`,
        `export default ({ dataDir, log }) => { log('hello from the module'); writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ dataDir }));`,
        `  return { name: 'catalog', status: f, search: f, resolve: f, openStream: f, openCover: f } }`,
      ].join('\n'))
      const logs: string[] = []
      const p = await loadProvider(path, '/some/data', m => logs.push(m))
      expect(p?.name).toBe('catalog')
      expect(logs).toContain('hello from the module')
      const { readFile } = await import('fs/promises')
      expect(JSON.parse(await readFile(seen, 'utf8'))).toEqual({ dataDir: '/some/data' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('loads the fake provider, as a local stack does through MUSIC_PROVIDER_MODULE', async () => {
    const p = await loadProvider(FAKE_MODULE, '/data', () => {})
    expect(p?.name).toBe('catalog')
    expect(await p?.status()).toBe('ready')
  })
})
