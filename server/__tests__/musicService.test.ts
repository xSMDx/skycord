/// <reference types="node" />
/**
 * The API's side of the line to the music service: what each answer to a
 * pause or resume means, and how the "can it pause" question is kept fresh.
 *
 * fetch is stubbed rather than pointed at a server, so the clock can be
 * faked: the interesting behaviour here happens a minute later.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Types } from 'mongoose'
import request from 'supertest'
import { createApp } from '../app'
import { config } from '../config/env'
import { signAccessToken } from '../utils/jwt'
import {
  musicPause, musicResume, musicCanPause, refreshMusicCapabilities,
  forgetMusicCapabilities, onMusicCapabilitiesChange,
  catalogStatus, catalogPerMinute, catalogTop, catalogSearch, catalogTracks, catalogStream, catalogCover, musicPlayCatalog,
  CAPABILITIES_TIMEOUT_MS, CATALOG_LOOKUP_TIMEOUT_MS, CATALOG_STREAM_TIMEOUT_MS,
  type ProviderTrack,
} from '../utils/musicService'

const saved = { url: config.music.url, secret: config.music.secret }
let answers: Record<string, { status: number; body?: unknown } | 'unreachable'>

beforeEach(() => {
  Object.assign(config.music, { url: 'http://music.test', secret: 'a-secret' })
  forgetMusicCapabilities()
  answers = {}
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const a = answers[new URL(input).pathname] ?? { status: 200, body: { ok: true } }
    if (a === 'unreachable') throw new Error('connect ECONNREFUSED')
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status, headers: { 'content-type': 'application/json' } })
  }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  onMusicCapabilitiesChange(() => {})
  forgetMusicCapabilities()
  Object.assign(config.music, saved)
})

describe('pause and resume answers', () => {
  it('a pause is done only on a 200; a 409 (nothing to hold yet, a song still starting) is "not yet"', async () => {
    answers['/pause'] = { status: 409 }
    expect(await musicPause('voice:1', 'c')).toBe('not-yet')
    answers['/pause'] = { status: 500 }
    expect(await musicPause('voice:1', 'c')).toBe('failed')
    answers['/pause'] = { status: 200 }
    expect(await musicPause('voice:1', 'c')).toBe('paused')
  })

  it('a 404 on resume (the service was rolled back mid-pause) means "start it again", and no more Pause', async () => {
    // An older service has no /resume, and lost the song in its restart
    // anyway. Calling that a failure would leave the song unresumable.
    answers['/capabilities'] = { status: 200, body: { pause: true } }
    expect(await refreshMusicCapabilities()).toBe(true)
    answers['/resume'] = { status: 404 }
    expect(await musicResume('voice:1', 'c')).toBe('not-held')
    expect(musicCanPause()).toBe(false)
  })

  it('a 409 on resume is "not held"; anything else is a failure', async () => {
    answers['/resume'] = { status: 409 }
    expect(await musicResume('voice:1', 'c')).toBe('not-held')
    answers['/resume'] = { status: 500 }
    expect(await musicResume('voice:1', 'c')).toBe('failed')
    answers['/resume'] = 'unreachable'
    expect(await musicResume('voice:1', 'c')).toBe('failed')
  })
})

describe('keeping "can it pause" fresh', () => {
  it('a No is asked again on its own a minute later, and the rooms are told when it flips', async () => {
    // The usual No: the server was updated before the service. Updating the
    // service must make Pause appear without anyone needing to touch a room.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const flips = vi.fn()
    onMusicCapabilitiesChange(flips)
    answers['/capabilities'] = { status: 404 }
    expect(await refreshMusicCapabilities()).toBe(false)
    expect(flips).not.toHaveBeenCalled()

    answers['/capabilities'] = { status: 200, body: { pause: true } }
    await vi.advanceTimersByTimeAsync(59_000)
    expect(flips).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(flips).toHaveBeenCalledTimes(1)
    expect(musicCanPause()).toBe(true)
  })

  it('an unreachable service is asked again sooner, and nothing is re-told while it stays down', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const flips = vi.fn()
    onMusicCapabilitiesChange(flips)
    answers['/capabilities'] = 'unreachable'
    expect(await refreshMusicCapabilities()).toBe(false)
    await vi.advanceTimersByTimeAsync(16_000)
    expect(flips).not.toHaveBeenCalled()             // still down, still no

    answers['/capabilities'] = { status: 200, body: { pause: true } }
    await vi.advanceTimersByTimeAsync(16_000)
    expect(flips).toHaveBeenCalledTimes(1)
    expect(musicCanPause()).toBe(true)
  })

  it('a Yes is not polled: it is re-checked when a state is next built', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    answers['/capabilities'] = { status: 200, body: { pause: true } }
    await refreshMusicCapabilities()
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
  })
})

// ── The catalog seam ────────────────────────────────────────────────────────
//
// The service may carry a catalog provider; the API only ever sees it through
// these calls. What matters here is what the API does when the service is
// slow, down, or answers "unavailable": null, quickly, and nothing in a log
// that came from the other side.

const aTrack = (over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id: 'song-1', title: 'Blue Monday', artist: 'New Order', artistId: 'artist-1',
  album: 'Power, Corruption & Lies', durationSec: 450, hasCover: true, data: 'opaque-token-123', ...over,
})

const fetchMock = () => fetch as unknown as ReturnType<typeof vi.fn>
const probes = () => fetchMock().mock.calls.filter(([u]) => new URL(u as string).pathname === '/capabilities').length
/** The init of the last call whose path matches, parsed. */
const lastCall = (path: string) => {
  const calls = fetchMock().mock.calls as [string, RequestInit][]
  const hit = [...calls].reverse().find(([u]) => new URL(u).pathname === path)
  if (!hit) throw new Error(`no call to ${path}`)
  const [, init] = hit
  return {
    init,
    headers: init.headers as Record<string, string>,
    body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
  }
}

