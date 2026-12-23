/**
 * Who goes with whom, as told by ListenBrainz and MusicBrainz. Neither is ever
 * asked here: `fetch` is a small world of invented singers, answering in the
 * shapes the two services were seen to answer in, and any other address fails
 * the test. The clock is the test's too, so an hour of waiting takes no time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../config/env'
import { similarSingers, warmSimilar, resetSimilarMusic, type SimilarSinger } from '../utils/similarMusic'
import type { Seed } from '../sockets/musicRules'

const MB = 'musicbrainz.org'
const LB = 'api.listenbrainz.org'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const seed = (artist: string, latinArtist: string | null = null): Seed => ({ artist, latinArtist, artistId: null })
const never = () => new AbortController().signal

interface Ask { host: string; path: string; at: number; query: string; headers: Record<string, string>; body: unknown }
type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | 'down' | 'hang'

let asks: Ask[] = []
/** Answers handed out before the world is looked at, per host, first in first out. */
let first: Record<string, Reply[]> = {}
/** name -> [mbid, score, the name MusicBrainz has] */
let singers: Record<string, [string, number, string]> = {}
/** mbid -> its other names */
let aliases: Record<string, string[]> = {}
/** mbid -> its similar singers: [mbid, name, titles] */
let radio: Record<string, [string, string, string[]][]> = {}

const world = (ask: Ask): Reply => {
  if (ask.host === MB && ask.path === '/ws/2/artist') {
    const wanted = /^artist:"((?:[^"\\]|\\.)*)" OR alias:"/.exec(ask.query)?.[1].replace(/\\(.)/g, '$1') ?? ''
    const hit = singers[wanted]
    return { json: { artists: hit ? [{ id: hit[0], score: hit[1], name: hit[2] }] : [] } }
  }
  if (ask.host === MB && ask.path.startsWith('/ws/2/artist/')) {
    const mbid = ask.path.split('/')[4]
    return { json: { id: mbid, name: `name of ${mbid}`, aliases: (aliases[mbid] ?? []).map(name => ({ name })) } }
  }
  if (ask.host === LB && ask.path.startsWith('/1/lb-radio/artist/')) {
    const list = radio[ask.path.split('/')[4]]
    if (!list) return { status: 404, json: { code: 404 } }
    return { json: Object.fromEntries(list.map(([mbid, name, titles]) => [mbid, titles.map((t, i) => ({
      recording_mbid: `${mbid.slice(0, -4)}9${i}${mbid.slice(-2)}`, similar_artist_mbid: mbid, similar_artist_name: name, total_listen_count: 5,
    }))])) }
  }
  if (ask.host === LB && ask.path === '/1/metadata/recording/') {
    const titles: Record<string, string> = {}
    for (const list of Object.values(radio)) for (const [mbid, , names] of list) names.forEach((t, i) => { titles[`${mbid.slice(0, -4)}9${i}${mbid.slice(-2)}`] = t })
    const { recording_mbids } = ask.body as { recording_mbids: string[] }
    return { json: Object.fromEntries(recording_mbids.map(r => [r, { recording: { name: titles[r] } }])) }
  }
  throw new Error(`nothing here answers ${ask.host}${ask.path}`)
}

const fakeFetch = vi.fn(async (input: unknown, init: RequestInit = {}) => {
  const url = new URL(String(input))
  const ask: Ask = {
    host: url.host, path: url.pathname, at: Date.now(), query: url.searchParams.get('query') ?? '',
    headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])),
    body: init.body ? JSON.parse(String(init.body)) : undefined,
  }
  if (ask.host !== MB && ask.host !== LB) throw new Error(`asked ${ask.host}`)
  asks.push(ask)
  const r = first[ask.host]?.shift() ?? world(ask)
  if (r === 'down') throw new TypeError('fetch failed')
  if (r === 'hang') return await new Promise<Response>((_, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted'))))
  return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: r.headers })
})

const to = (host: string, path = '') => asks.filter(a => a.host === host && a.path.startsWith(path))
/** Let everything that is going to happen in `ms` happen. */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** The answer, with as much time as it wants to wait. */
const ask = async (s: Seed, waitMs = 60_000): Promise<SimilarSinger[] | null> => {
  const answer = similarSingers(s, waitMs, never())
  await pass(waitMs)
  return answer
}

