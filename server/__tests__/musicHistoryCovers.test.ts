/**
 * The covers History sends. A catalog song gets a path only when this API
 * already knows it has a cover, so no request is made that can only answer
 * 404, and nothing is looked up for it. A library song gets its own small
 * picture. The music service client is mocked.
 */
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { app, connectDb, disconnectDb, resetDb, register, auth } from './helpers'
import { Channel } from '../models/Channel'
import { MusicHistory } from '../models/MusicHistory'
import { Track as LibraryTrack } from '../models/Track'
import { recordPlayed } from '../utils/musicHistory'
import { catalogSearch, catalogTracks, catalogStatusFresh, type ProviderTrack } from '../utils/musicService'
import { searchCatalog, resetMusicSearch } from '../utils/musicSearch'
import type { Track } from '../sockets/musicState'

vi.mock('../utils/musicService', async (orig) => ({
  ...(await orig<typeof import('../utils/musicService')>()),
  catalogSearch: vi.fn(),
  catalogTracks: vi.fn(),
  catalogStatusFresh: vi.fn(),
}))

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(async () => {
  await resetDb()
  resetMusicSearch()
  vi.resetAllMocks()
  vi.mocked(catalogStatusFresh).mockResolvedValue('ready')
})
afterEach(() => { resetMusicSearch() })

const PIC = 'data:image/webp;base64,UklGRg=='
const adder = new Types.ObjectId().toString()
const base = { title: 'A song', artist: 'Ebi', durationSec: 100, addedBy: adder, addedAt: 0, pinned: false }
const lib = (trackId: string): Track => ({ ...base, kind: 'library', trackId, cover: null, entryId: `e-${trackId}` })
const catalog = (id: string): Track => ({ ...base, kind: 'catalog', id, hasCover: true, data: 'opaque-token', entryId: `e-${id}` })
const link: Track = { kind: 'link', url: 'https://example.test/a.mp3', entryId: 'L', addedBy: adder, addedAt: 0, pinned: false }
const provider = (id: string, hasCover: boolean): ProviderTrack => ({
  id, title: 'A song', artist: 'Ebi', artistId: 'a', album: 'Album', durationSec: 100, hasCover, data: 'opaque-token',
})

const saved = async (ownerId: string, coverWebp?: string): Promise<string> => {
  const t = await LibraryTrack.create({
    ownerId, title: 'Mine', artist: 'Me', durationSec: 100, coverWebp,
    store: { kind: 'gridfs', id: new Types.ObjectId() }, bytes: 10, source: 'upload', scan: 'skipped',
  })
  return String(t._id)
}

const mk = async () => {
  const owner = await register()
  const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'H' })).body.server.id
  const chan = await Channel.create({ server: sid, name: 'Chill', type: 'voice', position: 0 })
  const room = `voice:${chan._id}`
  const get = async () => {
    const res = await app().get(`/music/history/${chan._id}`).set(auth(owner))
    expect(res.status).toBe(200)
    return res.body.entries as Array<{ ref: string | null; cover: string | null; coverPath: string | null }>
  }
  return { owner, room, chan, get }
}

describe('History covers', () => {
  it('gives a catalog song a path only when it is known to have a cover, and looks nothing up', async () => {
    const { owner, room, get } = await mk()
    vi.mocked(catalogSearch).mockResolvedValue([provider('with', true), provider('without', false)])
    await searchCatalog('song', owner.id)
    for (const id of ['with', 'without', 'never-seen']) await recordPlayed(room, catalog(id))

    const rows = await get()
    expect(rows.map(r => [r.ref, r.coverPath, r.cover])).toEqual([
      ['never-seen', null, null],
      ['without', null, null],
      ['with', '/music/cover/catalog/with', null],
    ])
    expect(vi.mocked(catalogTracks)).not.toHaveBeenCalled()
    expect(vi.mocked(catalogSearch)).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(rows)).not.toContain('opaque-token')
    expect(JSON.stringify(rows)).not.toContain('"data"')
  })

  it('gives a library song its own picture, read with one query, and null once the song is gone', async () => {
    const { owner, room, get } = await mk()
    const pictured = await saved(owner.id, PIC)
    const bare = await saved(owner.id)
    const gone = new Types.ObjectId().toString()
    for (const id of [pictured, bare, gone, 'not-an-id', pictured]) await recordPlayed(room, lib(id))

    const find = vi.spyOn(LibraryTrack, 'find')
    const rows = await get()
    expect(find).toHaveBeenCalledTimes(1)
    find.mockRestore()
    expect(rows.map(r => [r.ref, r.cover, r.coverPath])).toEqual([
      [pictured, PIC, null],
      ['not-an-id', null, null],
      [gone, null, null],
      [bare, null, null],
      [pictured, PIC, null],
    ])
  })

  it('gives a link neither, and asks the library nothing', async () => {
    const { room, chan, get } = await mk()
    await recordPlayed(room, link)
    expect(await MusicHistory.countDocuments({ voiceChannelId: chan._id })).toBe(1)
    const find = vi.spyOn(LibraryTrack, 'find')
    const [row] = await get()
    expect(find).not.toHaveBeenCalled()
    find.mockRestore()
    expect(row).toMatchObject({ cover: null, coverPath: null })
  })
})
