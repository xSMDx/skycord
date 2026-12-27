import { describe, expect, it } from 'vitest'
import { resolveLink, type ResolveDeps } from '../previews/resolve'
import type { FetchFail, FetchRequest, Fetcher } from '../previews/types'

const ID = 'aaaBBB11_-x'
const WATCH = `https://www.youtube.com/watch?v=${ID}`
const OEMBED = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(WATCH)}`
const thumb = (name: string) => `https://i.ytimg.com/vi/${ID}/${name}.jpg`
const STORE = 'https://store.steampowered.com/app/4242'
const DETAILS = 'https://store.steampowered.com/api/appdetails?appids=4242&cc=us&l=english'
const ART = 'https://shared.steamstatic.com/h.jpg'
const NOW = 1_000_000

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)])

interface Answer { type?: string; body?: Buffer | string; final?: string; length?: number; fail?: FetchFail; status?: number }

const page = (head: string, more: Answer = {}): Answer => ({ type: 'text/html', body: `<html><head>${head}</head>`, ...more })
const og = (name: string, value: string) => `<meta property="og:${name}" content="${value}">`
const json = (value: unknown): Answer => ({ type: 'application/json', body: JSON.stringify(value) })
const image: Answer = { type: 'image/png', body: PNG }
const youtubeAnswer = json({ title: 'Lanternwake', author_name: 'Copperhill Crew' })
const steamAnswer = json({ 4242: { success: true, data: { name: 'Lanternwake', header_image: ART, developers: ['Copperhill Crew'] } } })

/** Answers from a table and honours the request the way the real fetcher does. */
const fake = (table: Record<string, Answer>) => {
  const calls: { url: string; req: FetchRequest }[] = []
  const fetch: Fetcher = async (url, req) => {
    calls.push({ url, req })
    const a = table[url] ?? { fail: 'status' as const, status: 404 }
    const final = a.final ?? url
    for (const u of [url, final]) {
      if (req.allowHost && !req.allowHost(new URL(u).hostname)) return { ok: false, reason: 'blocked' }
    }
    if (a.fail) return { ok: false, reason: a.fail, status: a.status }
    const type = a.type ?? 'text/html'
    const rule = req.rule(type)
    if (!rule) return { ok: false, reason: 'type' }
    const whole = Buffer.from(a.body ?? '')
    if (whole.length > rule.maxBytes && rule.over === 'fail') return { ok: false, reason: 'too-big' }
    const body = whole.subarray(0, rule.maxBytes)
    return {
      ok: true, url: final, type, charset: null, length: a.length ?? whole.length,
      body, complete: body.length === whole.length,
    }
  }
  return { fetch, calls, urls: () => calls.map(c => c.url) }
}

const run = async (url: string, table: Record<string, Answer>, over: Partial<ResolveDeps> = {}) => {
  const f = fake(table)
  const saved: Buffer[] = []
  const result = await resolveLink(url, {
    fetch: f.fetch,
    savePicture: async body => { saved.push(body); return { key: `k${saved.length}`, width: 1, height: 1 } },
    steamCountry: 'us', knownOnly: false, now: () => NOW, ...over,
  })
  return { result, saved, ...f, preview: result.state === 'found' ? result.preview : null }
}

