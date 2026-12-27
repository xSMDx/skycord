import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { connectDb, disconnectDb, resetDb } from './helpers'
import { Message } from '../models/Message'
import { onMessageSaved } from '../previews/hook'
import { createPreviewService, removePreview, type ServiceDeps } from '../previews/service'
import type { PosterAnswer } from '../previews/poster'
import type { ResolveResult } from '../previews/resolve'
import type { LinkPreview, ResolvedPreview } from '../previews/types'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)
afterEach(() => { onMessageSaved(null); vi.restoreAllMocks() })

const card = (title: string, over: Partial<ResolvedPreview> = {}): ResolveResult => ({
  state: 'found',
  preview: { kind: 'page', site: 's', title, description: null, author: null, picture: null, adult: false, ...over },
})

const link = (n: number | string) => `https://a.example/${n}`

/** A resolve whose answers are given by hand. */
const byHand = () => {
  const waiting = new Map<string, (r: ResolveResult) => void>()
  const resolve = vi.fn((url: string) => new Promise<ResolveResult>(done => { waiting.set(url, done) }))
  const called = async (url: string) => { await vi.waitFor(() => expect(waiting.has(url)).toBe(true)) }
  const answer = async (url: string, result = card(url)) => { await called(url); waiting.get(url)!(result); waiting.delete(url) }
  return { resolve, waiting, called, answer }
}

const start = (over: Partial<ServiceDeps> = {}) => {
  const sent: { id: string; previews: LinkPreview[]; at: number }[] = []
  const resolve = vi.fn(async (url: string) => card(url))
  const clock = { now: 1_000_000 }
  const service = createPreviewService({
    resolve,
    send: (msg, previews) => { sent.push({ id: msg._id.toString(), previews, at: performance.now() }) },
    ownHosts: ['chat.example'],
    waitMs: 0,
    now: () => clock.now,
    ...over,
  })
  onMessageSaved(service.saved)
  return { service, sent, resolve, clock }
}

const post = (content: string, authorId = new Types.ObjectId()) =>
  Message.create({ conversationId: 'g1', kind: 'group', authorId, authorName: 'n', content })

const stored = async (id: unknown) => (await Message.findById(id).select('+previewsRemoved').lean())!
const urls = (list: readonly LinkPreview[]) => list.map(p => p.url)

const edit = async (id: unknown, content: string) => {
  const doc = (await Message.findById(id))!
  doc.content = content
  doc.edited = true
  await doc.save()
}

