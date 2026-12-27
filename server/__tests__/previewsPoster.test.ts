import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import type { Socket as ClientSocket } from 'socket.io-client'
import { connectDb, disconnectDb, resetDb, register, withSocketServer, connectSocket, type TestUser } from './helpers'
import type { SavedMessage } from '../previews/hook'
import { savePicture } from '../previews/pictures'
import { posterPreview, readPosterAnswer, type PosterAnswer } from '../previews/poster'
import { askPoster } from '../previews/posterAsk'
import { CARD_PICTURE_BYTES, type SavePicture } from '../previews/resolve'
import { getIO } from '../sockets/chatSocket'
import type { YouTubeLink } from '../previews/youtube'

const ID = 'aaaBBB11_-x'
const VIDEO: YouTubeLink = { type: 'short', videoId: ID, listId: null, start: 7 }
const LIST: YouTubeLink = { type: 'playlist', videoId: null, listId: 'PLabc', start: 0 }
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const GOOD = { title: 'Lanternwake', author: 'Copperhill Crew', picture: null }
const good: PosterAnswer = GOOD
const kept: SavePicture = async () => ({ key: 'k', width: 1, height: 1 })

describe('posterPreview', () => {
  it('makes the card from the answer and the link', async () => {
    const save = vi.fn(kept)
    const card = await posterPreview(VIDEO, { ...good, picture: PNG }, save)
    expect(card).toEqual({
      kind: 'youtube', site: 'YouTube', title: 'Lanternwake', description: null, author: 'Copperhill Crew',
      adult: false, youtube: { type: 'short', videoId: ID, listId: null, start: 7, playable: true },
      picture: { key: 'k', width: 1, height: 1 },
    })
    expect(card).not.toHaveProperty('pictures')
    expect(save).toHaveBeenCalledWith(PNG)
  })

  it('takes nothing else from the answer', async () => {
    const extra = {
      url: 'https://evil.example/', videoId: 'zzzzzzzzzzz', youtube: { videoId: 'zzzzzzzzzzz', playable: false },
      thumbnail_url: 'https://i.ytimg.com/x.jpg', adult: true, playable: false,
    }
    const [read] = readPosterAnswer({ links: [{ ...GOOD, ...extra }] }, 1)!
    expect(read).toEqual(GOOD)
    expect(await posterPreview(LIST, { ...good, ...extra } as PosterAnswer, kept))
      .toEqual(await posterPreview(LIST, good, kept))
    expect(await posterPreview(LIST, good, kept)).toMatchObject({ youtube: { ...LIST, playable: true }, picture: null })
  })

  it('cleans title and author, and cuts them', async () => {
    const card = await posterPreview(VIDEO, { title: ' a\u0000\u202e  b' + 'x'.repeat(300), author: 'y'.repeat(300), picture: null }, kept)
    expect(card!.title).toMatch(/^a ?b/)
    expect(card!.title!.length).toBeLessThanOrEqual(200)
    expect(card!.author!.length).toBeLessThanOrEqual(100)
  })

  it('gives nothing for a title of control characters', async () => {
    const title = '\u0000\u0007\u202e'
    expect(await posterPreview(VIDEO, { ...good, title }, kept)).toBeNull()
    expect(readPosterAnswer({ links: [{ ...GOOD, title }] }, 1)).toBeNull()
  })

  it('cuts a title of 900,000 characters quickly', async () => {
    const before = performance.now()
    const [read] = readPosterAnswer({ links: [{ title: 'a '.repeat(450_000), author: '<'.repeat(900_000) }] }, 1)!
    const card = await posterPreview(VIDEO, read!, kept)
    expect(performance.now() - before).toBeLessThan(500)
    expect(read!.title.length).toBe(2000)
    expect(card!.title!.length).toBeLessThanOrEqual(200)
  })

  it('has no picture when the bytes are none, or saving fails', async () => {
    const real = await posterPreview(VIDEO, { ...good, picture: Buffer.from('<svg/>') }, body => savePicture(body))
    expect(real).toMatchObject({ title: 'Lanternwake', picture: null })
    const broken = await posterPreview(VIDEO, { ...good, picture: PNG }, async () => { throw new Error('disk') })
    expect(broken).toMatchObject({ title: 'Lanternwake', picture: null })
  })
})

describe('readPosterAnswer', () => {
  const picture = (p: unknown) => readPosterAnswer({ links: [{ ...GOOD, picture: p }] }, 1)![0]!.picture

  it('takes a picture only as a Buffer of a sensible size', () => {
    expect(picture(PNG)).toBe(PNG)
    expect(picture(Buffer.alloc(CARD_PICTURE_BYTES))).toHaveLength(CARD_PICTURE_BYTES)
    for (const p of [Buffer.alloc(0), Buffer.alloc(CARD_PICTURE_BYTES + 1), 'data', [1, 2], { length: 3 }, 7, undefined]) {
      expect(picture(p)).toBeNull()
    }
  })

  it('keeps the order and the number, null where there is nothing', () => {
    expect(readPosterAnswer({ links: [null, GOOD, { title: 5 }, 'x'] }, 4)).toEqual([null, GOOD, null, null])
    expect(readPosterAnswer({ links: [{ title: 't', author: 9 }] }, 1)![0]!.author).toBeNull()
  })

  it.each<[string, unknown, number]>([
    ['undefined', undefined, 1], ['null', null, 1], ['a string', 'links', 1], ['an array', [GOOD], 1],
    ['an empty object', {}, 1], ['links that are a string', { links: 'x' }, 1], ['an empty list', { links: [] }, 1],
    ['only unusable entries', { links: [null, {}, { title: '' }] }, 3],
    ['more than asked', { links: [GOOD, GOOD] }, 1], ['fewer than asked', { links: [GOOD] }, 2],
  ])('is null for %s', (_, raw, count) => {
    expect(readPosterAnswer(raw, count)).toBeNull()
  })
})