describe('resolveLink: YouTube', () => {
  it('asks oEmbed and fetches the first picture', async () => {
    const r = await run(`${WATCH}&t=5`, { [OEMBED]: youtubeAnswer, [thumb('hq720')]: image })
    expect(r.preview).toEqual({
      kind: 'youtube', site: 'YouTube', title: 'Lanternwake', description: null, author: 'Copperhill Crew', adult: false,
      youtube: { type: 'video', videoId: ID, listId: null, start: 5, playable: true },
      picture: { key: 'k1', width: 1, height: 1 },
    })
    expect(r.preview).not.toHaveProperty('pictures')
    expect(r.urls()).toEqual([OEMBED, thumb('hq720')])
    expect(r.calls.map(c => c.req.deadline)).toEqual([NOW + 10_000, NOW + 10_000])
    expect(r.calls[0].req.rule('application/json')).toEqual({ maxBytes: 524_288, over: 'fail' })
    expect(r.calls[0].req.rule('text/html')).toBeNull()
    expect(r.calls[1].req.rule('image/jpeg')).toEqual({ maxBytes: 4 * 1024 * 1024, over: 'fail' })
    expect(r.calls[1].req.rule('text/html')).toBeNull()
  })

  it('tries the next picture when one is missing', async () => {
    const r = await run(WATCH, { [OEMBED]: youtubeAnswer, [thumb('maxresdefault')]: image })
    expect(r.urls()).toEqual([OEMBED, thumb('hq720'), thumb('maxresdefault')])
    expect(r.preview?.picture).not.toBeNull()
  })

  it('goes without a picture when none works, or saving throws, or time is up', async () => {
    const none = await run(WATCH, { [OEMBED]: youtubeAnswer })
    expect(none.preview).toMatchObject({ title: 'Lanternwake', picture: null })
    expect(none.calls).toHaveLength(5)

    const broken = await run(WATCH, { [OEMBED]: youtubeAnswer, [thumb('hq720')]: image },
      { savePicture: async () => { throw new Error('disk') } })
    expect(broken.preview).toMatchObject({ title: 'Lanternwake', picture: null })

    let t = NOW
    const slow = fake({ [OEMBED]: youtubeAnswer })
    const result = await resolveLink(WATCH, {
      fetch: async (url, req) => {
        const out = await slow.fetch(url, req)
        if (url !== OEMBED) { t += 11_000; return { ok: false, reason: 'timeout' } }
        return out
      },
      savePicture: async () => null, steamCountry: 'us', knownOnly: false, now: () => t,
    })
    expect(result).toMatchObject({ state: 'found', preview: { picture: null } })
    expect(slow.calls).toHaveLength(2)
  })

  it.each([401, 403])('reads the page when oEmbed answers %i, and cannot play it', async status => {
    const r = await run(WATCH, {
      [OEMBED]: { fail: 'status', status },
      [WATCH]: page('<title>Lanternwake - YouTube</title>'),
      [thumb('hq720')]: image,
    })
    expect(r.preview).toMatchObject({
      kind: 'youtube', site: 'YouTube', title: 'Lanternwake', youtube: { playable: false, videoId: ID },
      picture: { key: 'k1' },
    })
  })

  it.each([
    ['only the site name', page('<title>YouTube</title>')],
    ['an empty title with the suffix', page('<title> - YouTube</title>')],
    ['no title', page('')],
    ['a consent wall', page(og('title', 'Before you continue'), { final: 'https://consent.youtube.com/m' })],
    ['another site', page(og('title', 'Sign in'), { final: 'https://login.example/x' })],
    ['a page that is not there', { fail: 'status' as const, status: 404 }],
  ])('gives nothing when the page has %s', async (_, answer) => {
    const r = await run(WATCH, { [OEMBED]: { fail: 'status', status: 401 }, [WATCH]: answer })
    expect(r.result).toEqual({ state: 'nothing' })
  })

  it('an unknown video is nothing, without reading the page', async () => {
    const r = await run(WATCH, { [OEMBED]: { fail: 'status', status: 400 } })
    expect(r.result).toEqual({ state: 'nothing' })
    expect(r.urls()).toEqual([OEMBED])
  })

  it('a broken answer is nothing', async () => {
    expect((await run(WATCH, { [OEMBED]: { type: 'application/json', body: '<html>' } })).result).toEqual({ state: 'nothing' })
  })
})

