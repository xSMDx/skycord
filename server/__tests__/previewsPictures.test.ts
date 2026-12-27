/**
 * Preview pictures: what is taken in, what is served back, and what is thrown
 * out again. Against a real database, because the size cap, the eviction order
 * and the bytes coming back are all the database's doing.
 */
import { beforeAll, beforeEach, afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import mongoose from 'mongoose'
import { app, connectDb, disconnectDb, resetDb } from './helpers'
import { config } from '../config/env'
import { LinkPicture } from '../models/LinkPicture'
import { Message } from '../models/Message'
import { previewsFromEnv } from '../previews/config'
import { keepPicture, savePicture, sweepPictures } from '../previews/pictures'

const HOUR = 60 * 60 * 1000
const DEFAULT_CAP = config.previews.storageBytes

/** A real 1x1 PNG; several of its bytes are above 0x7f. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const SIZE = PIXEL.length

const png = (width: number, height: number): Buffer => {
  const out = Buffer.from(PIXEL)
  out.writeUInt32BE(width, 16)
  out.writeUInt32BE(height, 20)
  return out
}

const save = async (body = PIXEL): Promise<string> => {
  const picture = await savePicture(body)
  if (!picture) throw new Error('refused')
  return picture.key
}
const keys = async (): Promise<string[]> => (await LinkPicture.find().select('key').lean()).map(p => p.key).sort()
/** Straight into the collection: Mongoose will not let createdAt be changed. */
const age = (key: string, field: 'createdAt' | 'usedAt', ms: number) =>
  LinkPicture.collection.updateOne({ key }, { $set: { [field]: new Date(Date.now() - ms) } })
const usedAt = async (key: string): Promise<number> => (await LinkPicture.findOne({ key }).lean())!.usedAt.getTime()

const fetchPicture = (key: string) =>
  app().get(`/messages/previews/${key}`).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = []
    res.on('data', (d: Buffer) => chunks.push(d))
    res.on('end', () => cb(null, Buffer.concat(chunks)))
  })