/** A service that never answers, and only ends a call when the API cancels it. */
const hangingService = () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_resolve, reject) => {
    const signal = init.signal as AbortSignal
    signals.push(signal)
    signal.addEventListener('abort', () => reject(new Error('aborted')))
  })))
  return signals
}

const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })

const SONG = { id: 'song-1', data: 'opaque-token-123', title: 'Blue Monday', artist: 'New Order' }

const everyCatalogCall: [string, () => Promise<unknown>][] = [
  ['search', () => catalogSearch('blue monday', 5)],
  ['tracks', () => catalogTracks(['song-1'])],
  ['stream', () => catalogStream(SONG, new AbortController().signal)],
  ['cover', () => catalogCover('song-1')],
]

describe('what the service says about its catalog', () => {
  it('reads the catalog status from capabilities and treats a missing field as absent', async () => {
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('ready')

    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'unavailable' } }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('unavailable')

    // A service from before the seam says nothing about a catalog at all.
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true } }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('absent')

    // So does one that says 'absent' itself, and one that says something this
    // API has no word for: nothing is offered on a guess.
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'absent' } }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('absent')
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'degraded' } }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('absent')

    // An older service has no /capabilities route at all.
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    answers['/capabilities'] = { status: 404 }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('absent')
  })

  it('is absent when music is not configured, and asks nothing', () => {
    Object.assign(config.music, { url: '', secret: '' })
    expect(catalogStatus()).toBe('absent')
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('is answered from what was learned, and asked again on a read once it is a minute old', async () => {
    fakeClock()
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    const first = probes()

    await vi.advanceTimersByTimeAsync(59_000)
    expect(catalogStatus()).toBe('ready')
    expect(probes()).toBe(first)

    // Now old: the cached answer is still what a read gets, and a probe is
    // started beside it (a read never waits on the network).
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'unavailable' } }
    await vi.advanceTimersByTimeAsync(2_000)
    expect(catalogStatus()).toBe('ready')
    expect(probes()).toBe(first + 1)
    await vi.advanceTimersByTimeAsync(0)
    expect(catalogStatus()).toBe('unavailable')
  })

  it('a probe that gets no answer takes a catalog that was ready down to unavailable, and one never seen stays absent', async () => {
    answers['/capabilities'] = 'unreachable'
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('absent')

    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    answers['/capabilities'] = 'unreachable'
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('unavailable')
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    answers['/capabilities'] = { status: 500 }
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('unavailable')
  })

  it('tells the rooms when the catalog comes or goes: whether Autoplay can be offered depends on it', async () => {
    const flips = vi.fn()
    onMusicCapabilitiesChange(flips)
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    flips.mockClear()
    await refreshMusicCapabilities()
    expect(flips).not.toHaveBeenCalled()
    for (const [i, catalog] of ['unavailable', 'absent', 'ready'].entries()) {
      answers['/capabilities'] = { status: 200, body: { pause: true, catalog } }
      await refreshMusicCapabilities()
      expect(flips, catalog).toHaveBeenCalledTimes(i + 1)
    }
  })

  it('waits for the service longer than the service waits for its provider, so its answer is the one seen', () => {
    // The service bounds status at 5 s, search/resolve/cover at 10 s and a
    // stream at 15 s (music/src/server.ts CATALOG_WAIT_MS).
    expect(CAPABILITIES_TIMEOUT_MS).toBeGreaterThanOrEqual(8_000)
    expect(CATALOG_LOOKUP_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000)
    expect(CATALOG_STREAM_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000)
  })

  it('a slow capabilities answer is still waited for (a provider can take a few seconds to say its status)', async () => {
    fakeClock()
    const signals = hangingService()
    const probe = refreshMusicCapabilities()
    await vi.advanceTimersByTimeAsync(CAPABILITIES_TIMEOUT_MS - 1_000)
    expect(signals[0]!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_500)
    await probe
    expect(signals[0]!.aborted).toBe(true)
  })
})