describe('resolveLink: Steam', () => {
  it('asks the store and fetches the art', async () => {
    const r = await run(STORE, { [DETAILS]: steamAnswer, [ART]: image })
    expect(r.preview).toMatchObject({ kind: 'steam', title: 'Lanternwake', picture: { key: 'k1' }, steam: { appId: 4242 } })
    expect(r.urls()).toEqual([DETAILS, ART])
  })

  const refused = json({ 4242: { success: false } })

  it('reads the page when the store says no', async () => {
    const r = await run(STORE, { [DETAILS]: refused, [STORE]: page(og('title', 'Lanternwake on Steam') + og('site_name', 'Steam')) })
    expect(r.preview).toMatchObject({ kind: 'page', site: 'Steam', title: 'Lanternwake on Steam' })
  })

  it('but not the front page it was sent to instead', async () => {
    const r = await run(STORE, {
      [DETAILS]: refused,
      [STORE]: page(og('title', 'Welcome to Steam'), { final: 'https://store.steampowered.com/' }),
    })
    expect(r.result).toEqual({ state: 'nothing' })
  })

  it('a malformed answer is nothing', async () => {
    const r = await run(STORE, { [DETAILS]: json(null) })
    expect(r.result).toEqual({ state: 'nothing' })
    expect(r.urls()).toEqual([DETAILS])
  })
})

describe('resolveLink: pages and files', () => {
  const LINK = 'https://www.blog.example/post'

  it('reads a page', async () => {
    const r = await run(LINK, {
      [LINK]: page(og('title', 'Post') + og('description', 'About') + og('image', 'p.png'), { final: 'https://www.blog.example/2030/post' }),
      'https://www.blog.example/2030/p.png': image,
    })
    expect(r.preview).toEqual({
      kind: 'page', site: 'blog.example', title: 'Post', description: 'About', author: null, adult: false,
      picture: { key: 'k1', width: 1, height: 1 },
    })
    expect(r.calls[0].req.rule('text/html')).toEqual({ maxBytes: 524_288, over: 'cut', stopAtHeadEnd: true })
    expect(r.calls[0].req.rule('application/xhtml+xml')).toEqual({ maxBytes: 524_288, over: 'cut', stopAtHeadEnd: true })
    expect(r.calls[0].req.rule('image/gif')).toEqual({ maxBytes: 8 * 1024 * 1024, over: 'fail' })
    expect(r.calls[0].req.rule('video/mp4')).toEqual({ maxBytes: 65_536, over: 'cut' })
    expect(r.calls[0].req.rule('font/woff2')).toBeNull()
  })

  it('names the site it ended on', async () => {
    const r = await run(LINK, { [LINK]: page(og('title', 'Elsewhere'), { final: 'https://other.example/x' }) })
    expect(r.preview?.site).toBe('other.example')
  })

  it('tries at most four pictures', async () => {
    const r = await run(LINK, { [LINK]: page(og('title', 'Post') + og('image', '/a.png')) })
    expect(r.calls).toHaveLength(2)
  })

  it.each([
    ['Steam Workshop::Lamp pack', 'Steam Workshop', 'Lamp pack'],
    ['Steam Community :: Lamp guide', 'Steam Community', 'Lamp guide'],
  ])('splits %s', async (full, site, title) => {
    const url = 'https://steamcommunity.com/sharedfiles/filedetails/?id=1'
    const r = await run(url, { [url]: page(og('title', full) + og('site_name', 'x')) })
    expect(r.preview).toMatchObject({ kind: 'page', site, title })
  })

  it.each([
    ['a bare title', page('<title>Log in</title>')],
    ['a description and no title', page('<meta name="description" content="d">')],
    ['an unwanted type', { type: 'application/pdf', body: 'x' }],
  ])('gives nothing for %s', async (_, answer) => {
    expect((await run(LINK, { [LINK]: answer })).result).toEqual({ state: 'nothing' })
  })

  it.each([
    'https://www.blog.example/login?next=%2Fpost',
    'https://www.blog.example/accounts/login/',
    'https://login.blog.example/?r=1',
    'https://consent.youtube.com/m?continue=x',
  ])('gives nothing when sent to a sign-in at %s', async final => {
    const r = await run(LINK, { [LINK]: page(og('title', 'Sign in'), { final }) })
    expect(r.result).toEqual({ state: 'nothing' })
  })

  it('a sign-in page that was linked itself keeps its card', async () => {
    const url = 'https://blog.example/login'
    expect((await run(url, { [url]: page(og('title', 'Sign in')) })).result.state).toBe('found')
  })

  it('keeps a linked picture, named after its file', async () => {
    const url = 'https://img.example/a/Old%20road.png'
    const r = await run(url, { [url]: image })
    expect(r.preview).toEqual({
      kind: 'image', site: 'img.example', title: 'Old road.png', description: null, author: null, adult: false,
      picture: { key: 'k1', width: 1, height: 1 },
      media: { mime: 'image/png', width: 1, height: 1, size: PNG.length },
    })
    expect(r.calls).toHaveLength(1)
  })

  it('copes with a file name that does not decode', async () => {
    const url = 'https://img.example/%E0%A4%A.png'
    expect((await run(url, { [url]: image })).preview?.title).toBe('%E0%A4%A.png')
  })

  it('a picture that cannot be kept is nothing', async () => {
    const url = 'https://img.example/a.svg'
    const r = await run(url, { [url]: { type: 'image/svg+xml', body: '<svg/>' } }, { savePicture: async () => null })
    expect(r.result).toEqual({ state: 'nothing' })
  })

  it('describes a video file from its first bytes', async () => {
    const url = 'https://v.example/clip.mp4'
    const r = await run(url, { [url]: { type: 'video/webm', body: MP4, length: 12345 } })
    expect(r.preview).toEqual({
      kind: 'video', site: 'v.example', title: 'clip.mp4', description: null, author: null, adult: false,
      picture: null, media: { mime: 'video/mp4', width: null, height: null, size: 12345 },
    })
  })

  it('does not believe a video type on something else', async () => {
    const url = 'https://v.example/clip.mp4'
    expect((await run(url, { [url]: { type: 'video/mp4', body: '<html>' } })).result).toEqual({ state: 'nothing' })
  })
})

