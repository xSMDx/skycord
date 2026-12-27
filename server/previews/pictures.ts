/**
 * Keeping preview pictures: what gets in, and what goes when the space is full.
 *
 * The bytes were chosen by whoever runs the linked site, so only what they
 * actually are decides the type, and the sizes are limited before anything is
 * stored. The total size is kept in memory, and every change to it happens
 * under one lock, so two saves cannot both fill the last free space. Whenever
 * something fails the total is forgotten and counted again.
 */
import { randomBytes } from 'crypto'
import { config } from '../config/env'
import { LinkPicture } from '../models/LinkPicture'
import { Message } from '../models/Message'
import { sniff } from '../utils/attachmentSniff'
import { keyedLock } from '../utils/keyedLock'
import type { PreviewPicture } from './types'

const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const MAX_SIDE = 8192
const MAX_PIXELS = 40_000_000
/** How far eviction goes below the cap, so that not every save has to evict. */
const ROOM = 0.9
const UNUSED_AFTER = 24 * 60 * 60 * 1000
const BATCH = 500

const lock = keyedLock()
const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => lock('pictures', work)

/** Bytes stored, or null when it has to be counted. */
let total: number | null = null

const count = async (): Promise<number> => {
  const [row] = await LinkPicture.aggregate<{ size: number }>([{ $group: { _id: null, size: { $sum: '$size' } } }])
  return row?.size ?? 0
}

/** Longest unused first, until no more than `target` bytes are left. */
const evict = async (stored: number, target: number): Promise<{ left: number; gone: number }> => {
  let left = stored
  let gone = 0
  while (left > target) {
    const oldest = await LinkPicture
      .findOneAndDelete({}, { sort: { usedAt: 1, _id: 1 }, projection: { size: 1 } })
      .lean()
    if (!oldest) return { left: 0, gone }
    left -= oldest.size
    gone++
  }
  return { left, gone }
}

/** Null for anything that is not a picture worth keeping. */
export const savePicture = async (body: Buffer): Promise<PreviewPicture | null> => {
  const { mime, width, height } = sniff(body)
  if (!TYPES.has(mime) || !width || !height) return null
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) return null

  return oneAtATime(async () => {
    const cap = config.previews.storageBytes
    if (body.length > cap) return null
    try {
      let stored = total ?? await count()
      if (stored + body.length > cap) stored = (await evict(stored, cap * ROOM - body.length)).left
      const key = randomBytes(16).toString('base64url')
      await LinkPicture.create({ key, bytes: body, mime, size: body.length, width, height, usedAt: new Date() })
      total = stored + body.length
      return { key, width, height }
    } catch (err) {
      total = null
      throw err
    }
  })
}

/**
 * The hourly cleanup: pictures no message shows after a day (the message is
 * gone, or there never was one), then whatever is still over the cap.
 */
export const sweepPictures = (now: Date = new Date()): Promise<{ unused: number; evicted: number }> =>
  oneAtATime(async () => {
    total = null
    const old = await LinkPicture
      .find({ createdAt: { $lt: new Date(now.getTime() - UNUSED_AFTER) } })
      .select('key').lean()

    let unused = 0
    // Asked in batches: one list of every key in every message could outgrow
    // what MongoDB will answer with.
    for (let i = 0; i < old.length; i += BATCH) {
      const batch = old.slice(i, i + BATCH).map(p => p.key)
      const shown = new Set<unknown>(
        await Message.distinct('previews.picture.key', { 'previews.picture.key': { $in: batch } }))
      const gone = batch.filter(key => !shown.has(key))
      if (gone.length) unused += (await LinkPicture.deleteMany({ key: { $in: gone } })).deletedCount
    }

    const cap = config.previews.storageBytes
    const { left, gone } = await evict(await count(), cap)
    total = left
    return { unused, evicted: gone }
  })