const DAY = 24 * 60 * 60_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  asks = []; first = {}
  fakeFetch.mockClear()
  singers = { 'Nazm Example': [id(1), 100, 'Nazm Example'] }
  aliases = { [id(2)]: ['Dara', 'دارا'], [id(3)]: [] }
  radio = { [id(1)]: [
    [id(1), 'Nazm Example', ['His Own Song']],
    [id(2), 'Dara Example', ['First Rain', 'Second Rain']],
    [id(3), 'Mina Sample', ['Window']],
  ] }
  Object.assign(config.music, { autoplayLookup: true, listenBrainzToken: '' })
  resetSimilarMusic({ fetch: fakeFetch as unknown as typeof fetch })
})
afterEach(() => {
  resetSimilarMusic()
  Object.assign(config.music, { autoplayLookup: false, listenBrainzToken: '' })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('finding similar singers', () => {
  it('names them, with songs of theirs, and leaves the starting singer out', async () => {
    const got = await ask(seed('Nazm Example'))
    expect(got).toEqual([
      { name: 'Dara Example', names: ['Dara Example'], titles: ['First Rain', 'Second Rain'] },
      { name: 'Mina Sample', names: ['Mina Sample'], titles: ['Window'] },
    ])
    expect(new URL(String(fakeFetch.mock.calls[1][0])).search)
      .toBe('?mode=easy&max_similar_artists=10&max_recordings_per_artist=50&pop_begin=0&pop_end=100')
    expect(to(LB, '/1/metadata')[0].body).toMatchObject({ inc: 'artist' })
  })

  it('takes the songs people play most, and one of each title', async () => {
    const plays: [number, unknown, string][] = [
      [10, 3, 'Rusty Intro'], [11, 900, 'First Rain'], [12, 50, 'Window'], [13, 800, 'First Rain (Live)'], [14, 700, 'Second Rain'], [15, 'many', 'Segment 2'], [16, 2, 'Outro'],
    ]
    first[LB] = [
      { json: { [id(2)]: plays.map(([n, count]) => ({ recording_mbid: id(n), similar_artist_mbid: id(2), similar_artist_name: 'Dara Example', total_listen_count: count })) } },
      { json: Object.fromEntries(plays.map(([n, , name]) => [id(n), { recording: { name } }])) },
    ]
    expect((await ask(seed('Nazm Example')))![0].titles).toEqual(['First Rain', 'Second Rain', 'Window'])
    expect(to(LB, '/1/metadata')[0].body).toMatchObject({ recording_mbids: [11, 13, 14, 12, 10].map(id) })
  })

  it('learns their other names afterwards, for the next time', async () => {
    await ask(seed('Nazm Example'))
    const again = await ask(seed('Nazm Example'))
    expect(again![0].names).toEqual(['Dara Example', `name of ${id(2)}`, 'Dara', 'دارا'])
    const before = asks.length
    await ask(seed('Nazm Example'))
    expect(asks).toHaveLength(before)
  })

  it('other names that could not be had are asked for again the next time, once each', async () => {
    const lookups = () => to(MB, '/ws/2/artist/').map(a => a.path)
    warmSimilar(seed('Nazm Example'))
    // Everything after the singer's own lookup fails until it is given up.
    await pass(500)
    first[MB] = Array.from({ length: 10 }, () => ({ status: 503 }))
    await pass(500_000)
    expect(lookups()).toHaveLength(10)
    expect((await ask(seed('Nazm Example'), 0))![0].names).toEqual(['Dara Example'])
    await pass(5_000)
    expect(lookups()).toHaveLength(12)
    expect((await ask(seed('Nazm Example'), 0))![0].names).toContain('Dara')
  })

  it('looks a singer up by the Latin name when there is one', async () => {
    expect(await ask(seed('نظم', 'Nazm Example'))).toHaveLength(2)
    expect(to(MB)[0].query).toBe('artist:"Nazm Example" OR alias:"Nazm Example"')
  })

  it('a song by two singers goes by the first when nobody has both names', async () => {
    expect(await ask(seed('Nazm Example, Dara Example'))).toHaveLength(2)
    expect(to(MB).slice(0, 2).map(a => a.query)).toEqual([
      'artist:"Nazm Example, Dara Example" OR alias:"Nazm Example, Dara Example"',
      'artist:"Nazm Example" OR alias:"Nazm Example"',
    ])
  })

  it('a name with quotes, a backslash or OR stays one name in the question', async () => {
    const name = 'He said "hi" OR \\ alias:*'
    singers[name] = [id(1), 100, name]
    expect(await ask(seed(name))).toHaveLength(2)
    expect(to(MB)[0].query).toBe('artist:"He said \\"hi\\" OR \\\\ alias:*" OR alias:"He said \\"hi\\" OR \\\\ alias:*"')
  })

  it('a name with no letters in it asks nothing and finds nobody', async () => {
    for (const nobody of ['', '   ', '🎵🎶', '???']) expect(await ask(seed(nobody), 10)).toEqual([])
    expect(asks).toEqual([])
  })

  it('a poor match, or one by another name, is nobody', async () => {
    singers = { 'Nazm Example': [id(1), 89, 'Nazm Example'], 'Mina Sample': [id(1), 100, 'Someone Else Entirely'] }
    expect(await ask(seed('Nazm Example'))).toEqual([])
    expect(await ask(seed('Mina Sample'))).toEqual([])
    expect(to(LB)).toEqual([])
  })

  it('a match by one of the other names counts', async () => {
    first[MB] = [{ json: { artists: [{ id: id(1), score: 95, name: 'نظم', aliases: [{ name: 'Nazm Example' }] }] } }]
    expect(await ask(seed('Nazm Example'))).toHaveLength(2)
  })

  it('a singer with nobody similar is an empty list, and is not asked about again for a week', async () => {
    radio = {}
    expect(await ask(seed('Nazm Example'))).toEqual([])
    const before = asks.length
    await pass(6 * DAY)
    expect(await ask(seed('Nazm Example'))).toEqual([])
    expect(asks).toHaveLength(before)
    await pass(2 * DAY)
    radio = { [id(1)]: [[id(2), 'Dara Example', ['First Rain']]] }
    await ask(seed('Nazm Example'))
    expect(await ask(seed('Nazm Example'))).toHaveLength(1)
  })

  it('answers that make no sense are nobody, not a crash', async () => {
    first[LB] = [{ json: { x: [{ recording_mbid: '../../etc', similar_artist_mbid: 7, similar_artist_name: null }], y: 'no', z: null } }]
    expect(await ask(seed('Nazm Example'))).toEqual([])
  })
})

describe('manners', () => {
  it('asks each service at most once a second, and one does not wait for the other', async () => {
    singers['Mina Sample'] = [id(3), 100, 'Mina Sample']
    radio[id(3)] = radio[id(1)]
    warmSimilar(seed('Nazm Example')); warmSimilar(seed('Mina Sample'))
    await pass(30_000)
    for (const host of [MB, LB]) {
      const at = to(host).map(a => a.at)
      expect(at.length).toBeGreaterThan(3)
      at.slice(1).forEach((t, i) => expect(t - at[i]).toBeGreaterThanOrEqual(1_000))
    }
    // ListenBrainz was asked in the same second as MusicBrainz's first answer.
    expect(to(LB)[0].at - to(MB)[0].at).toBeLessThan(1_000)
  })

  it('says who it is, and gives the token only to the service it is for', async () => {
    config.music.listenBrainzToken = 'a-token'
    await ask(seed('Nazm Example'))
    for (const a of asks) expect(a.headers['user-agent']).toBe(`Skycord/${config.version} ( https://github.com/xSMDx/skycord )`)
    expect(to(LB).every(a => a.headers.authorization === 'Token a-token')).toBe(true)
    expect(to(MB).some(a => 'authorization' in a.headers)).toBe(false)
  })

  it('waits for as long as ListenBrainz says when none are left', async () => {
    first[LB] = [{
      json: { a: [{ recording_mbid: id(90), similar_artist_mbid: id(2), similar_artist_name: 'Dara Example' }] },
      headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset-In': '7' },
    }]
    await ask(seed('Nazm Example'))
    const [one, two] = to(LB)
    expect(two.at - one.at).toBeGreaterThanOrEqual(7_000)
    expect(two.at - one.at).toBeLessThan(9_000)
  })

  it('two callers for one singer share one lookup', async () => {
    const [a, b] = [similarSingers(seed('Nazm Example'), 60_000, never()), similarSingers(seed('nazm  example'), 60_000, never())]
    await pass(60_000)
    expect(await a).toHaveLength(2)
    expect(await b).toHaveLength(2)
    expect(to(MB, '/ws/2/artist').filter(x => x.path === '/ws/2/artist')).toHaveLength(1)
  })

  it('with lookups off it finds nobody and asks nothing', async () => {
    config.music.autoplayLookup = false
    expect(await ask(seed('Nazm Example'), 10)).toEqual([])
    warmSimilar(seed('Nazm Example'))
    await pass(5_000)
    expect(asks).toEqual([])
  })
})

describe('when a service does not answer', () => {
  it.each([
    ['a 503', { status: 503 }], ['a 500', { status: 500 }], ['a 403', { status: 403 }],
    ['no connection', 'down'], ['no answer in 8 seconds', 'hang'], ['a page instead of data', { text: '<html>sorry</html>' }],
  ] as [string, Reply][])('%s is asked again after 2, 10, 60 and 300 seconds, and then left', async (_n, bad) => {
    first[MB] = Array.from({ length: 5 }, () => bad)
    const answer = similarSingers(seed('Nazm Example'), 1_000, never())
    await pass(1_000)
    expect(await answer).toBeNull()
    await pass(500_000)
    const at = to(MB).map(a => a.at)
    expect(at).toHaveLength(5)
    // From the failure to the next try: a hanging question takes 8 s to fail.
    const slack = bad === 'hang' ? 8_000 : 0
    ;[2_000, 10_000, 60_000, 300_000].forEach((gap, i) => {
      expect(at[i + 1] - at[i]).toBeGreaterThanOrEqual(gap + slack)
      expect(at[i + 1] - at[i]).toBeLessThan(gap + slack + 1_500)
    })
    // Not kept as "nobody": the next one asks again, and the service is back.
    expect(await ask(seed('Nazm Example'))).toHaveLength(2)
  })

  it('an answer that comes too late for one song is there for the next', async () => {
    first[MB] = ['down']
    const answer = similarSingers(seed('Nazm Example'), 1_500, never())
    await pass(1_500)
    expect(await answer).toBeNull()
    await pass(10_000)
    const before = asks.length
    const next = similarSingers(seed('Nazm Example'), 0, never())
    expect(await next).toHaveLength(2)
    expect(asks.slice(before).filter(a => a.path === '/ws/2/artist')).toEqual([])
  })

  it('the caller going away ends the wait at once, and not the lookup', async () => {
    const stop = new AbortController()
    const answer = similarSingers(seed('Nazm Example'), 60_000, stop.signal)
    stop.abort()
    expect(await answer).toBeNull()
    await pass(10_000)
    expect(await ask(seed('Nazm Example'), 0)).toHaveLength(2)
  })

  it('an old answer is used while a new one cannot be had', async () => {
    await ask(seed('Nazm Example'))
    await pass(31 * DAY)
    first[LB] = Array.from({ length: 5 }, () => ({ status: 503 }))
    asks = []
    expect(await ask(seed('Nazm Example'), 0)).toHaveLength(2)
    await pass(5_000)
    expect(to(LB).length).toBeGreaterThan(0)
    expect(await ask(seed('Nazm Example'), 0)).toHaveLength(2)
  })

  it('says it once in the log, in fixed words, and again only after it has worked', async () => {
    const said = () => vi.mocked(console.warn).mock.calls.map(c => c.join(' '))
    first[MB] = Array.from({ length: 5 }, () => 'down' as const)
    warmSimilar(seed('Nazm Example'))
    await pass(500_000)
    expect(said()).toEqual(['[music] Autoplay: musicbrainz.org is not answering'])
    await ask(seed('Nazm Example'))
    first[LB] = Array.from({ length: 2 }, () => 'down' as const)
    singers['Mina Sample'] = [id(1), 100, 'Mina Sample']
    await pass(31 * DAY)
    await ask(seed('Mina Sample'))
    expect(said()).toHaveLength(1)
    expect(said().join()).not.toContain('Nazm')
  })
})