describe('resolveLink: links that end on YouTube or Steam', () => {
  const SHORT = 'https://go.example/x'

  it('becomes a YouTube card', async () => {
    const r = await run(SHORT, { [SHORT]: page('', { final: `${WATCH}&t=7` }), [OEMBED]: youtubeAnswer })
    expect(r.preview).toMatchObject({ kind: 'youtube', youtube: { start: 7, playable: true } })
  })

  it('becomes a Steam card', async () => {
    const r = await run(SHORT, { [SHORT]: page('', { final: STORE }), [DETAILS]: steamAnswer })
    expect(r.preview?.kind).toBe('steam')
  })

  it('takes over once, using the page already read when refused', async () => {
    const r = await run(SHORT, {
      [SHORT]: page('<title>Lanternwake - YouTube</title>', { final: WATCH }),
      [OEMBED]: { fail: 'status', status: 401 },
    })
    expect(r.preview).toMatchObject({ kind: 'youtube', title: 'Lanternwake', youtube: { playable: false } })
    expect(r.urls().filter(u => u === SHORT || u === WATCH)).toEqual([SHORT])
  })
})

describe('resolveLink: known sites only', () => {
  it.each(['https://blog.example/', 'https://youtube.com.evil.example/', 'https://evilsteampowered.com/'])(
    'makes no request for %s', async url => {
      const r = await run(url, {}, { knownOnly: true })
      expect(r.result).toEqual({ state: 'nothing' })
      expect(r.calls).toHaveLength(0)
    })

  it('holds every request to the list, pictures and redirects too', async () => {
    const r = await run(STORE, {
      [DETAILS]: json({ 4242: { success: true, data: { name: 'N', header_image: 'https://evil.example/a.png' } } }),
      'https://evil.example/a.png': image,
    }, { knownOnly: true })
    expect(r.preview?.picture).toBeNull()
    expect(r.calls.every(c => typeof c.req.allowHost === 'function')).toBe(true)
    const allow = r.calls[0].req.allowHost!
    for (const h of ['youtube.com', 'i.ytimg.com', 'youtu.be', 'store.steampowered.com', 's.team',
      'steamcommunity.com', 'shared.steamstatic.com', 'a.steamusercontent.com']) expect(allow(h)).toBe(true)
    for (const h of ['evil.example', 'notyoutube.com', 'youtube.com.evil.example']) expect(allow(h)).toBe(false)
  })

  it('still describes a youtube-nocookie link', async () => {
    const r = await run(`https://www.youtube-nocookie.com/embed/${ID}`, { [OEMBED]: youtubeAnswer }, { knownOnly: true })
    expect(r.preview?.kind).toBe('youtube')
  })

  it('puts no limit on hosts otherwise', async () => {
    const r = await run('https://blog.example/', {})
    expect(r.calls[0].req.allowHost).toBeUndefined()
  })
})

