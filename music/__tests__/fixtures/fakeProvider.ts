/// <reference types="node" />
/**
 * A plain in-memory stand-in for a catalog provider.
 *
 * It is what the seam is tested against, and what a local stack loads through
 * MUSIC_PROVIDER_MODULE to see the catalog features without the real module:
 * the default export is a `CreateProvider`, exactly as a real module's is.
 * It knows no address, no credential and no login step, because there is
 * nothing here for them to attach to.
 */
import { Readable } from 'stream'
import type { CreateProvider, MusicProvider, ProviderStatus, ProviderTrack } from '../../src/provider.js'

export const FAKE_TRACKS: ProviderTrack[] = [
  { id: 'fake-1', title: 'First Light', artist: 'The Examples', artistId: 'fake-artist-1', album: 'Samples', durationSec: 181, hasCover: true, data: 'opaque-1' },
  { id: 'fake-2', title: 'Second Wind', artist: 'The Examples', artistId: 'fake-artist-1', album: null, durationSec: 204, hasCover: false, data: null },
  { id: 'fake-3', title: 'Third Rail', artist: 'Other Sounds', artistId: null, album: 'Samples', durationSec: null, hasCover: true, data: null },
]

export const FAKE_AUDIO = Buffer.from('fake-audio-bytes')

export interface FakeOptions {
  status?: ProviderStatus
  tracks?: ProviderTrack[]
  /** Every method throws this. */
  fail?: Error
  /** Ids that openStream answers null for: a song that cannot be opened. */
  unplayable?: string[]
  /** What a stream's length says: undefined = the real length, null = not known. */
  length?: number | null
  /** Size of a cover, in bytes. */
  coverBytes?: number
  coverType?: string
  /** A stream that emits this error after its first bytes. */
  streamError?: Error
  /** What the module says it can be asked in a minute. Anything, to see what is believed. */
  questionsPerMinute?: unknown
  /** Whether the module can list a singer's popular songs: here, all of theirs, in the order given. */
  top?: boolean
}

export interface FakeProvider extends MusicProvider {
  /** Every openStream call, in order. */
  opened: { id: string; data: string | null; hint: { title: string; artist: string } }[]
  /** Every body openStream and openCover handed out, in order. */
  bodies: Readable[]
}

export const createFakeProvider = (o: FakeOptions = {}): FakeProvider => {
  const tracks = o.tracks ?? FAKE_TRACKS
  const maybeFail = () => { if (o.fail) throw o.fail }
  const p: FakeProvider = {
    name: 'catalog',
    ...(o.questionsPerMinute === undefined ? {} : { questionsPerMinute: o.questionsPerMinute as number }),
    opened: [],
    bodies: [],
    async status() { maybeFail(); return o.status ?? 'ready' },
    async search(q, _type, limit) {
      maybeFail()
      const needle = q.toLowerCase()
      return tracks.filter(t => t.title.toLowerCase().includes(needle) || t.artist.toLowerCase().includes(needle)).slice(0, limit)
    },
    ...(o.top ? {
      async topSongs(artistId: string, limit: number) {
        maybeFail()
        return tracks.filter(t => t.artistId === artistId).slice(0, limit)
      },
    } : {}),
    async resolve(ids) {
      maybeFail()
      return ids.flatMap(id => tracks.filter(t => t.id === id))
    },
    async openStream(id, data, hint) {
      maybeFail()
      p.opened.push({ id, data, hint })
      if (o.unplayable?.includes(id)) return null
      const body = o.streamError
        ? new Readable({
            read() { this.push(FAKE_AUDIO); queueMicrotask(() => this.destroy(o.streamError)) },
          })
        : Readable.from([FAKE_AUDIO])
      p.bodies.push(body)
      return { body, type: 'audio/mpeg', length: o.length === undefined ? FAKE_AUDIO.length : o.length }
    },
    async openCover(id) {
      maybeFail()
      if (!tracks.some(t => t.id === id && t.hasCover)) return null
      // In 64 KB pieces, so a cap can cut it off before its end.
      const size = o.coverBytes ?? 4
      const body = Readable.from(Array.from({ length: Math.ceil(size / 65536) }, (_, i) => Buffer.alloc(Math.min(65536, size - i * 65536), 1)))
      p.bodies.push(body)
      return { body, type: o.coverType ?? 'image/png' }
    },
  }
  return p
}

const create: CreateProvider = () => createFakeProvider()
export default create
