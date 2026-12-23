/**
 * Autoplay through the real socket handlers, database and rules. Stand-ins: the
 * music service's calls, the private music db's answers and who goes with whom.
 * The rest of the music handlers are in musicSockets.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth, withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { Channel } from '../models/Channel'
import { MusicHistory } from '../models/MusicHistory'
import { Server } from '../models/Server'
import { config } from '../config/env'
import * as musicService from '../utils/musicService'
import { forgetMusicCapabilities, refreshMusicCapabilities, type CatalogStatus, type ProviderTrack } from '../utils/musicService'
import * as musicSearch from '../utils/musicSearch'
import * as similarMusic from '../utils/similarMusic'
import type { SimilarSinger } from '../utils/similarMusic'
import type { MusicChannelView } from '../sockets/musicState'
import { cancelAllCallEnds, musicRooms, musicTrackEnded } from '../sockets/chatSocket'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

const song = (id: string, artist: string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id, title: `Title ${id}`, artist, artistId: `artist-${artist}`, album: 'Album', durationSec: 200, hasCover: true, data: `opaque-${id}`, ...over,
})
/** What the private music db has, by singer. */
let songs: ProviderTrack[]
let near: SimilarSinger[]
let status: CatalogStatus
let play: ReturnType<typeof vi.spyOn>
let close: ReturnType<typeof vi.spyOn>
let search: ReturnType<typeof vi.spyOn>
let similar: ReturnType<typeof vi.spyOn>
let warm: ReturnType<typeof vi.spyOn>
let statusSpies: ReturnType<typeof vi.spyOn>[]

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  musicRooms.clearAll()
  await resetDb()

  status = 'ready'
  songs = [song('m1', 'Ebi'), song('m2', 'Ebi'), song('m3', 'Ebi'), song('p1', 'Mina'), song('p2', 'Dara'), song('p3', 'Nima')]
  near = ['Mina', 'Dara', 'Nima'].map(name => ({ name, names: [name], titles: [] }))
  statusSpies = [
    vi.spyOn(musicService, 'catalogStatus').mockImplementation(() => status),
    vi.spyOn(musicService, 'catalogStatusFresh').mockImplementation(async () => status),
  ]
  vi.spyOn(musicSearch, 'lookupCatalog').mockImplementation(async (ids: string[]) =>
    new Map(songs.filter(s => ids.includes(s.id)).map(s => [s.id, { ...s }] as const)))
  search = vi.spyOn(musicSearch, 'autoplaySearch').mockImplementation(async (q: string) => songs.filter(s => q.includes(s.artist)))
  vi.spyOn(musicSearch, 'autoplayTop').mockImplementation(async (id: string) => songs.filter(s => s.artistId === id))
  similar = vi.spyOn(similarMusic, 'similarSingers').mockImplementation(async () => near)
  warm = vi.spyOn(similarMusic, 'warmSimilar').mockImplementation(() => {})
  play = vi.spyOn(musicService, 'musicPlayCatalog').mockResolvedValue(true)
  close = vi.spyOn(musicService, 'musicClose').mockResolvedValue(true)
})
afterEach(() => { musicRooms.clearAll(); vi.restoreAllMocks() })

const joinCall = async (u: TestUser, voiceId: string) => {
  const s = await connectSocket(sockets.url, u.token)
  open.push(s)
  const both = Promise.all([nextEvent(s, 'call:state'), nextEvent(s, 'music:state')])
  s.emit('call:join', { conversationId: voiceId, kind: 'channel' })
  await both
  return s
}

/** An owner and `n` members in a call, with the owner's song playing and the members listening. */
const crew = async (n: number, first = 'm1') => {
  const owner = await register()
  const people: TestUser[] = []
  for (let i = 0; i < n; i++) people.push(await register())
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name: 'EA' })).body
  await Server.updateOne({ _id: server.id }, { $push: { members: { $each: people.map(p => p.id) } } })
  const voice = channels.find((c: { type: string }) => c.type === 'voice')
  const so = await joinCall(owner, voice.id)
  const sp: ClientSocket[] = []
  for (const p of people) sp.push(await joinCall(p, voice.id))
  const room = `voice:${voice.id}`
  const view = () => musicRooms.view(room).channels[0] as MusicChannelView | undefined
  so.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', source: { kind: 'catalog', id: first } })
  await vi.waitFor(() => expect(view()?.now?.ref).toBe(first))
  const ch = view()!.id
  const at = { conversationId: voice.id, kind: 'channel', channelId: ch }
  for (const s of sp) s.emit('music:listen', at)
  await vi.waitFor(() => expect(view()?.listeners).toHaveLength(n))
  return { owner, people, server, voice, so, sp, room, ch, at, view }
}
type Crew = Awaited<ReturnType<typeof crew>>