describe('catalog calls', () => {
  it('search asks for the query and the limit, and sends the secret', async () => {
    answers['/catalog/search'] = { status: 200, body: { ok: true, tracks: [aTrack()] } }
    expect(await catalogSearch('blue monday', 7)).toEqual([aTrack()])
    const { init, headers, body } = lastCall('/catalog/search')
    expect(init.method).toBe('POST')
    expect(headers['x-music-secret']).toBe('a-secret')
    expect(headers['content-type']).toBe('application/json')
    expect(body).toEqual({ q: 'blue monday', limit: 7 })
  })

  it('search keeps only what is a track, with nothing left to chance in the fields', async () => {
    answers['/catalog/search'] = { status: 200, body: { ok: true, tracks: [
      aTrack(),
      { id: 'bare', title: 'Bare', artist: 'Nobody' },
      { id: '', title: 'No id', artist: 'x' },
      { title: 'No id at all', artist: 'x' },
      'junk', null, 7,
    ] } }
    expect(await catalogSearch('x', 5)).toEqual([
      aTrack(),
      { id: 'bare', title: 'Bare', artist: 'Nobody', artistId: null, album: null, durationSec: null, hasCover: false, data: null },
    ])
  })

  it('search with nothing found is an empty list, not null', async () => {
    answers['/catalog/search'] = { status: 200, body: { ok: true, tracks: [] } }
    expect(await catalogSearch('zzzz', 5)).toEqual([])
  })

  it('tracks asks for the ids, and an empty list is answered without asking', async () => {
    answers['/catalog/tracks'] = { status: 200, body: { ok: true, tracks: [aTrack(), aTrack({ id: 'song-2' })] } }
    expect(await catalogTracks(['song-1', 'song-2'])).toHaveLength(2)
    const { headers, body } = lastCall('/catalog/tracks')
    expect(headers['x-music-secret']).toBe('a-secret')
    expect(body).toEqual({ ids: ['song-1', 'song-2'] })

    fetchMock().mockClear()
    expect(await catalogTracks([])).toEqual([])
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('stream sends the song and gives back a Node stream with its type and length', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('audio'), {
      status: 200, headers: { 'content-type': 'audio/mpeg; charset=binary', 'content-length': '5' },
    })))
    const out = await catalogStream(SONG, new AbortController().signal)
    expect(out).not.toBeNull()
    expect(out!.type).toBe('audio/mpeg')
    expect(out!.length).toBe(5)
    const chunks: Buffer[] = []
    for await (const c of out!.body) chunks.push(Buffer.from(c as Uint8Array))
    expect(Buffer.concat(chunks).toString()).toBe('audio')

    const { init, headers, body } = lastCall('/catalog/stream')
    expect(init.method).toBe('POST')
    expect(headers['x-music-secret']).toBe('a-secret')
    expect(body).toEqual(SONG)
  })

  it('stream with no length given reports none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close() },
    }), { status: 200, headers: { 'content-type': 'audio/webm' } })))
    const out = await catalogStream({ ...SONG, data: null }, new AbortController().signal)
    expect(out!.length).toBeNull()
    expect(out!.type).toBe('audio/webm')
    ;(out!.body as unknown as { destroy(): void }).destroy()
  })

  it('cover asks by id, whole, and gives back the bytes with an image type', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from([1, 2, 3, 4]), {
      status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '4' },
    })))
    const out = await catalogCover('a b/c')
    expect(out).toEqual({ type: 'image/jpeg', body: Buffer.from([1, 2, 3, 4]) })
    const [url, init] = fetchMock().mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://music.test/catalog/cover/a%20b%2Fc')
    expect(init.method ?? 'GET').toBe('GET')
    expect((init.headers as Record<string, string>)['x-music-secret']).toBe('a-secret')
  })

  it('a cover that is not an image, or is over the limit, is nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('<html>'), {
      status: 200, headers: { 'content-type': 'text/html' },
    })))
    expect(await catalogCover('x')).toBeNull()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.alloc(600 * 1024), {
      status: 200, headers: { 'content-type': 'image/png' },
    })))
    expect(await catalogCover('x')).toBeNull()
  })

  it.each(everyCatalogCall)('%s is null on a 5xx, on the service saying unavailable, and on a network error', async (_n, call) => {
    for (const status of [500, 502, 404]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'catalog-unavailable' }), { status })))
      expect(await call()).toBeNull()
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect ECONNREFUSED') }))
    expect(await call()).toBeNull()
  })

  it.each([
    ['search', () => catalogSearch('x', 5)],
    ['tracks', () => catalogTracks(['a'])],
  ] as [string, () => Promise<unknown>][])('%s is null when the service answers something that is not JSON or not a list', async (_n, call) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>oops</html>', { status: 200 })))
    expect(await call()).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, tracks: 'nope' }), { status: 200 })))
    expect(await call()).toBeNull()
  })

  it.each(everyCatalogCall)('%s is null, and asks nothing, when music is not configured', async (_n, call) => {
    Object.assign(config.music, { url: '', secret: '' })
    expect(await call()).toBeNull()
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('a failed call has the service looked at again on the next read, but a refused request does not', async () => {
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    const before = probes()

    answers['/catalog/search'] = { status: 400 }           // the question was bad; the service is fine
    expect(await catalogSearch('x', 5)).toBeNull()
    catalogStatus()
    expect(probes()).toBe(before)

    answers['/catalog/search'] = { status: 502 }           // the provider is not serving
    expect(await catalogSearch('x', 5)).toBeNull()
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'unavailable' } }
    expect(catalogStatus()).toBe('ready')                  // still what was learned...
    expect(probes()).toBe(before + 1)                      // ...and asked again beside it
    await refreshMusicCapabilities()
    expect(catalogStatus()).toBe('unavailable')
  })
})