describe('askPoster', () => {
  let sockets: { url: string; close: () => Promise<void> }
  const open: ClientSocket[] = []

  beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
  afterAll(async () => { await sockets.close(); await disconnectDb() })
  beforeEach(resetDb)
  afterEach(() => { open.splice(0).forEach(s => s.disconnect()) })

  type Reply = (answer: unknown) => void
  type Asked = { ask: any; reply: Reply }

  /** A device of this user. `answer` missing: it never answers, as an older app. */
  const device = async (u: TestUser, answer?: (reply: Reply) => void) => {
    const socket = await connectSocket(sockets.url, u.token)
    open.push(socket)
    const asked: Asked[] = []
    socket.on('message:previews:ask', (ask: unknown, reply: Reply) => {
      asked.push({ ask, reply })
      answer?.(reply)
    })
    return { socket, asked }
  }

  const message = (author: string): SavedMessage => ({
    _id: new Types.ObjectId(), conversationId: 'g1', kind: 'group', authorId: new Types.ObjectId(author),
    content: 'x', attachments: [],
  })
  const says = (title: string) => (reply: Reply) => reply({ links: [{ title, author: null, picture: null }] })

  it('asks only the author’s devices, with the two ids of each link', async () => {
    const a = await register(), b = await register()
    const mine = await device(a, says('t'))
    const theirs = await device(b, says('other'))
    const msg = message(a.id)
    expect(await askPoster(msg, [VIDEO], 2000)).toEqual([{ title: 't', author: null, picture: null }])
    expect(mine.asked.map(x => x.ask)).toEqual([{ messageId: msg._id.toString(), links: [{ videoId: ID, listId: null }] }])
    expect(theirs.asked).toEqual([])
  })

  it('takes the first usable answer without waiting for a silent device', async () => {
    const a = await register()
    const silent = await device(a)
    await device(a, reply => setTimeout(() => says('second')(reply), 50))
    await device(a, reply => reply(null))
    const before = Date.now()
    expect(await askPoster(message(a.id), [VIDEO], 3000)).toMatchObject([{ title: 'second' }])
    expect(Date.now() - before).toBeLessThan(2000)
    expect(silent.asked).toHaveLength(1)
  })

  it('ends at once when every device answers null', async () => {
    const a = await register()
    await device(a, reply => reply(null))
    await device(a, reply => reply(null))
    const before = Date.now()
    expect(await askPoster(message(a.id), [VIDEO])).toBeNull()
    expect(Date.now() - before).toBeLessThan(2000)
  })

  it('gives up on a silent device after the time, and a later answer changes nothing', async () => {
    const a = await register()
    const silent = await device(a)
    const before = Date.now()
    const asking = askPoster(message(a.id), [VIDEO], 300)
    expect(await asking).toBeNull()
    expect(Date.now() - before).toBeGreaterThanOrEqual(250)
    says('late')(silent.asked[0].reply)
    await new Promise(r => setTimeout(r, 100))
    expect(await asking).toBeNull()
  })

  it('is null at once when the author has no device connected', async () => {
    const a = await register()
    const before = Date.now()
    expect(await askPoster(message(a.id), [VIDEO])).toBeNull()
    expect(Date.now() - before).toBeLessThan(1000)
  })

  it('counts only the first of two answers from one device', async () => {
    const a = await register()
    await device(a, reply => { says('first')(reply); says('second')(reply) })
    expect(await askPoster(message(a.id), [VIDEO], 2000)).toMatchObject([{ title: 'first' }])
  })

  it('never rejects', async () => {
    const a = await register()
    vi.spyOn(getIO()!, 'in').mockImplementationOnce(() => { throw new Error('down') })
    await expect(askPoster(message(a.id), [VIDEO])).resolves.toBeNull()
  })

  it('receives an ArrayBuffer as a Buffer', async () => {
    const a = await register()
    const bytes = PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)
    expect(bytes).toBeInstanceOf(ArrayBuffer)
    await device(a, reply => reply({ links: [{ title: 't', author: 'u', picture: bytes }] }))
    const [answer] = (await askPoster(message(a.id), [VIDEO], 2000))!
    expect(Buffer.isBuffer(answer!.picture)).toBe(true)
    expect(answer!.picture!.equals(PNG)).toBe(true)
  })
})