/** The song that waits, which no client is told about. */
const waiting = (c: Crew) => musicRooms.get(c.room, c.ch)!.autoplay.pick
/** One step on: an Autoplay song plays. */
const autoplaying = async (n: number) => {
  const c = await crew(n)
  await vi.waitFor(() => expect(waiting(c)).not.toBeNull())
  musicTrackEnded(c.room, c.ch)
  expect(c.view()!.now).toMatchObject({ addedBy: null })
  return c
}
const add = (c: Crew, by: ClientSocket, id: string, at?: string) =>
  by.emit('music:queue', { ...c.at, source: { kind: 'catalog', id }, ...(at ? { at } : {}) })

describe('carrying on', () => {
  it('goes on when the queue runs out', async () => {
    const c = await crew(1)
    await vi.waitFor(() => expect(waiting(c)).not.toBeNull())
    play.mockClear()
    const told = new Promise<MusicChannelView>(done => c.sp[0].on('music:state', v => {
      if (v.channels[0]?.now?.addedBy === null) done(v.channels[0])
    }))
    musicTrackEnded(c.room, c.ch)

    const view = await told
    expect(['p1', 'p2', 'p3']).toContain(view.now!.ref)
    expect(view).toMatchObject({ autoplay: true, autoplayable: true, autoplaySeed: 'Ebi', autoplayNote: null, now: { addedBy: null } })
    expect(play).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledWith(c.room, c.ch, expect.objectContaining({ id: view.now!.ref, data: `opaque-${view.now!.ref}` }), 0)
    // The history says nobody added it, and its picture can be fetched.
    await vi.waitFor(async () => {
      const { entries } = (await app().get(`/music/history/${c.voice.id}`).set(auth(c.owner))).body
      expect(entries[0]).toMatchObject({ ref: view.now!.ref, addedBy: null, coverPath: `/music/cover/catalog/${view.now!.ref}` })
    })
  })

  it('never plays what this voice channel played lately', async () => {
    songs = [song('m1', 'Ebi'), song('p1', 'Mina'), song('p2', 'Mina')]
    near = [{ name: 'Mina', names: ['Mina'], titles: [] }]
    const c = await crew(0)
    const voice = await Channel.findById(c.voice.id)
    await vi.waitFor(async () => expect(await MusicHistory.countDocuments()).toBe(1))
    await MusicHistory.updateOne({ voiceChannelId: voice!._id }, { $push: { entries: { kind: 'catalog', ref: 'p1', title: 'x', artist: 'Mina', playedAt: new Date() } } })
    c.so.emit('music:listen', c.at)
    await vi.waitFor(() => expect(waiting(c)).toMatchObject({ id: 'p2' }))
  })

  it('nor another copy of it: a member\'s own upload of the song counts', async () => {
    songs = [song('m1', 'Ebi'), song('p1', 'Mina', { title: 'Window (Remastered)' }), song('p2', 'Mina')]
    near = [{ name: 'Mina', names: ['Mina'], titles: ['Window'] }]
    const c = await crew(0)
    await vi.waitFor(async () => expect(await MusicHistory.countDocuments()).toBe(1))
    await MusicHistory.updateOne({ voiceChannelId: c.voice.id }, { $push: { entries: { kind: 'library', ref: 'u1', title: 'Window', artist: 'Mina', playedAt: new Date() } } })
    c.so.emit('music:listen', c.at)
    await vi.waitFor(() => expect(waiting(c)).toMatchObject({ id: 'p2' }))
  })

  it('starts learning who goes with a singer when a person\'s song starts, and not for its own', async () => {
    const c = await crew(1)
    expect(warm).toHaveBeenCalledTimes(1)
    expect(warm).toHaveBeenCalledWith({ artist: 'Ebi', latinArtist: null, artistId: 'artist-Ebi' })
    await vi.waitFor(() => expect(waiting(c)).not.toBeNull())
    musicTrackEnded(c.room, c.ch)
    expect(warm).toHaveBeenCalledTimes(1)
  })

  it('a stop still on its way to the service does not hit the song that starts after it', async () => {
    const c = await crew(1)
    near = []; songs = []                                 // nothing to be found while m1 plays
    c.sp[0].emit('music:autoplay', { ...c.at, on: false })
    await vi.waitFor(() => expect(c.view()!.autoplay).toBe(false))
    let stopped: (ok: boolean) => void = () => {}
    close.mockImplementation(() => new Promise(r => { stopped = r }))
    c.sp[0].emit('music:skip', c.at)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    songs = [song('m9', 'Ebi')]
    play.mockClear()
    c.sp[0].emit('music:autoplay', { ...c.at, on: true })
    await vi.waitFor(() => expect(c.view()!.now?.ref).toBe('m9'))
    await new Promise(r => setTimeout(r, 100))
    expect(play).not.toHaveBeenCalled()
    stopped(true)
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
  })
})