beforeAll(async () => { await connectDb(); await LinkPicture.init() })
beforeEach(async () => {
  config.previews.storageBytes = DEFAULT_CAP
  await resetDb()
  await sweepPictures()   // the running total is in memory and must recount
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(disconnectDb)

describe('settings', () => {
  it.each([
    [undefined, 'on'], ['', 'on'], ['  ', 'on'], ['on', 'on'], [' ON ', 'on'], ['Known', 'known'], ['off', 'off'],
    ['OFF', 'off'], ['yes', 'off'], ['1', 'off'], ['true', 'off'], ['of', 'off'],
  ])('LINK_PREVIEWS=%j is %s', (value, mode) => {
    expect(previewsFromEnv({ LINK_PREVIEWS: value }).mode).toBe(mode)
  })

  it.each([
    [undefined, 'us'], ['', 'us'], ['GB', 'gb'], [' de ', 'de'], ['usa', 'us'], ['u', 'us'], ['1a', 'us'], ['u&', 'us'],
  ])('LINK_PREVIEWS_STEAM_COUNTRY=%j is %s', (value, country) => {
    expect(previewsFromEnv({ LINK_PREVIEWS_STEAM_COUNTRY: value }).steamCountry).toBe(country)
  })

  it.each([
    [undefined, 512], ['', 512], ['1', 1], [' 2048 ', 2048], ['0', 512], ['-5', 512], ['1.5', 512], ['1e3', 512],
    ['lots', 512], ['9'.repeat(30), 512],
  ])('LINK_PREVIEWS_STORAGE_MB=%j is %d MB', (value, mb) => {
    expect(previewsFromEnv({ LINK_PREVIEWS_STORAGE_MB: value }).storageBytes).toBe(mb * 1024 * 1024)
  })

  it('is what the server runs with', () => {
    expect(config.previews.mode).toBe('off')   // vitest.config.mts
  })
})

describe('saving and serving', () => {
  it('gives a saved picture back byte for byte, without sign-in', async () => {
    const picture = await savePicture(PIXEL)
    expect(picture).toEqual({ key: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), width: 1, height: 1 })
    const res = await fetchPicture(picture!.key)
    expect(res.status).toBe(200)
    expect(Buffer.compare(res.body as Buffer, PIXEL)).toBe(0)
    expect(res.headers).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(SIZE),
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=31536000, immutable',
      'content-disposition': 'inline',
    })
  })

  it.each([
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['HTML', Buffer.from('<!doctype html><script>alert(1)</script>')],
    ['MP4', Buffer.from('\0\0\0\x18ftypisom\0\0\x02\0isommp41', 'latin1')],
    ['a PNG header without a size', PIXEL.subarray(0, 16)],
    ['nothing', Buffer.alloc(0)],
    ['9000 x 10', png(9000, 10)],
    ['10 x 8193', png(10, 8193)],
    ['8000 x 8000', png(8000, 8000)],
  ])('refuses %s', async (_name, body) => {
    expect(await savePicture(body)).toBeNull()
    expect(await keys()).toEqual([])
  })

  it.each([[8192, 1], [8000, 5000]])('takes %d x %d', async (width, height) => {
    expect(await savePicture(png(width, height))).toMatchObject({ width, height })
  })

  it.each(['nope', '__proto__', 'constructor'])('answers 404 for %s, and does not let that be kept', async key => {
    const res = await app().get(`/messages/previews/${key}`)
    expect(res.status).toBe(404)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('moves usedAt forward only when it is more than a day old', async () => {
    const key = await save()
    await age(key, 'usedAt', 23 * HOUR)
    const recent = await usedAt(key)
    await fetchPicture(key)
    expect(await usedAt(key)).toBe(recent)
    await age(key, 'usedAt', 25 * HOUR)
    await fetchPicture(key)
    expect(Date.now() - await usedAt(key)).toBeLessThan(HOUR)
  })
})

describe('the storage cap', () => {
  const threePictures = async () => {
    config.previews.storageBytes = 3 * SIZE
    return [await save(), await save(), await save()]
  }

  it('evicts the longest unused until the new one fits in 90 % of the cap', async () => {
    const [a, b, c] = await threePictures()
    await age(c, 'usedAt', 3 * HOUR)
    await age(a, 'usedAt', 2 * HOUR)
    await age(b, 'usedAt', HOUR)
    const d = await save()
    expect(await keys()).toEqual([b, d].sort())
  })

  it('refuses a picture bigger than the cap and deletes nothing for it', async () => {
    const kept = await save()
    config.previews.storageBytes = SIZE
    expect(await savePicture(Buffer.concat([PIXEL, Buffer.alloc(1)]))).toBeNull()
    expect(await keys()).toEqual([kept])
  })

  it('takes a picture between 90 % and all of the cap', async () => {
    config.previews.storageBytes = SIZE + 1
    await save()
    const second = await save()
    expect(await keys()).toEqual([second])
  })

  it('holds when many are saved at once', async () => {
    config.previews.storageBytes = 3 * SIZE
    await Promise.all(Array.from({ length: 8 }, () => save()))
    expect((await keys()).length).toBeLessThanOrEqual(3)
  })

  it('counts again after a save that failed', async () => {
    await threePictures()
    vi.spyOn(LinkPicture, 'create').mockRejectedValueOnce(new Error('disk full'))
    await expect(savePicture(PIXEL)).rejects.toThrow('disk full')
    // Two were evicted for the failed one, so two more fit without evicting.
    const survivor = await keys()
    expect(survivor).toHaveLength(1)
    const next = [await save(), await save()]
    expect(await keys()).toEqual([...survivor, ...next].sort())
  })

  it('counts again after a sweep', async () => {
    await threePictures()
    await LinkPicture.collection.deleteMany({})
    await sweepPictures()
    await save()
    await save()
    await save()
    expect(await keys()).toHaveLength(3)
  })

  it('a sweep evicts down to a cap that was lowered', async () => {
    const [a, b, c] = await threePictures()
    await age(a, 'usedAt', 2 * HOUR)
    await age(b, 'usedAt', 3 * HOUR)
    config.previews.storageBytes = SIZE
    expect(await sweepPictures()).toEqual({ unused: 0, evicted: 2 })
    expect(await keys()).toEqual([c])
  })
})

describe('the sweep', () => {
  it('removes only old pictures that no message uses', async () => {
    const fresh = await save()
    const unused = await save()
    const used = await save()
    await age(unused, 'createdAt', 25 * HOUR)
    await age(used, 'createdAt', 25 * HOUR)
    await Message.collection.insertOne({
      conversationId: new mongoose.Types.ObjectId().toString(),
      previews: [{ picture: null }, { picture: { key: used, width: 1, height: 1 } }],
    })
    expect(await sweepPictures()).toEqual({ unused: 1, evicted: 0 })
    expect(await keys()).toEqual([fresh, used].sort())
  })

  it('judges age from the time it is given', async () => {
    await save()
    expect(await sweepPictures(new Date(Date.now() + 23 * HOUR))).toEqual({ unused: 0, evicted: 0 })
    expect(await sweepPictures(new Date(Date.now() + 25 * HOUR))).toEqual({ unused: 1, evicted: 0 })
  })
})

describe('keeping a picture in use', () => {
  it('says whether it is still there and marks it as just used', async () => {
    const key = await save()
    await age(key, 'usedAt', 5 * HOUR)
    expect(await keepPicture(key)).toBe(true)
    expect(Date.now() - await usedAt(key)).toBeLessThan(HOUR)
    expect(await keepPicture('nope')).toBe(false)
    expect(await keys()).toEqual([key])
  })

  it('saves that picture from the next eviction', async () => {
    config.previews.storageBytes = 3 * SIZE
    const [a, b, c] = [await save(), await save(), await save()]
    await age(a, 'usedAt', 3 * HOUR)
    await age(b, 'usedAt', 2 * HOUR)
    await age(c, 'usedAt', HOUR)
    await keepPicture(a)
    const d = await save()
    expect(await keys()).toEqual([a, d].sort())
  })
})

describe('what one member can store', () => {
  const MB = 1024 * 1024
  const big = (bytes: number): Buffer => Buffer.concat([PIXEL, Buffer.alloc(bytes - SIZE)])
  const half = big(4 * MB)   // two of these are the whole 8 MB floor
  const saved = async (member: string, body = half) => await savePicture(body, member) !== null
  // Small enough that a tenth of it is below the 8 MB floor.
  beforeEach(() => { config.previews.storageBytes = 80 * MB })

  it('refuses a member at the limit and evicts nothing for it', async () => {
    config.previews.storageBytes = 12 * MB
    const other = (await savePicture(half, 'quiet-other'))!.key
    const mine = [(await savePicture(half, 'at-limit'))!.key, (await savePicture(half, 'at-limit'))!.key]
    expect(await savePicture(PIXEL, 'at-limit')).toBeNull()
    expect(await keys()).toEqual([other, ...mine].sort())
    expect(await saved('someone-else', PIXEL)).toBe(true)
  })

  it('allows a tenth of the space when that is more than 8 MB', async () => {
    config.previews.storageBytes = 120 * MB
    for (let i = 0; i < 3; i++) expect(await saved('tenth')).toBe(true)
    expect(await saved('tenth', PIXEL)).toBe(false)
  })

  it('says when the share is what refused a picture, and only then', async () => {
    config.previews.storageBytes = 12 * MB
    const onFull = vi.fn()
    await savePicture(half, 'told', onFull)
    await savePicture(half, 'told', onFull)
    expect(await savePicture(Buffer.from('not a picture'), 'told', onFull)).toBeNull()
    expect(await savePicture(big(13 * MB), 'told', onFull)).toBeNull()
    expect(await savePicture(png(9000, 10), 'told', onFull)).toBeNull()
    expect(await savePicture(big(13 * MB), undefined, onFull)).toBeNull()
    expect(onFull).not.toHaveBeenCalled()
    expect(await savePicture(PIXEL, 'told', onFull)).toBeNull()
    expect(onFull).toHaveBeenCalledTimes(1)
  })

  it('sets no limit without a member', async () => {
    for (let i = 0; i < 3; i++) expect(await savePicture(half)).not.toBeNull()
  })

  it('counts an exact rolling 24 hours', async () => {
    const start = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    expect(await saved('rolling')).toBe(true)
    clock.mockReturnValue(start + HOUR)
    expect(await saved('rolling')).toBe(true)
    clock.mockReturnValue(start + 24 * HOUR - 1)
    expect(await saved('rolling')).toBe(false)
    clock.mockReturnValue(start + 24 * HOUR)
    expect(await saved('rolling')).toBe(true)
    expect(await saved('rolling')).toBe(false)
  })

  it('does not count a save that failed', async () => {
    vi.spyOn(LinkPicture, 'create').mockRejectedValueOnce(new Error('disk full'))
    await expect(savePicture(half, 'unlucky')).rejects.toThrow('disk full')
    expect(await saved('unlucky')).toBe(true)
    expect(await saved('unlucky')).toBe(true)
  })

  it('holds when ten are saved at once', async () => {
    const got = await Promise.all(Array.from({ length: 10 }, () => saved('burst')))
    expect(got.filter(Boolean)).toHaveLength(2)
    expect(await keys()).toHaveLength(2)
  })
})