describe('how much the source can be asked', () => {
  const caps = async (over: Record<string, unknown>) => {
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready', ...over } }
    await refreshMusicCapabilities()
    return catalogPerMinute()
  }

  it('is what the service said, and nothing when it said nothing usable', async () => {
    expect(catalogPerMinute()).toBeNull()
    expect(await caps({ catalogPerMinute: 20 })).toBe(20)
    for (const wrong of [undefined, null, 0, -1, 2.5, '20', 1e9]) expect(await caps({ catalogPerMinute: wrong }), String(wrong)).toBeNull()
  })

  it('is kept while the service gives no answer, and forgotten with the source', async () => {
    await caps({ catalogPerMinute: 20 })
    answers['/capabilities'] = 'unreachable'
    await refreshMusicCapabilities()
    expect(catalogPerMinute()).toBe(20)
    answers['/capabilities'] = { status: 404 }
    await refreshMusicCapabilities()
    expect(catalogPerMinute()).toBeNull()
  })

  it('"too busy" is its own answer, and says nothing bad about the source', async () => {
    await caps({})
    const before = probes()
    answers['/catalog/search'] = { status: 429 }
    answers['/catalog/tracks'] = { status: 429 }
    expect(await catalogSearch('x', 5)).toBe('busy')
    expect(await catalogTracks(['a'])).toBe('busy')
    expect(catalogStatus()).toBe('ready')
    expect(probes()).toBe(before)   // not looked at again: it is working
    expect(console.warn).not.toHaveBeenCalled()
  })
})