describe('people come first', () => {
  it.each([undefined, 'next', 'now'])('a song added during an Autoplay song starts at once (at: %s), whoever adds it and whatever the vote rule', async where => {
    const c = await autoplaying(4)
    play.mockClear()
    add(c, c.sp[0], 'm2', where)
    await vi.waitFor(() => expect(c.view()!.now).toMatchObject({ ref: 'm2', addedBy: c.people[0].id }))
    expect(c.view()).toMatchObject({ queued: 0, vote: null })
    expect(play.mock.calls.map((a: unknown[]) => (a[2] as { id: string }).id)).toEqual(['m2'])
  })

  it('two songs added together: the first starts, the second waits', async () => {
    const c = await autoplaying(1)
    add(c, c.sp[0], 'm2')
    add(c, c.sp[0], 'm3')
    await vi.waitFor(() => expect(c.view()!.queued).toBe(1))
    expect(c.view()!.now!.ref).toBe('m2')
    expect(c.view()!.queue[0].ref).toBe('m3')
  })

  it('after a step back to an Autoplay song, a new song waits behind the ones already waiting', async () => {
    const c = await autoplaying(2)
    add(c, c.sp[0], 'm2'); add(c, c.sp[1], 'm3')
    await vi.waitFor(() => expect(c.view()!.queued).toBe(1))
    c.sp[0].emit('music:previous', c.at)
    await vi.waitFor(() => expect(c.view()!.now!.addedBy).toBeNull())
    expect(c.view()!.queue.map(e => e.ref)).toEqual(['m2', 'm3'])
    add(c, c.so, 'm1')
    await vi.waitFor(() => expect(c.view()!.queued).toBe(3))
    expect(c.view()!.now!.addedBy).toBeNull()
    expect(c.view()!.queue[0].ref).toBe('m2')
  })

  it('anyone with control skips an Autoplay song alone, with four listening', async () => {
    const c = await autoplaying(4)
    await vi.waitFor(() => expect(waiting(c)).not.toBeNull())
    const was = c.view()!.now!.id
    c.sp[2].emit('music:skip', { ...c.at, entryId: was })
    await vi.waitFor(() => expect(c.view()!.now?.id).not.toBe(was))
    expect(c.view()!.vote).toBeNull()
    expect(c.view()!.lastChange?.why).toBe('skip')
  })

  it('a person\'s song still needs the vote', async () => {
    const c = await crew(4)
    c.sp[2].emit('music:skip', c.at)
    await vi.waitFor(() => expect(c.view()!.vote).not.toBeNull())
    expect(c.view()!.now!.ref).toBe('m1')
  })
})