describe('resolveLink: failures', () => {
  const LINK = 'https://blog.example/'
  it.each([
    [{ fail: 'status', status: 403 }, 'nothing'], [{ fail: 'status', status: 404 }, 'nothing'],
    [{ fail: 'type' }, 'nothing'], [{ fail: 'encoding' }, 'nothing'], [{ fail: 'too-big' }, 'nothing'],
    [{ fail: 'blocked' }, 'nothing'], [{ fail: 'url' }, 'nothing'],
    [{ fail: 'dns' }, 'failed'], [{ fail: 'unreachable' }, 'failed'], [{ fail: 'timeout' }, 'failed'],
    [{ fail: 'redirects' }, 'failed'], [{ fail: 'status', status: 500 }, 'failed'], [{ fail: 'status', status: 429 }, 'failed'],
  ] as [Answer, string][])('%o is %s', async (answer, state) => {
    expect((await run(LINK, { [LINK]: answer })).result).toEqual({ state })
  })

  it('never throws', async () => {
    const r = await resolveLink(LINK, {
      fetch: () => { throw new Error('boom') }, savePicture: async () => null, steamCountry: 'us', knownOnly: false,
    })
    expect(r).toEqual({ state: 'failed' })
    expect((await run('not a url', {})).result).toEqual({ state: 'nothing' })
  })
})

describe('resolveLink: YouTube out of reach', () => {
  it.each<FetchFail>(['dns', 'unreachable', 'timeout', 'blocked'])('%s on a YouTube link says unreachable', async fail => {
    expect((await run(WATCH, { [OEMBED]: { fail } })).result).toEqual({ state: 'failed', unreachable: true })
  })

  it.each<[number, string]>([[404, 'nothing'], [429, 'failed'], [500, 'failed']])('an answer of %d is not that', async (status, state) => {
    expect((await run(WATCH, { [OEMBED]: { fail: 'status', status } })).result).toEqual({ state })
  })

  it('nor is a refusal to describe followed by a page out of reach', async () => {
    const r = await run(WATCH, { [OEMBED]: { fail: 'status', status: 401 }, [WATCH]: { fail: 'timeout' } })
    expect(r.urls()).toEqual([OEMBED, WATCH])
    expect(r.result).toEqual({ state: 'failed' })
  })

  it.each<[FetchFail, string]>([['dns', 'failed'], ['unreachable', 'failed'], ['timeout', 'failed'], ['blocked', 'nothing']])(
    'a link of another site that leads to YouTube never says it (%s)', async (fail, state) => {
      const short = 'https://short.example/a'
      const r = await run(short, { [short]: page('', { final: WATCH }), [OEMBED]: { fail } })
      expect(r.urls()).toEqual([short, OEMBED])
      expect(r.result).toEqual({ state })
    })

  it.each<FetchFail>(['dns', 'unreachable', 'timeout'])('Steam never says it (%s)', async fail => {
    expect((await run(STORE, { [DETAILS]: { fail } })).result).toEqual({ state: 'failed' })
  })
})