describe('a singer\'s popular songs', () => {
  it('asks by the singer\'s id and keeps the Latin names', async () => {
    answers['/catalog/top'] = { status: 200, body: { ok: true, supported: true, tracks: [aTrack({ latinTitle: 'Doshanbe', latinArtist: 'Nazm' }), aTrack({ id: 'song-2', latinTitle: 7 as never })] } }
    const got = await catalogTop('artist-1', 40)
    expect(lastCall('/catalog/top').body).toEqual({ artistId: 'artist-1', limit: 40 })
    expect(got).toEqual([aTrack({ latinTitle: 'Doshanbe', latinArtist: 'Nazm' }), aTrack({ id: 'song-2' })])
  })

  it('is an empty list from a module that cannot, and from a service that has no such route', async () => {
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    const before = probes()
    answers['/catalog/top'] = { status: 200, body: { ok: true, supported: false, tracks: [] } }
    expect(await catalogTop('artist-1', 40)).toEqual([])
    answers['/catalog/top'] = { status: 404 }
    expect(await catalogTop('artist-1', 40)).toEqual([])
    catalogStatus()
    expect(probes()).toBe(before)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('is busy on a 429 and null on anything else', async () => {
    answers['/catalog/top'] = { status: 429 }
    expect(await catalogTop('artist-1', 40)).toBe('busy')
    answers['/catalog/top'] = { status: 502 }
    expect(await catalogTop('artist-1', 40)).toBeNull()
  })
})

describe('catalog calls given something that cannot be sent', () => {
  // The ruling is "never throws": not as a rejection, and not synchronously
  // either, which an async Express 4 handler would turn into an unhandled
  // rejection. What a member's own request carried is not trusted to be sendable.
  const LONE_SURROGATE = '\ud800'

  it('a cover id that cannot be put in an address is null, said once, and not a reason to ask the service again', async () => {
    answers['/capabilities'] = { status: 200, body: { pause: true, catalog: 'ready' } }
    await refreshMusicCapabilities()
    fetchMock().mockClear()

    let answer: Promise<unknown> | undefined
    expect(() => { answer = catalogCover(LONE_SURROGATE) }).not.toThrow()
    expect(await answer).toBeNull()
    expect(fetchMock()).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith('[music] catalog cover failed')

    // The id was bad, not the service: nothing is learned about the catalog from it.
    catalogStatus()
    expect(probes()).toBe(0)
  })

  it('a list of ids that is not a list is null, without asking', async () => {
    let answer: Promise<unknown> | undefined
    expect(() => { answer = catalogTracks(null as never) }).not.toThrow()
    expect(await answer).toBeNull()
    expect(await catalogTracks({ length: 1 } as never)).toBeNull()
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('a song to play that is not a song is false, without asking', async () => {
    let answer: Promise<unknown> | undefined
    expect(() => { answer = musicPlayCatalog('voice:1', 'c', null as never) }).not.toThrow()
    expect(await answer).toBe(false)
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('a body that cannot be written as JSON is null from search, tracks and stream, and false from play', async () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const calls: (() => unknown)[] = [
      () => catalogSearch('x', 1n as never),
      () => catalogTracks([1n as never]),
      () => catalogStream({ ...SONG, title: cyclic as never }, new AbortController().signal),
      () => musicPlayCatalog('voice:1', 'c', { ...SONG, title: cyclic as never }),
    ]
    const answers = await Promise.all(calls.map(c => { let r: unknown; expect(() => { r = c() }).not.toThrow(); return r }))
    expect(answers).toEqual([null, null, null, false])
    expect(fetchMock()).not.toHaveBeenCalled()
  })
})

describe('catalog calls that hang', () => {
  beforeEach(() => { fakeClock() })

  it.each([
    ['search', () => catalogSearch('x', 5), CATALOG_LOOKUP_TIMEOUT_MS],
    ['tracks', () => catalogTracks(['a']), CATALOG_LOOKUP_TIMEOUT_MS],
    ['cover', () => catalogCover('a'), CATALOG_LOOKUP_TIMEOUT_MS],
    ['stream', () => catalogStream(SONG, new AbortController().signal), CATALOG_STREAM_TIMEOUT_MS],
  ] as [string, () => Promise<unknown>, number][])('%s gives up with null when the service says nothing, at its own limit and not before', async (_n, call, limit) => {
    const signals = hangingService()
    let settled = false
    const p = call().then(v => { settled = true; return v })
    await vi.advanceTimersByTimeAsync(limit - 1_000)
    expect(settled).toBe(false)
    expect(signals[0]!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await p).toBeNull()
    expect(signals[0]!.aborted).toBe(true)
  })

  it('a cover whose bytes stall after the headers is also given up on', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const signal = init.signal as AbortSignal
      return new Response(new ReadableStream({
        start(c) { signal.addEventListener('abort', () => c.error(new Error('aborted'))) },
      }), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    }))
    const p = catalogCover('a')
    await vi.advanceTimersByTimeAsync(CATALOG_LOOKUP_TIMEOUT_MS + 500)
    expect(await p).toBeNull()
  })
})

describe('streaming a song', () => {
  /** Headers arrive, then the body stays open until the request is cancelled. */
  const openStream = () => {
    const seen: { signal?: AbortSignal } = {}
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      seen.signal = init.signal as AbortSignal
      return new Response(new ReadableStream({
        start(c) { seen.signal!.addEventListener('abort', () => c.error(new Error('aborted'))) },
      }), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    }))
    return seen
  }

  it('the time limit is for the answer to begin, not for the song: a long song is not cut off', async () => {
    fakeClock()
    const seen = openStream()
    const out = await catalogStream(SONG, new AbortController().signal)
    expect(out).not.toBeNull()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(seen.signal!.aborted).toBe(false)
    expect(out!.body.destroyed).toBe(false)
    out!.body.destroy()
  })

  it('the caller leaving ends the request to the service and destroys the stream, quietly', async () => {
    const seen = openStream()
    const caller = new AbortController()
    const out = await catalogStream(SONG, caller.signal)
    const body = out!.body
    const errors = vi.fn()
    body.on('error', errors)
    const closed = new Promise<void>(r => body.once('close', () => r()))

    caller.abort()
    await closed

    expect(seen.signal!.aborted).toBe(true)
    expect(body.destroyed).toBe(true)
    expect(errors).not.toHaveBeenCalled()
  })

  it('the caller leaving while the answer is awaited ends the request and gives null', async () => {
    const signals = hangingService()
    const caller = new AbortController()
    const p = catalogStream(SONG, caller.signal)
    await Promise.resolve()
    caller.abort()
    expect(await p).toBeNull()
    expect(signals[0]!.aborted).toBe(true)
  })

  it('a caller that has already left costs the service nothing', async () => {
    const caller = new AbortController()
    caller.abort()
    expect(await catalogStream(SONG, caller.signal)).toBeNull()
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('an answer that is not a success is let go of, not read', async () => {
    let cancelled = false
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
      pull(c) { c.enqueue(new Uint8Array([1])) },
      cancel() { cancelled = true },
    }), { status: 502 })))
    expect(await catalogStream(SONG, new AbortController().signal)).toBeNull()
    expect(cancelled).toBe(true)
  })
})

