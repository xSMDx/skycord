/**
 * The app's own question to YouTube. `get` is made up in every case, so nothing
 * here reaches the internet.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { lookUpYouTube } from '../youtubeLookup'

const ID = 'dQw4w9WgXcQ'
const video = { videoId: ID, listId: null }
const list = { videoId: null, listId: 'PL123_-abc' }
const pic = (name: string) => `https://i.ytimg.com/vi/${ID}/${name}.jpg`
const oembed = (page: string) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`
const ASK = oembed(`https://www.youtube.com/watch?v=${ID}`)

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const bytes = (n: number, status = 200) => new Response(new Uint8Array(n), { status })
const facts = { title: 'A song', author_name: 'A singer' }
const hang = () => new Promise<Response>(() => {})

/** Answers by address; anything unnamed is a 404 with a body, as YouTube's picture host does. */
const fake = (answers: Record<string, () => Response | Promise<Response>>) =>
  vi.fn(async (url: any, _init?: RequestInit) => (answers[String(url)] ?? (() => bytes(5, 404)))())
const asked = (get: ReturnType<typeof fake>) => get.mock.calls.map(c => String(c[0]))

afterEach(() => vi.useRealTimers())

describe('lookUpYouTube', () => {
  it('asks about a video and takes its picture, with no cookies and no referrer', async () => {
    const get = fake({ [ASK]: () => json(facts), [pic('hq720')]: () => bytes(3) })
    const found = await lookUpYouTube(video, 100, get)
    expect(found).toEqual({ title: 'A song', author: 'A singer', picture: expect.any(ArrayBuffer) })
    expect(found!.picture!.byteLength).toBe(3)
    expect(asked(get)).toEqual([ASK, pic('hq720')])
    for (const [, init] of get.mock.calls) {
      expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
      expect(init!.signal).toBeInstanceOf(AbortSignal)
    }
  })

  it('asks about a playlist by its own address', async () => {
    const get = fake({ [oembed('https://www.youtube.com/playlist?list=PL123_-abc')]: () => json(facts) })
    expect(await lookUpYouTube(list, 100, get)).toMatchObject({ title: 'A song', picture: null })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it.each([
    { videoId: 'short', listId: null }, { videoId: `${ID}x`, listId: null }, { videoId: 'a/b?c=d&e=f', listId: null },
    { videoId: 12345678901, listId: null }, { videoId: null, listId: null }, { videoId: null, listId: 'x' },
    { videoId: null, listId: 'a&b' }, { videoId: null, listId: 'x'.repeat(65) }, {},
  ])('makes no request for %j', async link => {
    const get = fake({})
    expect(await lookUpYouTube(link as any, 100, get)).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('stops at once when it is dropped, and asks for nothing more', async () => {
    vi.useFakeTimers()
    const drop = new AbortController()
    const get = fake({ [ASK]: () => json(facts), [pic('hq720')]: hang })
    const done = vi.fn()
    void lookUpYouTube(video, 100, get, drop.signal).then(done)
    await vi.advanceTimersByTimeAsync(10)
    expect(asked(get)).toEqual([ASK, pic('hq720')])
    drop.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toHaveBeenCalledExactlyOnceWith(null)
    expect(get.mock.calls[1][1]!.signal!.aborted).toBe(true)
    expect(get).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(await lookUpYouTube(video, 100, get, drop.signal)).toBeNull()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403, 404])('gives nothing for a %i and asks for no picture', async status => {
    const get = fake({ [ASK]: () => json(facts, status) })
    expect(await lookUpYouTube(video, 100, get)).toBeNull()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { title: 7 }, { title: '' }, null, 'x'])('gives nothing for the answer %j', async body => {
    const get = fake({ [ASK]: () => json(body) })
    expect(await lookUpYouTube(video, 100, get)).toBeNull()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('has no author when the answer names none', async () => {
    const get = fake({ [ASK]: () => json({ title: 'A song', author_name: 4 }) })
    expect(await lookUpYouTube(video, 100, get)).toEqual({ title: 'A song', author: null, picture: null })
  })

  it('tries the pictures in order, passing over missing, empty and too large ones', async () => {
    const get = fake({
      [ASK]: () => json(facts),
      [pic('maxresdefault')]: () => bytes(101),
      [pic('mqdefault')]: () => bytes(0),
      [pic('hqdefault')]: () => bytes(100),
    })
    expect((await lookUpYouTube(video, 100, get))!.picture!.byteLength).toBe(100)
    expect(asked(get)).toEqual([ASK, pic('hq720'), pic('maxresdefault'), pic('mqdefault'), pic('hqdefault')])
  })

  it('gives the facts without a picture when none will do', async () => {
    const get = fake({ [ASK]: () => json(facts) })
    expect(await lookUpYouTube(video, 100, get)).toEqual({ title: 'A song', author: 'A singer', picture: null })
    expect(get).toHaveBeenCalledTimes(5)
  })

  it.each(['https://i.ytimg.com/vi/a/b.jpg', 'https://ytimg.com/b.jpg'])('takes the list picture at %s', async url => {
    const get = fake({
      [oembed('https://www.youtube.com/playlist?list=PL123_-abc')]: () => json({ ...facts, thumbnail_url: url }),
      [url]: () => bytes(3),
    })
    expect((await lookUpYouTube(list, 100, get))!.picture!.byteLength).toBe(3)
  })

  it.each([
    'http://i.ytimg.com/b.jpg', 'https://ytimg.com.evil.example/b.jpg', 'https://evilytimg.com/b.jpg',
    'https://evil.example/ytimg.com/b.jpg', 'not an address', 5, undefined,
  ])('leaves the list picture at %s', async url => {
    const get = fake({ [oembed('https://www.youtube.com/playlist?list=PL123_-abc')]: () => json({ ...facts, thumbnail_url: url }) })
    expect(await lookUpYouTube(list, 100, get)).toMatchObject({ picture: null })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('counts a request that throws as a miss', async () => {
    const down = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await lookUpYouTube(video, 100, fake({ [ASK]: down }))).toBeNull()
    const get = fake({ [ASK]: () => json(facts), [pic('hq720')]: down, [pic('maxresdefault')]: () => bytes(3) })
    expect((await lookUpYouTube(video, 100, get))!.picture!.byteLength).toBe(3)
  })

  it('gives a request 5 seconds and then stops it', async () => {
    vi.useFakeTimers()
    const get = fake({ [ASK]: hang })
    const seen: unknown[] = []
    lookUpYouTube(video, 100, get).then(v => seen.push(v))
    await vi.advanceTimersByTimeAsync(4999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([null])
    expect(get.mock.calls[0][1]!.signal!.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('counts an answer whose body never ends as a miss', async () => {
    vi.useFakeTimers()
    const get = fake({ [ASK]: () => ({ ok: true, json: () => new Promise(() => {}) }) as unknown as Response })
    const seen: unknown[] = []
    lookUpYouTube(video, 100, get).then(v => seen.push(v))
    await vi.advanceTimersByTimeAsync(5000)
    expect(seen).toEqual([null])
  })

  it('gives one link 10 seconds in all, and keeps the title it has by then', async () => {
    vi.useFakeTimers()
    const get = fake({
      [ASK]: () => json(facts),
      [pic('hq720')]: hang, [pic('maxresdefault')]: hang, [pic('mqdefault')]: hang, [pic('hqdefault')]: hang,
    })
    const seen: unknown[] = []
    lookUpYouTube(video, 100, get).then(v => seen.push(v))
    await vi.advanceTimersByTimeAsync(9999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([{ title: 'A song', author: 'A singer', picture: null }])
    expect(asked(get)).toEqual([ASK, pic('hq720'), pic('maxresdefault')])
    expect(vi.getTimerCount()).toBe(0)
  })
})