describe('a new message', () => {
  it('gets its preview written and sent once', async () => {
    const { service, sent, resolve } = start()
    const msg = await post(`see ${link(1)}`)
    await service.idle()
    const m = await stored(msg._id)
    expect(m.previews).toHaveLength(1)
    expect(m.previews[0]).toMatchObject({ url: link(1), title: link(1), kind: 'page', picture: null })
    expect(m.previews[0].id).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(m.previews[0]).not.toHaveProperty('youtube')
    expect(m.previews[0]).not.toHaveProperty('steam')
    expect(m.previews[0]).not.toHaveProperty('media')
    expect(m.has).toEqual(['link', 'embed'])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ id: msg._id.toString(), previews: [{ id: m.previews[0].id, url: link(1) }] })
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('does not look like an edit afterwards', async () => {
    const { service } = start()
    const msg = await post(link(1))
    await service.idle()
    const m = await stored(msg._id)
    expect(m.updatedAt).toEqual(msg.updatedAt)
    expect(m.edited).toBe(false)
  })

  it('keeps everything a preview can carry, dates as dates', async () => {
    const at = new Date('2030-01-02T03:04:05Z')
    const full = card('$content', {
      kind: 'steam', picture: { key: 'k', width: 2, height: 3 },
      steam: {
        appId: 1, type: 'game', free: false, ageLimit: 0, platforms: ['linux'],
        price: { now: '$1', before: null, discount: 0, at }, release: { soon: false, date: null },
      },
    })
    const { service } = start({ resolve: async () => full })
    const msg = await post(link(1))
    await service.idle()
    const m = await stored(msg._id)
    expect(m.previews[0]).toEqual({ ...(full as { preview: ResolvedPreview }).preview, id: m.previews[0].id, url: link(1) })
    expect(m.previews[0].steam!.price!.at).toBeInstanceOf(Date)
    // And it survives a read as a document and another save.
    const doc = (await Message.findById(msg._id))!
    doc.pinned = true
    await doc.save()
    expect((await stored(msg._id)).previews[0]).toEqual(m.previews[0])
    expect(doc.toJSON().previews[0]).toMatchObject({ picture: { url: '/messages/previews/k' } })
    expect(doc.toJSON().previews[0]).not.toHaveProperty('youtube')
  })

  it('with no link costs no database call', async () => {
    const { service, resolve } = start()
    const spy = vi.spyOn(Message, 'findOneAndUpdate')
    const read = vi.spyOn(Message, 'findById')
    await post('just words, `https://a.example/code` and https://chat.example/x')
    await service.idle()
    expect(spy).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('gets at most four, in the order written, whichever answers first', async () => {
    const hand = byHand()
    const { service, sent } = start({ resolve: hand.resolve })
    const msg = await post([1, 2, 3, 4, 5].map(link).join(' '))
    for (const n of [4, 3, 2, 1]) await hand.answer(link(n))
    await service.idle()
    expect(urls((await stored(msg._id)).previews)).toEqual([1, 2, 3, 4].map(link))
    expect(sent).toHaveLength(1)
    expect(hand.resolve).toHaveBeenCalledTimes(4)
  })

  it('a system message and a pin start nothing', async () => {
    const { service, resolve } = start()
    await Message.create({ conversationId: 'g1', kind: 'system', authorId: new Types.ObjectId(), authorName: 'n', content: link(1) })
    await service.idle()
    expect(resolve).not.toHaveBeenCalled()

    const msg = await post(link(2))
    await service.idle()
    const saved = vi.spyOn(service, 'saved')
    onMessageSaved(saved as never)
    msg.pinned = true
    await msg.save()
    msg.reactions.push({ emoji: 'x', userIds: [] })
    await msg.save()
    expect(saved).not.toHaveBeenCalled()
  })

  it('stays plain when resolving rejects', async () => {
    const { service, sent } = start({ resolve: async () => { throw new Error('boom') } })
    const msg = await post(link(1))
    await service.idle()
    expect((await stored(msg._id)).previews).toEqual([])
    expect(sent).toEqual([])
  })

  it('waits 300 ms before the first event', async () => {
    const { service, sent } = start({ waitMs: undefined })
    const before = performance.now()
    await post(link(1))
    await service.idle()
    expect(sent[0].at - before).toBeGreaterThanOrEqual(300)
  })
})

describe('the cache and the limits', () => {
  it('asks once for the same link in two messages at the same time', async () => {
    const hand = byHand()
    const { service, sent } = start({ resolve: hand.resolve })
    await post(`${link(1)}#a`)
    await post(`${link(1)}#b`)
    await hand.answer(`${link(1)}#a`)
    await service.idle()
    expect(hand.resolve).toHaveBeenCalledTimes(1)
    expect(sent.map(s => s.previews[0].url).sort()).toEqual([`${link(1)}#a`, `${link(1)}#b`])
    expect(sent[0].previews[0].id).not.toBe(sent[1].previews[0].id)
  })

  it.each([
    ['a page', link(1), card('t'), 6 * 60],
    ['a Steam game', 'https://store.steampowered.com/app/5', card('t'), 60],
    ['nothing', link(1), { state: 'nothing' } as ResolveResult, 30],
    ['a failure', link(1), { state: 'failed' } as ResolveResult, 5],
  ])('remembers %s for its time', async (_, url, result, minutes) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const resolve = vi.fn(async () => result)
    const { service, clock } = start({ resolve })
    await post(url); await service.idle()
    clock.now += minutes * 60_000 - 1000
    await post(url); await service.idle()
    expect(resolve).toHaveBeenCalledTimes(1)
    clock.now += 2000
    await post(url); await service.idle()
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('keeps 500 links, dropping the one unused longest', async () => {
    const { service, resolve, clock } = start()
    const ask = async (n: number) => { clock.now += 4000; await post(link(n)); await service.idle() }
    const author = new Types.ObjectId()
    for (let n = 0; n < 500; n++) { clock.now += 4000; await post(link(n), author); await service.idle() }
    await ask(0)
    await ask(500)
    expect(resolve).toHaveBeenCalledTimes(501)
    await ask(0)
    expect(resolve).toHaveBeenCalledTimes(501)
    await ask(1)
    expect(resolve).toHaveBeenCalledTimes(502)
  }, 60_000)

  it('drops a member’s 21st new link in a minute, not the cached ones', async () => {
    const { service, resolve, clock } = start()
    const author = new Types.ObjectId()
    for (let n = 0; n < 20; n++) await post(link(n), author)
    await service.idle()
    const late = await post(`${link(20)} ${link(0)}`, author)
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(20)
    expect(urls((await stored(late._id)).previews)).toEqual([link(0)])
    clock.now += 60_001
    await post(link(21), author)
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(21)
  })

  it('runs 4, lets 100 wait and drops the rest', async () => {
    const held: (() => void)[] = []
    const resolve = vi.fn((url: string) => new Promise<ResolveResult>(done => { held.push(() => done(card(url))) }))
    const { service } = start({ resolve })
    for (let m = 0; m < 26; m++) await post([0, 1, 2, 3].map(n => link(`${m}-${n}`)).join(' '))
    const last = await post(link('last'))
    await new Promise(r => setImmediate(r))
    expect(resolve).toHaveBeenCalledTimes(4)
    let done = false
    const idle = service.idle().then(() => { done = true })
    while (!done) {
      held.splice(0).forEach(release => release())
      await new Promise(r => setImmediate(r))
    }
    await idle
    expect(resolve).toHaveBeenCalledTimes(104)
    expect((await stored(last._id)).previews).toEqual([])
  })

  it('says once an hour that YouTube or Steam cannot be reached, and nothing about others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { service, clock } = start({ resolve: async () => ({ state: 'failed' }) })
    await post('https://youtu.be/aaaaaaaaaaa https://secret.example/x https://store.steampowered.com/app/5')
    await post('https://youtu.be/bbbbbbbbbbb')
    await service.idle()
    expect(warn.mock.calls.map(c => c.join(' ')).sort()).toEqual([
      '[previews] could not reach Steam; links to it stay plain.',
      '[previews] could not reach YouTube; links to it stay plain.',
    ])
    clock.now += 3_600_001
    await post('https://youtu.be/ccccccccccc')
    await service.idle()
    expect(warn).toHaveBeenCalledTimes(3)
  })
})

describe('edits, deletes and removals', () => {
  it('never shows the card of a link edited away while it loaded', async () => {
    const hand = byHand()
    const { service, sent } = start({ resolve: hand.resolve })
    const msg = await post(link(1))
    await hand.called(link(1))
    await edit(msg._id, link(2))
    await hand.answer(link(2))
    // The edit does not wait for the first link, which is still loading.
    await service.idle()
    await hand.answer(link(1))
    await service.idle()
    expect(urls((await stored(msg._id)).previews)).toEqual([link(2)])
    expect(sent.map(s => urls(s.previews))).toEqual([[link(2)]])
  })

  it('two quick edits leave only the last link', async () => {
    const hand = byHand()
    const { service, sent } = start({ resolve: hand.resolve })
    const msg = await post(link(1))
    await edit(msg._id, link(2))
    await edit(msg._id, link(3))
    await hand.answer(link(3))
    await service.idle()
    expect(sent.map(s => urls(s.previews))).toEqual([[link(3)]])
  })

  it('sends nothing for a message deleted while loading', async () => {
    const hand = byHand()
    const error = vi.spyOn(console, 'error')
    const { service, sent } = start({ resolve: hand.resolve })
    const msg = await post(link(1))
    await hand.called(link(1))
    await msg.deleteOne()
    await hand.answer(link(1))
    await service.idle()
    expect(sent).toEqual([])
    expect(error).not.toHaveBeenCalled()
  })

  it('keeps a removed preview removed, also while another link loads', async () => {
    const hand = byHand()
    const { service, sent } = start({ resolve: hand.resolve })
    const msg = await post(link(1))
    await hand.answer(link(1))
    await service.idle()
    await edit(msg._id, `${link(1)} ${link(2)}`)
    await hand.called(link(2))
    const { id } = (await stored(msg._id)).previews[0]
    const removed = await removePreview(msg._id.toString(), id)
    expect(removed!.previews).toEqual([])
    await hand.answer(link(2))
    await service.idle()
    const m = await stored(msg._id)
    expect(urls(m.previews)).toEqual([link(2)])
    expect(m.previewsRemoved).toEqual([link(1)])
    expect(urls(sent[sent.length - 1].previews)).toEqual([link(2)])

    await edit(msg._id, `again ${link(1)}`)
    await service.idle()
    expect((await stored(msg._id)).previews).toEqual([])
    expect(hand.resolve).toHaveBeenCalledTimes(2)
    // Gone from the text, so it may be asked for again if written back.
    await edit(msg._id, 'no links')
    await service.idle()
    expect((await stored(msg._id)).previewsRemoved).toEqual([])
  })

  it('refuses to remove what is not there', async () => {
    const msg = await post('words')
    expect(await removePreview(msg._id.toString(), 'nope')).toBeNull()
    expect(await removePreview(new Types.ObjectId().toString(), 'nope')).toBeNull()
  })

  it('an edit that keeps the link keeps the preview and says nothing', async () => {
    const { service, sent, resolve } = start()
    const msg = await post(link(1))
    await service.idle()
    const before = (await stored(msg._id)).previews[0]
    await edit(msg._id, `now with words ${link(1)}`)
    await service.idle()
    const m = await stored(msg._id)
    expect(m.previews).toEqual([before])
    expect(m.has).toEqual(['link', 'embed'])
    expect(sent).toHaveLength(1)
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('an edit that drops the link sends an empty list and takes embed away', async () => {
    const { service, sent } = start()
    const msg = await post(link(1))
    await service.idle()
    await edit(msg._id, 'no links')
    await service.idle()
    const m = await stored(msg._id)
    expect(m.previews).toEqual([])
    expect(m.has).toEqual([])
    expect(sent[1].previews).toEqual([])
  })

  it('removing the last preview takes embed away, but not from a card link', async () => {
    const { service } = start()
    const plain = await post(link(1))
    const invite = await post(`${link(1)} https://any.example/join/AbCdEf12`)
    await service.idle()
    for (const msg of [plain, invite]) {
      await removePreview(msg._id.toString(), (await stored(msg._id)).previews[0].id)
    }
    expect((await stored(plain._id)).has).toEqual(['link'])
    expect((await stored(invite._id)).has).toEqual(['link', 'embed'])
  })

  it('puts has right after a save from a copy older than the preview', async () => {
    const hand = byHand()
    const { service } = start({ resolve: hand.resolve })
    const msg = await post(link(1))
    await hand.called(link(1))
    const older = (await Message.findById(msg._id))!
    await hand.answer(link(1))
    await service.idle()
    onMessageSaved(null)
    older.content = `words ${link(1)} https://a.example/p.png`
    await older.save()
    // The save does not know of the preview: it leaves it, but not `embed`.
    let m = await stored(msg._id)
    expect(m.previews).toHaveLength(1)
    expect(m.has).toEqual(['link', 'image'])
    service.saved(older, 'edit')
    await hand.answer('https://a.example/p.png', { state: 'nothing' })
    await service.idle()
    m = await stored(msg._id)
    expect(m.previews).toHaveLength(1)
    expect(m.has).toEqual(['link', 'image', 'embed'])
  })
})

describe('a cached card whose picture may be gone', () => {
  const pictured = (key: string) => card('t', { picture: { key, width: 1, height: 1 } })
  /** A new picture key for every fetch. */
  const numbered = () => {
    let n = 0
    return vi.fn(async (_url: string, _author: string) => pictured(`k${++n}`))
  }
  const keyOf = async (id: unknown) => (await stored(id)).previews[0].picture?.key

  it('is fetched again when the picture is gone', async () => {
    const resolve = numbered()
    const keepPicture = vi.fn(async (_key: string) => false)
    const { service } = start({ resolve, keepPicture })
    const first = await post(link(1))
    await service.idle()
    const second = await post(link(1))
    await service.idle()
    expect(keepPicture.mock.calls).toEqual([['k1']])
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(await keyOf(first._id)).toBe('k1')
    expect(await keyOf(second._id)).toBe('k2')
  })

  it('is used as it is while the picture is there', async () => {
    const resolve = numbered()
    const keepPicture = vi.fn(async (_key: string) => true)
    const { service } = start({ resolve, keepPicture })
    await post(link(1))
    await service.idle()
    const second = await post(link(1))
    await service.idle()
    expect(keepPicture.mock.calls).toEqual([['k1']])
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(await keyOf(second._id)).toBe('k1')
  })

  it('asks nothing for a card without a picture', async () => {
    const keepPicture = vi.fn(async (_key: string) => false)
    const { service, resolve } = start({ keepPicture })
    await post(link(1))
    await service.idle()
    await post(link(1))
    await service.idle()
    expect(keepPicture).not.toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('is fetched once when two messages find it gone at the same time', async () => {
    const resolve = numbered()
    const held: (() => void)[] = []
    const keepPicture = vi.fn((key: string) => key === 'k1'
      ? new Promise<boolean>(done => { held.push(() => done(false)) })
      : Promise.resolve(true))
    const { service } = start({ resolve, keepPicture })
    await post(link(1))
    await service.idle()
    const a = await post(link(1))
    const b = await post(link(1))
    await vi.waitFor(() => expect(held).toHaveLength(2))
    // The second answer comes only after the fetch the first one caused is over.
    held[0]()
    await vi.waitFor(async () => expect((await stored(a._id)).previews.length + (await stored(b._id)).previews.length).toBe(1))
    held[1]()
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(2)
    expect([await keyOf(a._id), await keyOf(b._id)]).toEqual(['k2', 'k2'])
  })

  it('joins the fetch already running for a gone picture', async () => {
    const hand = byHand()
    const held: (() => void)[] = []
    const keepPicture = vi.fn(() => new Promise<boolean>(done => { held.push(() => done(false)) }))
    const { service } = start({ resolve: hand.resolve, keepPicture })
    await post(link(1))
    await hand.answer(link(1), pictured('k1'))
    await service.idle()
    const a = await post(link(1))
    const b = await post(link(1))
    await vi.waitFor(() => expect(held).toHaveLength(2))
    held.forEach(release => release())
    await hand.answer(link(1), pictured('k2'))
    await service.idle()
    expect(hand.resolve).toHaveBeenCalledTimes(2)
    expect([await keyOf(a._id), await keyOf(b._id)]).toEqual(['k2', 'k2'])
  })

  it('stays plain when the picture cannot be asked about', async () => {
    const resolve = numbered()
    const { service } = start({ resolve, keepPicture: async () => { throw new Error('down') } })
    await post(link(1))
    await service.idle()
    const second = await post(`${link(1)} ${link(2)}`)
    await service.idle()
    expect(urls((await stored(second._id)).previews)).toEqual([link(2)])
  })

  it('tells resolve who posted the link', async () => {
    const resolve = numbered()
    const { service } = start({ resolve })
    const author = new Types.ObjectId()
    await post(link(1), author)
    await service.idle()
    expect(resolve.mock.calls).toEqual([[link(1), author.toString()]])
  })
})

describe('a card that is not to be remembered', () => {
  it.each<[string, ResolveResult]>([
    ['a card without its picture', card('bare')],
    ['nothing', { state: 'nothing' }],
  ])('%s: serves those waiting and is asked again for the next message', async (_, first) => {
    const resolve = vi.fn<ServiceDeps['resolve']>(async () => card('full'))
    resolve.mockResolvedValueOnce({ ...first, remember: false })
    const { service, sent } = start({ resolve })
    const a = await post(link(1))
    await service.idle()
    expect((await stored(a._id)).previews.map(p => p.title)).toEqual(first.state === 'found' ? ['bare'] : [])
    const b = await post(link(1))
    await service.idle()
    expect((await stored(b._id)).previews.map(p => p.title)).toEqual(['full'])
    await post(link(1))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(JSON.stringify([sent, await stored(a._id)])).not.toContain('remember')
  })

  it('serves every message that joined the fetch', async () => {
    const hand = byHand()
    const { service } = start({ resolve: hand.resolve })
    const a = await post(link(1))
    const b = await post(link(1))
    await hand.answer(link(1), { ...card('bare'), remember: false } as ResolveResult)
    await service.idle()
    for (const msg of [a, b]) expect((await stored(msg._id)).previews.map(p => p.title)).toEqual(['bare'])
    expect(hand.resolve).toHaveBeenCalledTimes(1)
  })
})

describe('when YouTube cannot be reached', () => {
  const yt = (n: number | string) => `https://youtu.be/${String(n).padStart(11, 'v')}`
  const OUT: ResolveResult = { state: 'failed', unreachable: true }
  const MIN = 60_000
  const answer = (title: string, picture: Buffer | null = null): PosterAnswer => ({ title, author: 'ch', picture })
  type Poster = NonNullable<ServiceDeps['poster']>
  type Answers = (PosterAnswer | null)[] | null

  /** YouTube is out of reach, everything else answers. Every question is answered at once. */
  const setup = (over: Partial<ServiceDeps> = {}) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const resolve = vi.fn(async (url: string): Promise<ResolveResult> => (url.includes('youtu') ? OUT : card(url)))
    const ask = vi.fn<Poster['ask']>(async (msg, links) => links.map(l => answer(`${msg.authorId} ${l.videoId}`)))
    const savePicture = vi.fn<Poster['savePicture']>(async () => ({ key: 'k', width: 1, height: 1 }))
    return { ...start({ resolve, poster: { ask, savePicture }, ...over }), resolve, ask, savePicture }
  }

  /** A question that is answered by hand. */
  const held = () => {
    const replies: ((a: Answers) => void)[] = []
    const ask = vi.fn<Poster['ask']>(() => new Promise<Answers>(done => { replies.push(done) }))
    const savePicture = vi.fn<Poster['savePicture']>(async () => ({ key: 'k', width: 1, height: 1 }))
    const asked = async () => { await vi.waitFor(() => expect(replies).toHaveLength(1)) }
    return { poster: { ask, savePicture }, ask, savePicture, replies, asked }
  }

  it('asks once, with the message and the links in order, and writes the card', async () => {
    const { service, sent, ask } = setup()
    const author = new Types.ObjectId()
    const msg = await post(`${yt('a')}?t=9 https://youtube.com/playlist?list=PLx`, author)
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]._id.toString()).toBe(msg._id.toString())
    expect(ask.mock.calls[0][1]).toEqual([
      { type: 'video', videoId: 'vvvvvvvvvva', listId: null, start: 9 },
      { type: 'playlist', videoId: null, listId: 'PLx', start: 0 },
    ])
    const { previews, has } = await stored(msg._id)
    expect(previews[0]).toMatchObject({
      url: `${yt('a')}?t=9`, kind: 'youtube', title: `${author} vvvvvvvvvva`, author: 'ch', picture: null,
      youtube: { start: 9, playable: true },
    })
    expect(previews[0].id).toMatch(/^[A-Za-z0-9_-]{11}$/)
    expect(previews).toHaveLength(2)
    expect(has).toContain('embed')
    expect(sent.map(s => s.previews.length)).toEqual([2])
  })

  it('stores the answer’s picture in the name of the author', async () => {
    const { service, savePicture, ask } = setup()
    const body = Buffer.from('bytes')
    ask.mockResolvedValueOnce([answer('t', body)])
    const author = new Types.ObjectId()
    const msg = await post(yt(1), author)
    await service.idle()
    expect(savePicture.mock.calls).toEqual([[body, author.toString()]])
    expect((await stored(msg._id)).previews[0].picture).toEqual({ key: 'k', width: 1, height: 1 })
  })

  it.each<[string, ResolveResult]>([
    ['found', card('t')], ['nothing', { state: 'nothing' }], ['a failure', { state: 'failed' }],
  ])('asks nobody after %s', async (_, result) => {
    const { service, ask, resolve } = setup()
    resolve.mockResolvedValue(result)
    await post(yt(1))
    await service.idle()
    expect(ask).not.toHaveBeenCalled()
  })

  it('does not keep the answer: each message asks its own author', async () => {
    const { service, ask } = setup()
    const one = new Types.ObjectId(), two = new Types.ObjectId()
    const first = await post(yt(1), one)
    await service.idle()
    ask.mockResolvedValueOnce(null)
    const second = await post(yt(1), two)
    await service.idle()
    expect((await stored(second._id)).previews).toEqual([])
    const third = await post(yt(1), two)
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(3)
    expect((await stored(first._id)).previews[0].title).toContain(one.toString())
    expect((await stored(third._id)).previews[0].title).toContain(two.toString())
  })

  it('remembers it for the whole site, longer after each failed try', async () => {
    const { service, resolve, clock, ask } = setup()
    let n = 0
    const next = async () => { await post(yt(++n)); await service.idle() }
    await next()
    expect(resolve).toHaveBeenCalledTimes(1)
    let tries = 1
    for (const minutes of [5, 10, 20, 40, 60, 60]) {
      clock.now += minutes * MIN - 1000
      await next()
      expect(resolve).toHaveBeenCalledTimes(tries)
      clock.now += 2000
      await next()
      expect(resolve).toHaveBeenCalledTimes(++tries)
    }
    expect(ask).toHaveBeenCalledTimes(n)
  })

  it('counts links that fail together once', async () => {
    const { service, resolve, clock } = setup()
    await post([1, 2, 3, 4].map(yt).join(' '))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(4)
    clock.now += 5 * MIN + 1000
    await post(yt(5))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(5)
  })

  it.each<[string, ResolveResult]>([
    ['found', card('t')], ['nothing', { state: 'nothing' }], ['a failure', { state: 'failed' }],
  ])('ends it after %s, and starts at 5 minutes again', async (_, result) => {
    const { service, resolve, clock } = setup()
    let n = 0
    const next = async () => { await post(yt(++n)); await service.idle() }
    await next()
    clock.now += 5 * MIN + 1000
    resolve.mockResolvedValueOnce(result)
    await next()
    // Not marked any more: the next one is tried at once, and fails.
    await next()
    expect(resolve).toHaveBeenCalledTimes(3)
    clock.now += 5 * MIN + 1000
    await next()
    expect(resolve).toHaveBeenCalledTimes(4)
  })

  it('a short link that got its card from YouTube ends it too', async () => {
    const { service, resolve, ask } = setup()
    await post(yt(1))
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(1)
    resolve.mockResolvedValueOnce(card('t', {
      kind: 'youtube', youtube: { type: 'video', videoId: 'v', listId: null, start: 0, playable: true },
    }))
    await post(link(1))
    await service.idle()
    resolve.mockResolvedValueOnce(card('from the server'))
    // The very link that failed: nothing about it was kept.
    const again = await post(yt(1))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(3)
    expect(ask).toHaveBeenCalledTimes(1)
    expect((await stored(again._id)).previews[0].title).toBe('from the server')
  })

  it('any other card does not', async () => {
    const { service, resolve } = setup()
    await post(yt(1))
    await service.idle()
    await post(link(1))
    await service.idle()
    await post(yt(2))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('a link already waiting does not try on its own once the site is marked', async () => {
    const waiting: ((r: ResolveResult) => void)[] = []
    const resolve = vi.fn((_url: string) => new Promise<ResolveResult>(done => { waiting.push(done) }))
    const { service, ask } = setup({ resolve })
    await post([1, 2, 3, 4].map(n => link(n)).join(' '))
    await vi.waitFor(() => expect(waiting).toHaveLength(4))
    const late = await post(`${yt(1)} ${yt(2)}`)
    await new Promise(r => setTimeout(r, 50))
    // One place comes free and the first of the two takes it.
    waiting[0](card('a'))
    await vi.waitFor(() => expect(waiting).toHaveLength(5))
    waiting[4](OUT)
    waiting.slice(1, 4).forEach(done => done(card('a')))
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(5)
    expect(ask).toHaveBeenCalledTimes(1)
    expect((await stored(late._id)).previews).toHaveLength(2)
  })

  it('leaves links of other sites alone', async () => {
    const { service, resolve, ask } = setup()
    await post(yt(1))
    await service.idle()
    const msg = await post(link(1))
    await service.idle()
    expect(resolve).toHaveBeenCalledWith(link(1), expect.any(String))
    expect(urls((await stored(msg._id)).previews)).toEqual([link(1)])
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('sends the other cards first, and adds the answer without losing them', async () => {
    const h = held()
    const { service, sent } = setup({ poster: h.poster })
    const msg = await post(`${link(1)} ${yt(1)} ${link(2)}`)
    await h.asked()
    expect(urls((await stored(msg._id)).previews)).toEqual([link(1), link(2)])
    expect(sent.map(s => urls(s.previews))).toEqual([[link(1), link(2)]])
    h.replies[0]([answer('v')])
    await service.idle()
    expect(urls((await stored(msg._id)).previews)).toEqual([link(1), yt(1), link(2)])
    expect(sent.map(s => urls(s.previews))[1]).toEqual([link(1), yt(1), link(2)])
  })

  it('a card removed while waiting stays removed', async () => {
    const h = held()
    const { service, sent } = setup({ poster: h.poster })
    const msg = await post(`${link(1)} ${yt(1)}`)
    await h.asked()
    await removePreview(msg._id.toString(), (await stored(msg._id)).previews[0].id)
    h.replies[0]([answer('v')])
    await service.idle()
    expect(urls((await stored(msg._id)).previews)).toEqual([yt(1)])
    expect(urls(sent.at(-1)!.previews)).toEqual([yt(1)])
  })

  it('keeps the card an edit kept', async () => {
    const h = held()
    const { service } = setup({ poster: h.poster })
    const msg = await post(link(1))
    await service.idle()
    await edit(msg._id, `${yt(1)} ${link(1)}`)
    await h.asked()
    h.replies[0]([answer('v')])
    await service.idle()
    expect(urls((await stored(msg._id)).previews)).toEqual([yt(1), link(1)])
  })

  it.each<[string, (id: string) => Promise<unknown>]>([
    ['the text changes without a hook', id => Message.updateOne({ _id: id }, { $set: { content: 'other' } }).exec()],
    ['the message is deleted', id => Message.deleteOne({ _id: id }).exec()],
  ])('writes and sends nothing when %s while waiting', async (_, change) => {
    const h = held()
    const { service, sent } = setup({ poster: h.poster })
    const msg = await post(yt(1))
    await h.asked()
    await change(msg._id.toString())
    h.replies[0]([answer('v', Buffer.from('b'))])
    await service.idle()
    expect((await Message.findById(msg._id))?.previews ?? []).toHaveLength(0)
    expect(sent).toEqual([])
  })

  it('a newer save ends the wait: nothing is written, sent or stored', async () => {
    const h = held()
    const { service, sent } = setup({ poster: h.poster })
    const msg = await post(yt(1))
    await h.asked()
    await edit(msg._id, 'words only')
    await service.idle()
    h.replies[0]([answer('v', Buffer.from('b'))])
    await new Promise(r => setTimeout(r, 50))
    expect(h.savePicture).not.toHaveBeenCalled()
    expect((await stored(msg._id)).previews).toEqual([])
    expect(sent.filter(s => s.previews.length)).toEqual([])
  })

  it('does not ask when the text changed before the first cards were written', async () => {
    const resolve = vi.fn(async (url: string): Promise<ResolveResult> => {
      await Message.updateMany({}, { $set: { content: 'other' } })
      return url.includes('youtu') ? OUT : card(url)
    })
    const { service, ask } = setup({ resolve })
    await post(`${link(1)} ${yt(1)}`)
    await service.idle()
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(ask).not.toHaveBeenCalled()
  })

  it('stays plain without a poster', async () => {
    const { service, sent } = setup({ poster: undefined })
    const msg = await post(yt(1))
    await service.idle()
    expect((await stored(msg._id)).previews).toEqual([])
    expect(sent).toEqual([])
  })

  it('never asks for a link without Embed Links', async () => {
    const { service, ask, resolve } = setup()
    // A channel that does not exist: the author may not embed there.
    await Message.create({
      conversationId: new Types.ObjectId().toString(), kind: 'channel', authorId: new Types.ObjectId(),
      authorName: 'n', content: yt(1),
    })
    await service.idle()
    expect(resolve).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks about 20 links of one author a minute, the same link counted each time', async () => {
    const { service, ask, clock } = setup()
    const author = new Types.ObjectId()
    for (let n = 0; n < 20; n++) { await post(yt(1), author); await service.idle() }
    expect(ask).toHaveBeenCalledTimes(20)
    const late = await post(yt(1), author)
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(20)
    expect((await stored(late._id)).previews).toEqual([])
    await post(yt(1))
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(21)
    clock.now += 60_001
    await post(yt(1), author)
    await service.idle()
    expect(ask).toHaveBeenCalledTimes(22)
  })

  it('says once an hour that posters’ apps are asked instead', async () => {
    const { service, clock } = setup()
    const warn = vi.mocked(console.warn)
    await post(yt(1))
    await service.idle()
    clock.now += 6 * MIN
    await post(yt(2))
    await service.idle()
    expect(warn.mock.calls.map(c => c.join(' '))).toEqual([
      '[previews] could not reach YouTube; the app of whoever posts a link to it is asked instead.',
    ])
    clock.now += 60 * MIN
    await post(yt(3))
    await service.idle()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