describe('playing a catalog song', () => {
  it('sends the song, and only the song, with no track id', async () => {
    answers['/play-track'] = { status: 200 }
    expect(await musicPlayCatalog('voice:1', 'c', { ...SONG, extra: 'dropped' } as typeof SONG)).toBe(true)
    const { headers, body } = lastCall('/play-track')
    expect(headers['x-music-secret']).toBe('a-secret')
    expect(body).toEqual({ room: 'voice:1', channelId: 'c', catalog: SONG })
    expect(body).not.toHaveProperty('trackId')
    expect(body).not.toHaveProperty('startSec')
  })

  it('part-way in, it says how far', async () => {
    await musicPlayCatalog('voice:1', 'c', SONG, 42)
    expect(lastCall('/play-track').body.startSec).toBe(42)
  })

  it('is false when the service refuses, or cannot be reached, or music is off', async () => {
    answers['/play-track'] = { status: 404 }
    expect(await musicPlayCatalog('voice:1', 'c', SONG)).toBe(false)
    answers['/play-track'] = 'unreachable'
    expect(await musicPlayCatalog('voice:1', 'c', SONG)).toBe(false)
    Object.assign(config.music, { url: '', secret: '' })
    expect(await musicPlayCatalog('voice:1', 'c', SONG)).toBe(false)
  })
})