describe('the switch', () => {
  it('needs control, and takes nothing but true or false', async () => {
    const c = await crew(1)
    const outsider = await register()
    await Server.updateOne({ _id: c.server.id }, { $push: { members: outsider.id } })
    const s = await joinCall(outsider, c.voice.id)
    const refused = nextEvent(s, 'music:error')
    s.emit('music:autoplay', { ...c.at, on: false })
    expect(await refused).toEqual({ reason: 'Only people listening can change this channel.', channelId: c.ch })
    expect(c.view()!.autoplay).toBe(true)

    for (const on of ['false', 0, undefined]) {
      const odd = nextEvent(c.sp[0], 'music:error')
      c.sp[0].emit('music:autoplay', { ...c.at, on })
      expect((await odd).reason).toBe('That is not an Autoplay setting.')
    }
    c.sp[0].emit('music:autoplay', { ...c.at, on: false })
    await vi.waitFor(() => expect(c.view()!.autoplay).toBe(false))
    expect(waiting(c)).toBeNull()
  })

  it('off and on again in a silent channel starts it', async () => {
    songs = [song('m1', 'Ebi')]; near = []
    const c = await crew(1)
    musicTrackEnded(c.room, c.ch)
    await vi.waitFor(() => expect(c.view()!.autoplayNote).toBe('ran-out'))
    songs = [song('m1', 'Ebi'), song('m2', 'Ebi')]
    for (const on of [false, true]) c.sp[0].emit('music:autoplay', { ...c.at, on })
    await vi.waitFor(() => expect(c.view()!.now).toMatchObject({ ref: 'm2', addedBy: null }))
    expect(play).toHaveBeenLastCalledWith(c.room, c.ch, expect.objectContaining({ id: 'm2' }), 0)
  })
})

describe('an instance without the private music db', () => {
  it('asks nobody anything', async () => {
    const lookups = config.music.autoplayLookup
    config.music.autoplayLookup = true
    similar.mockRestore(); warm.mockRestore()
    const outside = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no'))
    try {
      status = 'ready'
      const c = await crew(0)
      status = 'absent'
      outside.mockClear(); search.mockClear()
      c.so.emit('music:listen', c.at)
      c.so.emit('music:queue', { ...c.at, url: 'https://cdn.example.com/a.mp3' })
      await vi.waitFor(() => expect(c.view()!.queued).toBe(1))
      musicTrackEnded(c.room, c.ch); musicTrackEnded(c.room, c.ch)
      await new Promise(r => setTimeout(r, 100))
      expect(c.view()!.now).toBeNull()
      expect('autoplayable' in c.view()!).toBe(false)
      expect(search).not.toHaveBeenCalled()
      expect(outside.mock.calls.map(([u]) => String(u)).filter(u => /musicbrainz|listenbrainz/.test(u))).toEqual([])
    } finally {
      config.music.autoplayLookup = lookups
    }
  })
})

describe('the private music db coming and going', () => {
  let service: http.Server
  let catalog: CatalogStatus
  const saved = { url: config.music.url, secret: config.music.secret }
  beforeEach(async () => {
    statusSpies.forEach(s => s.mockRestore())
    service = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, pause: true, catalog }))
    })
    await new Promise<void>(r => service.listen(0, '127.0.0.1', () => r()))
    Object.assign(config.music, { url: `http://127.0.0.1:${(service.address() as AddressInfo).port}`, secret: 'stub-secret' })
    forgetMusicCapabilities()
  })
  afterEach(async () => {
    Object.assign(config.music, saved)
    forgetMusicCapabilities()
    await new Promise<void>(r => service.close(() => r()))
  })

  it('the switch appears when it becomes ready and stays while it is only away, without anyone touching the room', async () => {
    catalog = 'ready'
    await refreshMusicCapabilities()
    const c = await crew(1)
    const seen: (true | undefined)[] = []
    c.so.on('music:state', v => seen.push(v.channels[0].autoplayable))

    catalog = 'absent'
    await refreshMusicCapabilities()
    await vi.waitFor(() => expect(seen).toEqual([undefined]))

    catalog = 'ready'
    await refreshMusicCapabilities()
    await vi.waitFor(() => expect(seen).toEqual([undefined, true]))

    catalog = 'unavailable'
    await refreshMusicCapabilities()
    await vi.waitFor(() => expect(seen).toEqual([undefined, true, true]))
  })
})
