/**
 * GIF links: which answers count as a moving picture, what the two GIF sites
 * get, and that a GIF refused for one member's picture share is not remembered
 * as nothing for everyone.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../config/env'
import { Message } from '../models/Message'
import { gifTitle, isAnimated, isGifPage } from '../previews/gifs'
import { onMessageSaved } from '../previews/hook'
import * as pictures from '../previews/pictures'
import { resolveLink, type ResolveDeps } from '../previews/resolve'
import { fetchPublic } from '../previews/safeFetch'
import { startPreviews } from '../previews/service'
import type { FetchRequest, Fetcher } from '../previews/types'
import { Friendship } from '../models/Friendship'
import { app, auth, connectDb, disconnectDb, register, resetDb, type TestUser } from './helpers'

// Nothing here may leave the machine, whatever startPreviews() wires up.
vi.mock('../previews/safeFetch', () => ({
  fetchPublic: vi.fn(async () => ({ ok: false, reason: 'blocked' })),
}))

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
/** A WebP header with a `VP8X` chunk; bit 0x02 of its flags says it moves. */
const webp = (flags: number): Buffer => {
  const b = Buffer.alloc(30)
  b.write('RIFF', 0); b.writeUInt32LE(22, 4); b.write('WEBPVP8X', 8); b.writeUInt32LE(10, 16); b[20] = flags
  return b
}

interface Answer { type?: string; body?: Buffer | string; final?: string }

const fake = (table: Record<string, Answer>) => {
  const calls: { url: string; req: FetchRequest }[] = []
  const fetch: Fetcher = async (url, req) => {
    calls.push({ url, req })
    const a = table[url]
    if (!a) return { ok: false, reason: 'status', status: 404 }
    const final = a.final ?? url
    for (const u of [url, final]) {
      if (req.allowHost && !req.allowHost(new URL(u).hostname)) return { ok: false, reason: 'blocked' }
    }
    const type = a.type ?? 'text/html'
    if (!req.rule(type)) return { ok: false, reason: 'type' }
    const body = Buffer.from(a.body ?? '')
    return { ok: true, url: final, type, charset: null, length: body.length, body, complete: true }
  }
  return { fetch, calls }
}

const run = async (url: string, table: Record<string, Answer>, over: Partial<ResolveDeps> = {}) => {
  const f = fake(table)
  const result = await resolveLink(url, {
    fetch: f.fetch, savePicture: async () => ({ key: 'k1', width: 3, height: 2 }),
    steamCountry: 'us', knownOnly: false, ...over,
  })
  return { result, preview: result.state === 'found' ? result.preview : null, ...f }
}

const og = (name: string, value: string) => `<meta property="og:${name}" content="${value}">`
const page = (title: string, image?: string): Answer => ({
  body: `<head>${og('title', title)}${og('description', 'Words')}${image ? og('image', image) : ''}</head>`,
})
const TENOR = 'https://tenor.com/view/wave-42'
const MEDIA = 'https://media1.tenor.com/m/wave.gif'
const TITLE = 'Wave Hello GIF - Wave Hello - Discover &amp; Share GIFs'

describe('isAnimated', () => {
  it('is any GIF, or a WebP that says it is animated', () => {
    expect(isAnimated(GIF)).toBe(true)
    expect(isAnimated(webp(0x02))).toBe(true)
    expect(isAnimated(webp(0x12))).toBe(true)
    expect(isAnimated(webp(0x10))).toBe(false)
    expect(isAnimated(PNG)).toBe(false)
    expect(isAnimated(webp(0x02).subarray(0, 20))).toBe(false)
    expect(isAnimated(Buffer.alloc(0))).toBe(false)
  })
})

