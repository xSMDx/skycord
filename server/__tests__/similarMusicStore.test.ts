/**
 * What the outside services said, kept in the database: a restart, a deploy or
 * an outage must not lose it. Apart from similarMusic.test.ts because that one
 * runs on the test's own clock, which a real database does not follow; here
 * the clock is real and the dates in the database are moved instead.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import mongoose from 'mongoose'
import { connectDb, disconnectDb } from './helpers'
import { config } from '../config/env'
import { SimilarSingers } from '../models/SimilarSingers'
import { similarSingers, resetSimilarMusic } from '../utils/similarMusic'
import { foldName } from '../utils/songNames'
import type { Seed } from '../sockets/musicRules'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const seed = (artist: string): Seed => ({ artist, latinArtist: null, artistId: null })
const ask = (artist: string, waitMs = 8_000) => similarSingers(seed(artist), waitMs, new AbortController().signal)
const DAYS = (n: number) => new Date(Date.now() - n * 24 * 60 * 60_000)

let asks: string[] = []
let down: string[] = []
const answers = async (input: unknown): Promise<Response> => {
  const u = new URL(String(input))
  asks.push(`${u.host}${u.pathname}`)
  if (down.includes(u.host)) return new Response('', { status: 503 })
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 })
  if (u.pathname === '/ws/2/artist') {
    const q = u.searchParams.get('query') ?? ''
    // One singer under two names, and nobody else.
    return json({ artists: /Nazm Example|N\. Example/.test(q) ? [{ id: id(1), score: 100, name: 'Nazm Example', aliases: [{ name: 'N. Example' }] }] : [] })
  }
  if (u.pathname.startsWith('/ws/2/artist/')) return json({ name: 'Dara Example', aliases: [{ name: 'Dara' }] })
  if (u.pathname.startsWith('/1/lb-radio/')) return json({ x: [{ recording_mbid: id(20), similar_artist_mbid: id(2), similar_artist_name: 'Dara Example' }] })
  if (u.pathname === '/1/metadata/recording/') return json({ [id(20)]: { recording: { name: 'First Rain' } } })
  throw new Error(`asked ${u.host}`)
}
/** The process starts again: nothing in memory, the same database. */
const restart = () => { asks = []; resetSimilarMusic({ fetch: answers as unknown as typeof fetch }) }
const kept = (n: number) => vi.waitFor(async () => expect(await SimilarSingers.countDocuments()).toBe(n), { timeout: 6_000, interval: 50 })

/** Everything in there was learned just now: no lookup is still on its way into the next test. */
const renewed = (n: number) => vi.waitFor(async () => {
  expect(await SimilarSingers.countDocuments({ checkedAt: { $gt: DAYS(1) } })).toBe(n)
  expect(await SimilarSingers.countDocuments()).toBe(n)
}, { timeout: 8_000, interval: 50 })

const dara = { name: 'Dara Example', names: ['Dara Example', 'Dara'], titles: ['First Rain'] }

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(async () => {
  await SimilarSingers.deleteMany({})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.assign(config.music, { autoplayLookup: true, listenBrainzToken: '' })
  down = []
  restart()
})
afterEach(() => {
  resetSimilarMusic()
  Object.assign(config.music, { autoplayLookup: false })
  vi.restoreAllMocks()
})

describe('what was learned, in the database', () => {
  it('after a restart the answer comes from the database, other names included', async () => {
    await ask('Nazm Example')
    await kept(3)
    restart()
    expect(await ask('Nazm Example')).toEqual([dara])
    expect(asks).toEqual([])
  })

  it('an old answer is used while a new one cannot be had, and is asked about again', async () => {
    await ask('Nazm Example')
    await kept(3)
    await SimilarSingers.updateOne({ _id: `near:${id(1)}` }, { checkedAt: DAYS(31) })
    down = ['api.listenbrainz.org']
    restart()
    expect(await ask('Nazm Example', 900)).toEqual([dara])
    await vi.waitFor(() => expect(asks).toHaveLength(1), { timeout: 3_000 })
    expect(asks[0]).toMatch(/lb-radio/)
    down = []
    await renewed(3)
  })

  it('a new answer takes the old one\'s place and its date', async () => {
    await ask('Nazm Example')
    await kept(3)
    await SimilarSingers.updateMany({}, { checkedAt: DAYS(200) })
    restart()
    await ask('Nazm Example', 900)
    await renewed(3)
  })

  it('another way to write a singer finds the list that is there', async () => {
    await ask('Nazm Example')
    await kept(3)
    restart()
    expect(await ask('N. Example')).toEqual([dara])
    expect(asks).toEqual(['musicbrainz.org/ws/2/artist'])
  })

  it('"nobody by that name" is kept too, for a week', async () => {
    expect(await ask('Nobody Known')).toEqual([])
    await kept(1)
    restart()
    expect(await ask('Nobody Known')).toEqual([])
    expect(asks).toEqual([])
    await SimilarSingers.updateMany({}, { checkedAt: DAYS(8) })
    restart()
    expect(await ask('Nobody Known')).toEqual([])
    await renewed(1)
    expect(asks).toEqual(['musicbrainz.org/ws/2/artist'])
  })

  it('a failure is not kept', async () => {
    down = ['musicbrainz.org']
    expect(await ask('Nazm Example', 700)).toBeNull()
    expect(await SimilarSingers.countDocuments()).toBe(0)
    down = []
    await renewed(3)
  })

  it('holds what is public about singers, and nothing about who asked', async () => {
    await ask('Nazm Example')
    await kept(3)
    const docs = await SimilarSingers.collection.find().toArray()
    expect(Object.fromEntries(docs.map(d => [d._id, Object.keys(d).sort()]))).toEqual({
      [`singer:${foldName('Nazm Example')}`]: ['_id', 'checkedAt', 'mbid'],
      [`near:${id(1)}`]: ['_id', 'checkedAt', 'similar'],
      [`names:${id(2)}`]: ['_id', 'checkedAt', 'names'],
    })
  })

  it('clears out what nobody has needed for half a year', () => {
    expect(SimilarSingers.schema.indexes()).toEqual([[{ checkedAt: 1 }, expect.objectContaining({ expireAfterSeconds: 180 * 24 * 60 * 60 })]])
  })

  it('a database that fails is as if there were none', async () => {
    const broken = () => { throw new Error('connection lost') }
    vi.spyOn(SimilarSingers, 'find').mockImplementation(broken as never)
    vi.spyOn(SimilarSingers, 'updateOne').mockImplementation(broken as never)
    expect(await ask('Nazm Example')).toEqual([{ ...dara, names: ['Dara Example'] }])
    expect(mongoose.connection.readyState).toBe(1)
  })
})