describe('what the log may hold', () => {
  const FOREIGN = 'tok-9f3a provider.internal.example:8443 /private/path'
  const logged = (): string =>
    [console.warn, console.log, console.error, console.info, console.debug]
      .flatMap(f => (f as unknown as ReturnType<typeof vi.fn>).mock.calls)
      .map(args => args.map(String).join(' '))
      .join('\n')

  beforeEach(() => {
    for (const m of ['log', 'error', 'info', 'debug'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  })

  it('a failure is fixed text: nothing the service or the provider said, nothing asked, no song data', async () => {
    const failures: (() => Promise<unknown>)[] = [
      () => catalogSearch('query-needle', 5),
      () => catalogTracks(['id-needle']),
      () => catalogStream({ ...SONG, id: 'id-needle', data: 'data-needle' }, new AbortController().signal),
      () => catalogCover('id-needle'),
    ]
    // The service answers with a reason, and a transport error carries an address.
    for (const mode of ['reason', 'throws'] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => {
        if (mode === 'throws') throw new Error(`connect ECONNREFUSED ${FOREIGN}`)
        return new Response(JSON.stringify({ ok: false, error: FOREIGN }), { status: 502 })
      }))
      for (const call of failures) expect(await call()).toBeNull()
    }
    const text = logged()
    for (const needle of ['tok-9f3a', 'provider.internal', '/private/path', 'query-needle', 'id-needle', 'data-needle', 'opaque-token']) {
      expect(text).not.toContain(needle)
    }
    // And it does say that something failed.
    expect(text).toContain('catalog search failed')
    expect(text).toContain('catalog tracks failed')
    expect(text).toContain('catalog stream failed')
    expect(text).toContain('catalog cover failed')
  })

  it('a hung call says the same fixed thing', async () => {
    fakeClock()
    hangingService()
    const p = catalogSearch('query-needle', 5)
    await vi.advanceTimersByTimeAsync(CATALOG_LOOKUP_TIMEOUT_MS + 500)
    await p
    expect(logged()).toContain('catalog search failed')
    expect(logged()).not.toContain('query-needle')
    expect(logged()).not.toContain('aborted')
  })

  it('a caller leaving is ordinary and says nothing', async () => {
    hangingService()
    const caller = new AbortController()
    const p = catalogStream(SONG, caller.signal)
    caller.abort()
    await p
    expect(logged()).not.toContain('catalog stream failed')
  })

  it('playing a song never logs it', async () => {
    answers['/play-track'] = { status: 404 }
    await musicPlayCatalog('voice:1', 'c', { ...SONG, id: 'id-needle', data: 'data-needle' })
    expect(logged()).not.toContain('id-needle')
    expect(logged()).not.toContain('data-needle')
  })
})

describe('GET /music/sources', () => {
  const asMember = () => ({ Authorization: `Bearer ${signAccessToken(new Types.ObjectId(), 'someone')}` })
  const get = () => request(createApp()).get('/music/sources').set(asMember())

  it('lists catalog only when the service has a provider', async () => {
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'ready' } }
    expect((await get().expect(200)).body).toEqual({ sources: ['library', 'catalog'], import: [], catalog: 'ready' })

    // A provider that cannot serve right now is still a source: the member is
    // told it is unavailable, rather than the tab vanishing.
    forgetMusicCapabilities()
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'unavailable' } }
    expect((await get().expect(200)).body).toEqual({ sources: ['library', 'catalog'], import: [], catalog: 'unavailable' })

    forgetMusicCapabilities()
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true } }
    expect((await get().expect(200)).body).toEqual({ sources: ['library'], import: [], catalog: 'absent' })
  })

  it('answers from what it learned, not by asking the service every time', async () => {
    answers['/capabilities'] = { status: 200, body: { ok: true, pause: true, catalog: 'ready' } }
    await get().expect(200)
    const first = probes()
    await get().expect(200)
    await get().expect(200)
    expect(probes()).toBe(first)
  })

  it('is just the library when music is not configured on this server', async () => {
    Object.assign(config.music, { url: '', secret: '' })
    expect((await get().expect(200)).body).toEqual({ sources: ['library'], import: [], catalog: 'absent' })
    expect(fetchMock()).not.toHaveBeenCalled()
  })

  it('is for signed-in members', async () => {
    await request(createApp()).get('/music/sources').expect(401)
    await request(createApp()).get('/music/sources').set({ Authorization: 'Bearer nonsense' }).expect(401)
  })
})