describe('isGifPage', () => {
  it.each([
    'https://tenor.com/view/x', 'https://www.tenor.com/view/x', 'https://giphy.com/gifs/x',
    'https://giphy.com/stickers/x', 'https://giphy.com/clips/x',
  ])('%s is one', url => expect(isGifPage(new URL(url))).toBe(true))

  it.each([
    'https://tenor.com/', 'https://tenor.com.evil.example/view/x', 'https://nottenor.com/view/x',
    'https://giphy.com/search/x', 'https://blog.example/gifs/x',
  ])('%s is not', url => expect(isGifPage(new URL(url))).toBe(false))
})

describe('gifTitle', () => {
  it('cuts what the site adds to every title', () => {
    expect(gifTitle('Wave GIF - Discover & Share GIFs')).toBe('Wave GIF')
    expect(gifTitle('Wave GIF - Find & Share on GIPHY | more')).toBe('Wave GIF')
    expect(gifTitle('Wave - GIF')).toBe('Wave - GIF')
  })
})

describe('resolveLink: linked pictures', () => {
  const file = (body: Buffer, type: string, name: string) =>
    run(`https://img.example/${name}`, { [`https://img.example/${name}`]: { type, body } })

  it('a GIF is a gif with its media', async () => {
    const r = await file(GIF, 'image/gif', 'wave.gif')
    expect(r.preview).toEqual({
      kind: 'gif', site: 'img.example', title: 'wave.gif', description: null, author: null, adult: false,
      picture: { key: 'k1', width: 3, height: 2 },
      media: { mime: 'image/gif', width: 3, height: 2, size: GIF.length },
    })
  })

  it('a still picture stays an image, with media from its bytes', async () => {
    const r = await file(PNG, 'image/jpeg', 'a.png')
    expect(r.preview).toMatchObject({ kind: 'image', media: { mime: 'image/png', width: 3, height: 2, size: PNG.length } })
  })

  it('a WebP is what its header says', async () => {
    expect((await file(webp(0x02), 'image/webp', 'a.webp')).preview?.kind).toBe('gif')
    expect((await file(webp(0), 'image/webp', 'a.webp')).preview?.kind).toBe('image')
  })
})

describe('resolveLink: GIF sites', () => {
  it('a Tenor page is its GIF', async () => {
    const r = await run(TENOR, { [TENOR]: page(TITLE, MEDIA), [MEDIA]: { type: 'image/gif', body: GIF } })
    expect(r.preview).toEqual({
      kind: 'gif', site: 'Tenor', title: 'Wave Hello GIF - Wave Hello', description: null, author: null, adult: false,
      picture: { key: 'k1', width: 3, height: 2 },
      media: { mime: 'image/gif', width: 3, height: 2, size: GIF.length },
    })
    expect(r.calls[1].req.rule('image/gif')).toEqual({ maxBytes: 8 * 1024 * 1024, over: 'fail' })
    expect(r.calls[1].req.rule('text/html')).toBeNull()
  })

  it('other page pictures stay at 4 MB', async () => {
    const url = 'https://blog.example/p'
    const r = await run(url, { [url]: page('Post', '/a.gif') })
    expect(r.calls[1].req.rule('image/gif')).toEqual({ maxBytes: 4 * 1024 * 1024, over: 'fail' })
  })

  it('names Giphy', async () => {
    const url = 'https://giphy.com/gifs/wave-42'
    const r = await run(url, { [url]: page('Wave - Find &amp; Share on GIPHY', MEDIA), [MEDIA]: { type: 'image/gif', body: GIF } })
    expect(r.preview).toMatchObject({ kind: 'gif', site: 'GIPHY', title: 'Wave' })
  })

  it.each([TENOR, 'https://giphy.com/gifs/wave-42'])('%s without a picture that can be kept is nothing', async url => {
    const table = { [url]: page(TITLE, MEDIA), [MEDIA]: { type: 'image/gif', body: GIF } }
    expect((await run(url, table, { savePicture: async () => null })).result).toEqual({ state: 'nothing' })
    expect((await run(url, { [url]: page(TITLE, MEDIA) })).result).toEqual({ state: 'nothing' })
    expect((await run(url, { [url]: page(TITLE) })).result).toEqual({ state: 'nothing' })
  })

  it('a still picture leaves the ordinary page card', async () => {
    const r = await run(TENOR, { [TENOR]: page('Wave', MEDIA), [MEDIA]: { type: 'image/png', body: PNG } })
    expect(r.preview).toMatchObject({ kind: 'page', title: 'Wave', description: 'Words', picture: { key: 'k1' } })
    expect(r.preview).not.toHaveProperty('media')
  })

  it.each(['https://tenor.com/', 'https://tenor.com.evil.example/view/x'])('%s is an ordinary page', async url => {
    const r = await run(url, { [url]: page('Wave', MEDIA), [MEDIA]: { type: 'image/gif', body: GIF } })
    expect(r.preview).toMatchObject({ kind: 'page', description: 'Words' })
  })

  it('is fetched when only known sites are, its media host too, another host not', async () => {
    const r = await run(TENOR, { [TENOR]: page(TITLE, MEDIA), [MEDIA]: { type: 'image/gif', body: GIF } }, { knownOnly: true })
    expect(r.preview?.kind).toBe('gif')
    const allow = r.calls[0].req.allowHost!
    for (const h of ['tenor.com', 'media1.tenor.com', 'giphy.com', 'media.giphy.com']) expect(allow(h)).toBe(true)
    for (const h of ['tenor.com.evil.example', 'nottenor.com', 'evil.example']) expect(allow(h)).toBe(false)
    const away = await run(TENOR, { [TENOR]: page(TITLE, 'https://evil.example/a.gif') }, { knownOnly: true })
    expect(away.result).toEqual({ state: 'nothing' })
  })
})

describe('a GIF refused for one member\'s picture share', () => {
  beforeAll(connectDb)
  afterAll(async () => { onMessageSaved(null); await disconnectDb() })
  beforeEach(resetDb)

  it('is still fetched for the next member', async () => {
    const before = { mode: config.previews.mode, storage: config.previews.storageBytes }
    const previews = config.previews as { mode: string; storageBytes: number }
    previews.mode = 'on'
    previews.storageBytes = 10 * 1024 * 1024
    vi.mocked(fetchPublic).mockImplementation(async url => {
      const picture = url === MEDIA
      return {
        ok: true, url, type: picture ? 'image/gif' : 'text/html', charset: null, length: null,
        body: picture ? GIF : Buffer.from(page(TITLE, MEDIA).body as string), complete: true,
      }
    })
    try {
      const service = startPreviews()
      const a = await register(), b = await register()
      await Friendship.create({ requester: a.id, receiver: b.id, status: 'accepted' })
      // Two of these are the whole 8 MB share.
      const half = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024 - PNG.length)])
      for (let i = 0; i < 2; i++) expect(await pictures.savePicture(half, a.id)).not.toBeNull()
      const sendAs = async (from: TestUser, to: TestUser) => {
        const sent = await app().post(`/messages/dm/${to.id}`).set(auth(from)).send({ content: TENOR }).expect(201)
        await service.idle()
        return (await Message.findById(sent.body.message._id).lean())!.previews
      }
      expect(await sendAs(a, b)).toEqual([])
      expect(await sendAs(b, a)).toMatchObject([{ kind: 'gif', site: 'Tenor' }])
    } finally {
      previews.mode = before.mode
      previews.storageBytes = before.storage
    }
  })
})

describe('a link that names a picture', () => {
  it('asks for the picture before a page about it', async () => {
    for (const name of ['a.gif', 'b.WebP', 'c.jpeg', 'd.png']) {
      const { calls } = await run(`https://pics.example/${name}?x=1`, {})
      expect(calls[0].req.accept).toMatch(/^image\/\*,/)
    }
    // One that only mentions the word is a page like any other.
    for (const path of ['', 'gif', 'a.gif/about', 'a.html?f=b.gif']) {
      const { calls } = await run(`https://pics.example/${path}`, {})
      expect(calls[0].req.accept).toMatch(/^text\/html/)
    }
  })
})
