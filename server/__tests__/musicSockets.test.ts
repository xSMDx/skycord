/**
 * The music socket handlers, against a real socket server and database.
 *
 * `musicState.test.ts` covers the state machine on its own. This covers the
 * part that only exists when a socket is involved: the gate. Every music
 * event requires the member to be IN the call right now, checked server-side
 * against `activeCalls` — and since v1 has no roles, that membership check is
 * the entire permission model, which makes it worth testing from the outside.
 */
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { Types } from 'mongoose'
import { Readable } from 'stream'
import http from 'http'
import type { AddressInfo } from 'net'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import * as musicAccess from '../utils/musicAccess'
import { applyMusicSettings } from '../utils/musicSettings'
import { DEFAULT_MUSIC_SETTINGS } from '../sockets/musicRules'
import { PERMISSIONS, serializeBits } from '../permissions'
import { Track } from '../models/Track'
import { trackStore } from '../utils/trackStore'
import { config } from '../config/env'
import * as musicService from '../utils/musicService'
import { forgetMusicCapabilities, type ProviderTrack } from '../utils/musicService'
import * as musicSearch from '../utils/musicSearch'
import { MusicHistory } from '../models/MusicHistory'
import { cancelAllCallEnds, dropFromCall, musicRooms, musicTrackEnded } from '../sockets/chatSocket'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []
const track = (s: ClientSocket) => { open.push(s); return s }

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  // Not just the pending closes: the channels themselves, or they count
  // against the instance-wide cap for every test after the one that made
  // them.
  musicRooms.clearAll()
  await resetDb()
})

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'EA' })).body

const seed = async (a: TestUser, b?: TestUser) => {
  const { server, channels } = await mkServer(a)
  if (b) await Server.updateOne({ _id: server.id }, { $push: { members: b.id } })
  const voice = channels.find((c: { type: string }) => c.type === 'voice')
  return { server, voice }
}

const MP3 = 'https://cdn.example.com/a.mp3'

interface MusicView {
  channels: { id: string; name: string; now: { url: string } | null; queued: number; listeners: string[] }[]
}

/**
 * Wait for a `music:state` that SAYS something, rather than for the next one.
 *
 * Several broadcasts are usually in flight — every create fans out to
 * everyone in the call — so "the next event" is whichever happened to be
 * mid-air, not the one the assertion is about. That cost a debugging round
 * here: the server state was correct and the broadcast caught was the
 * previous one.
 */
const musicStateWhere = (
  s: ClientSocket,
  want: (v: MusicView) => boolean,
  ms = 3000,
): Promise<MusicView> =>
  new Promise((resolve, reject) => {
    const on = (v: MusicView) => {
      if (!want(v)) return
      clearTimeout(timer); s.off('music:state', on); resolve(v)
    }
    const timer = setTimeout(() => {
      s.off('music:state', on); reject(new Error(`no matching music:state within ${ms}ms`))
    }, ms)
    s.on('music:state', on)
  })

/**
 * Join a voice channel with a socket that is already connected, and wait until
 * the join has finished talking.
 *
 * A join answers twice, back to back: `call:state` to everyone, then the
 * newcomer's own `music:state`. Resolving on the first left the second in
 * flight, and the next `nextEvent(s, 'music:state')` in a test caught THAT --
 * the join's empty list, not the change the test had just made. Both are
 * awaited here, registered before the emit so neither can be missed.
 */
const joinCall = async (s: ClientSocket, channelId: string) => {
  const call  = nextEvent(s, 'call:state')
  const music = nextEvent(s, 'music:state')
  s.emit('call:join', { conversationId: channelId, kind: 'channel' })
  await Promise.all([call, music])
  return s
}

/** Tune a socket into a music channel and wait until the room says so. */
const tuneIn = async (watch: ClientSocket, who: ClientSocket, voiceId: string, channelId: string, count: number) => {
  who.emit('music:listen', { conversationId: voiceId, kind: 'channel', channelId })
  await musicStateWhere(watch, v => v.channels.find(c => c.id === channelId)?.listeners.length === count)
}

/** In a voice channel, with a socket, ready to use music. */
const inCall = async (u: TestUser, channelId: string) =>
  joinCall(track(await connectSocket(sockets.url, u.token)), channelId)

describe('the join helper', () => {
  it("leaves nothing of the join's own in flight when it returns", async () => {
    // A join answers twice, back to back: call:state, then the newcomer's own
    // music:state. The second is easy to catch by accident as "the next
    // music:state" in a test that has just changed something. To make the gap
    // between the two deterministic, this client delivers music:state late
    // -- which is all a slow link or a split packet does on a bad run.
    const a = await register()
    const { voice } = await seed(a)
    const s = track(await connectSocket(sockets.url, a.token))
    const deliver = (s as any).onevent.bind(s)
    ;(s as any).onevent = (packet: { data: unknown[] }) =>
      packet.data[0] === 'music:state' ? void setTimeout(() => deliver(packet), 60) : deliver(packet)

    await joinCall(s, voice.id)

    const stray: unknown[] = []
    s.on('music:state', v => stray.push(v))
    await new Promise(r => setTimeout(r, 200))
    expect(stray).toEqual([])
  })
})

describe('the gate', () => {
  it('ignores a member who is not in the call', async () => {
    const a = await register(), b = await register()
    const { voice } = await seed(a, b)
    const ana = await inCall(a, voice.id)

    // b is connected but never joined the call.
    const ben = track(await connectSocket(sockets.url, b.token))
    ben.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Sneaky', url: MP3 })
    await new Promise(r => setTimeout(r, 300))

    expect(musicRooms.view(`voice:${voice.id}`).channels).toHaveLength(0)
    void ana
  })

  it('stops accepting events once a member leaves the call', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const ana = await inCall(a, voice.id)

    const created = nextEvent(ana, 'music:state')
    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: MP3 })
    const id = (await created).channels[0].id

    ana.emit('call:leave', { conversationId: voice.id, kind: 'channel' })
    await new Promise(r => setTimeout(r, 200))

    ana.emit('music:skip', { conversationId: voice.id, kind: 'channel', channelId: id })
    await new Promise(r => setTimeout(r, 300))
    // Still the track it was created with: the skip was refused, silently,
    // because a member who has left is not a member who can act.
    expect(musicRooms.view(`voice:${voice.id}`).channels[0]?.now?.url).toBe(MP3)
  })
})

describe('creating and tuning in', () => {
  it('creates a channel and tells everyone in the call', async () => {
    const a = await register(), b = await register()
    const { voice } = await seed(a, b)
    const ana = await inCall(a, voice.id)
    const ben = await inCall(b, voice.id)

    const seen = nextEvent(ben, 'music:state')
    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: MP3 })
    const state = await seen

    expect(state.channels).toHaveLength(1)
    expect(state.channels[0].name).toBe('Chill')
    expect(state.channels[0].now.url).toBe(MP3)
    // The creator is not a listener — starting it and hearing it are two
    // decisions.
    expect(state.channels[0].listeners).toEqual([])
  })

  it('two members on two channels, both listed for both of them', async () => {
    const a = await register(), b = await register()
    const { voice } = await seed(a, b)
    const ana = await inCall(a, voice.id)
    const ben = await inCall(b, voice.id)

    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: MP3 })
    const first = (await nextEvent(ana, 'music:state')).channels[0].id
    ben.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Metal', url: MP3 })
    await nextEvent(ana, 'music:state')

    ana.emit('music:listen', { conversationId: voice.id, kind: 'channel', channelId: first })
    const after = await musicStateWhere(ben, s => s.channels.some(c => c.listeners.length > 0))

    // This is the feature in one assertion: both members see both channels,
    // and who is on which.
    expect(after.channels).toHaveLength(2)
    const chill = after.channels.find((c: { name: string }) => c.name === 'Chill')
    expect(chill.listeners).toEqual([a.id])
  })

  it('tuning into a second channel leaves the first', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const ana = await inCall(a, voice.id)

    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'A', url: MP3 })
    const one = (await nextEvent(ana, 'music:state')).channels[0].id
    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'B', url: MP3 })
    const two = (await nextEvent(ana, 'music:state')).channels.find((c: { name: string }) => c.name === 'B').id

    ana.emit('music:listen', { conversationId: voice.id, kind: 'channel', channelId: one })
    await nextEvent(ana, 'music:state')
    ana.emit('music:listen', { conversationId: voice.id, kind: 'channel', channelId: two })
    const after = await nextEvent(ana, 'music:state')

    expect(after.channels.find((c: { id: string }) => c.id === one).listeners).toEqual([])
    expect(after.channels.find((c: { id: string }) => c.id === two).listeners).toEqual([a.id])
  })
})

describe('refusals reach the asker and nobody else', () => {
  it('a bad url is refused with a reason', async () => {
    const a = await register(), b = await register()
    const { voice } = await seed(a, b)
    const ana = await inCall(a, voice.id)
    const ben = await inCall(b, voice.id)

    let benSaw = false
    ben.on('music:error', () => { benSaw = true })

    const err = nextEvent(ana, 'music:error')
    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: 'https://example.com/page.html' })
    expect((await err).reason).toMatch(/audio/i)

    await new Promise(r => setTimeout(r, 200))
    expect(benSaw).toBe(false)
    expect(musicRooms.view(`voice:${voice.id}`).channels).toHaveLength(0)
  })

  it('a bad name is refused', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const ana = await inCall(a, voice.id)
    const err = nextEvent(ana, 'music:error')
    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: '   ', url: MP3 })
    expect((await err).reason).toMatch(/name/i)
  })
})

describe('leaving', () => {
  it('leaving the call drops you from the channel you were listening to', async () => {
    const a = await register(), b = await register()
    const { voice } = await seed(a, b)
    const ana = await inCall(a, voice.id)
    const ben = await inCall(b, voice.id)

    ana.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: MP3 })
    const id = (await nextEvent(ben, 'music:state')).channels[0].id
    ana.emit('music:listen', { conversationId: voice.id, kind: 'channel', channelId: id })
    expect((await nextEvent(ben, 'music:state')).channels[0].listeners).toEqual([a.id])

    const after = nextEvent(ben, 'music:state')
    ana.emit('call:leave', { conversationId: voice.id, kind: 'channel' })
    expect((await after).channels[0].listeners).toEqual([])
    // The channel itself survives — it has its own grace period, so coming
    // straight back finds it still playing.
    expect((await nextEvent(ben, 'music:state').catch(() => null)) ?? { channels: [{}] }).toBeTruthy()
    expect(musicRooms.view(`voice:${voice.id}`).channels).toHaveLength(1)
  })
})

describe('library tracks', () => {
  // A library track travels as an id, never as a URL: the server checks the
  // caller owns it and the service composes the address itself. The checks
  // below are the ownership half, which is the only thing standing between
  // a guessed id and somebody else's file playing to a room.
  const giveTrack = async (owner: TestUser, title = 'Blue Monday') => {
    const ownerId = new Types.ObjectId(owner.id)
    const stored = await trackStore.put(Readable.from([Buffer.from('bytes')]), {
      ownerId, mimeType: 'audio/webm',
    })
    const doc = await Track.create({
      ownerId, title, artist: 'New Order', album: 'PCL',
      durationSec: 270, bytes: stored.bytes, store: stored.ref,
      source: 'upload', scan: 'skipped',
    })
    return String(doc._id)
  }

  it('starts a channel from a track you own, and shows its title', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const id = await giveTrack(a, 'Temporary Secretary')

    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', trackId: id })
    const v = await musicStateWhere(sa, x => x.channels.length === 1)

    expect(v.channels[0].name).toBe('Chill')
    // The client renders this; a bare link has no title and a library track
    // should never need one looked up.
    expect(v.channels[0].now?.title).toBe('Temporary Secretary')
    // And no URL leaks into the room for a library track.
    expect(v.channels[0].now?.url).toBeNull()
  })

  it('refuses a track belonging to somebody else', async () => {
    const a = await register()
    const b = await register()
    const { voice } = await seed(a, b)
    const sb = await inCall(b, voice.id)
    const theirs = await giveTrack(a, 'Private')

    sb.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Nope', trackId: theirs })
    const err = await nextEvent(sb, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/no such track/i)
    expect(musicRooms.channelsHere(`voice:${voice.id}`)).toBe(0)
  })

  it('says the same thing for a track that does not exist', async () => {
    // Otherwise this is a way to find out which ids are real.
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)

    sa.emit('music:create', {
      conversationId: voice.id, kind: 'channel', name: 'Nope',
      trackId: new Types.ObjectId().toHexString(),
    })
    const err = await nextEvent(sa, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/no such track/i)
  })

  it('refuses an id that is not an id, without asking the database', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)

    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Nope', trackId: 'drop table' })
    const err = await nextEvent(sa, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/no such track/i)
  })

  it('queues a library track behind a link, and keeps both kinds straight', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const id = await giveTrack(a, 'Second')

    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Mix', url: MP3 })
    const made = await musicStateWhere(sa, x => x.channels.length === 1)
    const ch = made.channels[0].id

    sa.emit('music:queue', { conversationId: voice.id, kind: 'channel', channelId: ch, trackId: id })
    const queued = await musicStateWhere(sa, x => x.channels[0]?.queued === 1)
    expect(queued.channels[0].now?.url).toBe(MP3)

    // Skipping advances onto the library track — the branch that decides
    // whether to send a URL or an id runs again here, and used to exist in
    // three copies.
    sa.emit('music:skip', { conversationId: voice.id, kind: 'channel', channelId: ch })
    const next = await musicStateWhere(sa, x => x.channels[0]?.now?.title === 'Second')
    expect(next.channels[0].now?.url).toBeNull()
    expect(next.channels[0].queued).toBe(0)
  })

  it('advances the queue when a track ends on its own', async () => {
    // What the service reports over the internal endpoint. The same branch
    // again, reached from the other direction.
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const id = await giveTrack(a, 'Up Next')

    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Mix', url: MP3 })
    const made = await musicStateWhere(sa, x => x.channels.length === 1)
    const ch = made.channels[0].id
    sa.emit('music:queue', { conversationId: voice.id, kind: 'channel', channelId: ch, trackId: id })
    await musicStateWhere(sa, x => x.channels[0]?.queued === 1)

    musicTrackEnded(`voice:${voice.id}`, ch)
    const after = await musicStateWhere(sa, x => x.channels[0]?.now?.title === 'Up Next')
    expect(after.channels[0].queued).toBe(0)
  })
})

describe('moving through a shared song', () => {
  // Anyone in the call may move the song or play a queued one now, as anyone
  // may skip: a shared channel has one position and it belongs to the room.
  const giveTrack = async (owner: TestUser, title: string) => {
    const ownerId = new Types.ObjectId(owner.id)
    const stored = await trackStore.put(Readable.from([Buffer.from('bytes')]), { ownerId, mimeType: 'audio/webm' })
    const doc = await Track.create({
      ownerId, title, artist: 'New Order', album: 'PCL',
      durationSec: 270, bytes: stored.bytes, store: stored.ref, source: 'upload', scan: 'skipped',
    })
    return String(doc._id)
  }
  type Now = { title?: string; elapsedMs?: number } | null
  type Ch = { id: string; now: Now; queue: { id: string; title: string | null }[] }
  const chans = (v: MusicView) => v.channels as unknown as Ch[]

  it('seek moves the song for everyone, not only the one who asked', async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id); const sb = await inCall(b, voice.id)
    const id = await giveTrack(a, 'Long One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: id })
    const v = await musicStateWhere(sb, x => x.channels.length === 1)
    await tuneIn(sa, sb, voice.id, v.channels[0].id, 1)     // changing a channel takes listening to it
    sb.emit('music:seek', { conversationId: voice.id, kind: 'channel', channelId: v.channels[0].id, sec: 120 })
    const after = await musicStateWhere(sa, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 119_000)
    expect(chans(after)[0].now!.elapsedMs!).toBeLessThan(125_000)
  })

  it('refuses a seek that is not a number, to the asker', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const id = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: id })
    const v = await musicStateWhere(sa, x => x.channels.length === 1)
    sa.emit('music:seek', { conversationId: voice.id, kind: 'channel', channelId: v.channels[0].id, sec: 'soon' })
    const err = await nextEvent(sa, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/point in the song/i)
  })

  it('play now plays that entry for everyone and keeps the rest', async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id); const sb = await inCall(b, voice.id)
    const one = await giveTrack(a, 'One'); const two = await giveTrack(a, 'Two'); const three = await giveTrack(a, 'Three')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    const v = await musicStateWhere(sa, x => x.channels.length === 1)
    const ch = v.channels[0].id
    sa.emit('music:queue', { conversationId: voice.id, kind: 'channel', channelId: ch, trackId: two })
    await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
    sa.emit('music:queue', { conversationId: voice.id, kind: 'channel', channelId: ch, trackId: three })
    const q = await musicStateWhere(sb, x => chans(x)[0]?.queue.length === 2)
    const third = chans(q)[0].queue[1]
    expect(third.title).toBe('Three')
    await tuneIn(sa, sb, voice.id, ch, 1)
    sb.emit('music:play-now', { conversationId: voice.id, kind: 'channel', channelId: ch, entryId: third.id })
    const after = await musicStateWhere(sa, x => chans(x)[0]?.now?.title === 'Three')
    expect(chans(after)[0].queue.map(e => e.title)).toEqual(['Two'])
  })

  it('refuses play-now for an entry that is gone', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const id = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: id })
    const v = await musicStateWhere(sa, x => x.channels.length === 1)
    sa.emit('music:play-now', { conversationId: voice.id, kind: 'channel', channelId: v.channels[0].id, entryId: 'gone' })
    const err = await nextEvent(sa, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/not in the queue/i)
  })
})

describe('arriving in a call where music is already playing', () => {
  // A member who joins mid-song used to see "nothing playing" until the next
  // change — a skip, a queue, the song ending. With a four-minute song that
  // is four minutes of a room that looks silent while everyone listens.
  const startChannel = async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id)
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'Chill', url: MP3 })
    await musicStateWhere(sa, x => x.channels.length === 1)
    return { b, voice }
  }

  it('tells a newcomer what is playing the moment they join', async () => {
    const { b, voice } = await startChannel()
    // Connected after the last broadcast, so nothing reached this socket yet.
    const sb = track(await connectSocket(sockets.url, b.token))
    const told = musicStateWhere(sb, x => x.channels.length === 1)
    sb.emit('call:join', { conversationId: voice.id, kind: 'channel' })
    expect((await told).channels[0].name).toBe('Chill')
  })

  it('tells someone coming back from a dropped connection too', async () => {
    const { b, voice } = await startChannel()
    const sb = track(await connectSocket(sockets.url, b.token))
    const told = musicStateWhere(sb, x => x.channels.length === 1)
    sb.emit('call:rejoin', { conversationId: voice.id, kind: 'channel' })
    expect((await told).channels[0].name).toBe('Chill')
  })
})

describe('going back, from the socket', () => {
  const giveTrack = async (owner: TestUser, title: string) => {
    const ownerId = new Types.ObjectId(owner.id)
    const stored = await trackStore.put(Readable.from([Buffer.from('bytes')]), { ownerId, mimeType: 'audio/webm' })
    const doc = await Track.create({
      ownerId, title, artist: 'X', album: 'Y', durationSec: 270,
      bytes: stored.bytes, store: stored.ref, source: 'upload', scan: 'skipped',
    })
    return String(doc._id)
  }
  type Ch = { id: string; now: { title?: string } | null; queue: { title: string | null }[]; previous: boolean }
  const chans = (v: MusicView) => v.channels as unknown as Ch[]

  it('anyone in the call can go back, and everyone hears it', async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id); const sb = await inCall(b, voice.id)
    const one = await giveTrack(a, 'One'); const two = await giveTrack(a, 'Two')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    const ch = (await musicStateWhere(sa, x => x.channels.length === 1)).channels[0].id
    sa.emit('music:queue', { conversationId: voice.id, kind: 'channel', channelId: ch, trackId: two })
    await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
    sa.emit('music:skip', { conversationId: voice.id, kind: 'channel', channelId: ch })
    await musicStateWhere(sb, x => chans(x)[0]?.now?.title === 'Two' && chans(x)[0].previous)
    await tuneIn(sa, sb, voice.id, ch, 1)
    sb.emit('music:previous', { conversationId: voice.id, kind: 'channel', channelId: ch })
    const back = await musicStateWhere(sa, x => chans(x)[0]?.now?.title === 'One')
    expect(chans(back)[0].queue.map(e => e.title)).toEqual(['Two'])
  })

  it('says so when there is nothing to go back to', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const one = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    const ch = (await musicStateWhere(sa, x => x.channels.length === 1)).channels[0].id
    sa.emit('music:previous', { conversationId: voice.id, kind: 'channel', channelId: ch })
    const err = await nextEvent(sa, 'music:error') as { reason: string }
    expect(err.reason).toMatch(/nothing played before/i)
  })
})

describe('pausing a shared song', () => {
  // Pause needs the music service to hold the song, so these run against a
  // stand-in service on a real port: it records what it was asked and
  // answers whatever status a test sets — one status, or a sequence whose
  // last entry then repeats — optionally holding the answer until a test
  // lets it go. The server is told about it the way a host tells it,
  // through the music config.
  const stub = {
    calls: [] as { path: string; body: Record<string, unknown> }[],
    status: {} as Record<string, number | number[]>,
    hold: {} as Record<string, Promise<void>>,
  }
  let service: http.Server
  const saved = { url: config.music.url, secret: config.music.secret }

  beforeAll(async () => {
    service = http.createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', async () => {
        const path = new URL(req.url ?? '/', 'http://music').pathname
        let body: Record<string, unknown> = {}
        try { body = raw ? JSON.parse(raw) : {} } catch { /* recorded as empty */ }
        stub.calls.push({ path, body })
        if (stub.hold[path]) await stub.hold[path]
        const set = stub.status[path]
        const status = Array.isArray(set) ? (set.length > 1 ? set.shift()! : set[0]) : (set ?? 200)
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(path === '/capabilities' && status === 200 ? { ok: true, pause: true } : { ok: status === 200 }))
      })
    })
    await new Promise<void>(r => service.listen(0, '127.0.0.1', () => r()))
    Object.assign(config.music, {
      url: `http://127.0.0.1:${(service.address() as AddressInfo).port}`,
      secret: 'stub-secret',
    })
  })
  afterAll(async () => {
    Object.assign(config.music, saved)
    forgetMusicCapabilities()
    await new Promise<void>(r => service.close(() => r()))
  })
  beforeEach(() => {
    stub.calls.length = 0
    stub.status = {}
    stub.hold = {}
    forgetMusicCapabilities()
  })

  const giveTrack = async (owner: TestUser, title: string) => {
    const ownerId = new Types.ObjectId(owner.id)
    const stored = await trackStore.put(Readable.from([Buffer.from('bytes')]), { ownerId, mimeType: 'audio/webm' })
    const doc = await Track.create({
      ownerId, title, artist: 'X', album: 'Y', durationSec: 270,
      bytes: stored.bytes, store: stored.ref, source: 'upload', scan: 'skipped',
    })
    return String(doc._id)
  }
  type Ch = {
    id: string; now: { title?: string; elapsedMs?: number } | null
    queue: { title: string | null }[]; queued: number; paused?: boolean; pausable?: boolean
  }
  const chans = (v: MusicView) => v.channels as unknown as Ch[]
  const paths = () => stub.calls.map(c => c.path)
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  /** Two members in a call with a song playing that the service says it can pause. */
  const playing = async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id); const sb = await inCall(b, voice.id)
    const one = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    const v = await musicStateWhere(sb, x => chans(x)[0]?.pausable === true)
    const ch = v.channels[0].id
    const at = { conversationId: voice.id, kind: 'channel', channelId: ch }
    // Both are listening: pause, resume, seek and skip all need control, and
    // two listeners keep a skip instant.
    await tuneIn(sa, sa, voice.id, ch, 1)
    await tuneIn(sa, sb, voice.id, ch, 2)
    return { a, b, sa, sb, voice, ch, at, room: `voice:${voice.id}` }
  }

  it('pause and resume reach everyone, and the service is asked first', async () => {
    const { sa, sb, ch, at, room } = await playing()
    stub.calls.length = 0
    sb.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
    expect(stub.calls).toContainEqual({ path: '/pause', body: { room, channelId: ch } })

    sa.emit('music:resume', at)
    await musicStateWhere(sb, x => chans(x)[0]?.paused === false)
    expect(stub.calls).toContainEqual({ path: '/resume', body: { room, channelId: ch } })
    // Released where the service held it, not started over.
    expect(paths()).not.toContain('/play-track')
  })

  it('a refused service call refuses the pause and broadcasts nothing', async () => {
    const { sa, sb, at, room } = await playing()
    stub.status['/pause'] = 500
    await sleep(200)                                   // let the listening broadcasts land first
    let benSaw = 0
    sb.on('music:state', () => { benSaw++ })
    const err = nextEvent(sa, 'music:error')
    sa.emit('music:pause', at)
    expect((await err).reason).toMatch(/could not be paused/i)
    await sleep(300)
    expect(benSaw).toBe(0)
    expect(musicRooms.view(room).channels[0].paused).toBe(false)
  })

  it('a refused resume leaves it paused', async () => {
    const { sa, at, room } = await playing()
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
    stub.status['/resume'] = 500
    const err = nextEvent(sa, 'music:error')
    sa.emit('music:resume', at)
    expect((await err).reason).toMatch(/could not be resumed/i)
    expect(musicRooms.view(room).channels[0].paused).toBe(true)
  })

  it('a refused pause or resume names its channel, so the client settles only that one', async () => {
    // Additive: `reason` is unchanged. The client keeps one pending pause per
    // channel and settles the one whose channelId the refusal carries.
    const { sa, sb, ch, at } = await playing()
    stub.status['/pause'] = 500
    let err = nextEvent(sa, 'music:error')
    sa.emit('music:pause', at)
    expect(await err).toMatchObject({ reason: expect.stringMatching(/could not be paused/i), channelId: ch })

    stub.status['/pause'] = 200
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
    stub.status['/resume'] = 500
    err = nextEvent(sa, 'music:error')
    sa.emit('music:resume', at)
    expect(await err).toMatchObject({ reason: expect.stringMatching(/could not be resumed/i), channelId: ch })

    // Refused by the rate limit, before anything else: still named.
    for (let i = 0; i < 10; i++) sb.emit('music:seek', { ...at, sec: 10 + i })
    await musicStateWhere(sb, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 19_000)
    for (const ev of ['music:pause', 'music:resume']) {
      err = nextEvent(sb, 'music:error')
      sb.emit(ev, at)
      expect(await err).toMatchObject({ reason: expect.stringMatching(/too fast/i), channelId: ch })
    }
  })

  it('an older service (no capability) → no pausable, and a pause is refused', async () => {
    // An older service has no /capabilities route and no /pause either.
    stub.status['/capabilities'] = 404
    stub.status['/pause'] = 404
    const a = await register()
    const { voice } = await seed(a)
    const sa = await inCall(a, voice.id)
    const seen: Ch[][] = []
    sa.on('music:state', (v: MusicView) => { seen.push(chans(v)) })
    const one = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    await musicStateWhere(sa, x => x.channels.length === 1)
    await sleep(300)
    expect(paths()).toContain('/capabilities')
    expect(seen.flat().some(c => 'pausable' in c)).toBe(false)
    expect(musicRooms.view(`voice:${voice.id}`).channels[0]).not.toHaveProperty('pausable')

    const err = nextEvent(sa, 'music:error')
    sa.emit('music:pause', { conversationId: voice.id, kind: 'channel', channelId: seen.flat()[0].id })
    expect((await err).reason).toMatch(/could not be paused/i)
    expect(musicRooms.view(`voice:${voice.id}`).channels[0].paused).toBe(false)
  })

  it('pause is rate-limited like seek', async () => {
    // The same bucket as seek: ten moves a minute between them, then no more.
    const { sb, at, room } = await playing()
    for (let i = 0; i < 10; i++) sb.emit('music:seek', { ...at, sec: 10 + i })
    await musicStateWhere(sb, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 19_000)
    stub.calls.length = 0
    const err = nextEvent(sb, 'music:error')
    sb.emit('music:pause', at)
    expect((await err).reason).toMatch(/too fast/i)
    await sleep(200)
    expect(paths()).not.toContain('/pause')
    expect(musicRooms.view(room).channels[0].paused).toBe(false)
  })

  it('resume is rate-limited too', async () => {
    const { sb, at } = await playing()
    sb.emit('music:pause', at)
    await musicStateWhere(sb, x => chans(x)[0]?.paused === true)
    for (let i = 0; i < 9; i++) sb.emit('music:seek', { ...at, sec: 10 + i })
    await musicStateWhere(sb, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 18_000)
    const err = nextEvent(sb, 'music:error')
    sb.emit('music:resume', at)
    expect((await err).reason).toMatch(/too fast/i)
  })

  it('a late joiner gets paused:true and the frozen elapsed', async () => {
    const a = await register(); const b = await register()
    const { voice } = await seed(a, b)
    const sa = await inCall(a, voice.id)
    const one = await giveTrack(a, 'One')
    sa.emit('music:create', { conversationId: voice.id, kind: 'channel', name: 'C', trackId: one })
    const ch = (await musicStateWhere(sa, x => chans(x)[0]?.pausable === true)).channels[0].id
    const at = { conversationId: voice.id, kind: 'channel', channelId: ch }
    sa.emit('music:seek', { ...at, sec: 60 })
    await musicStateWhere(sa, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 60_000)
    sa.emit('music:pause', at)
    const paused = await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
    const frozen = chans(paused)[0].now!.elapsedMs!
    expect(frozen).toBeGreaterThanOrEqual(60_000)

    await sleep(400)
    // Connected after every broadcast, so the join's own state is all it gets.
    const sb = track(await connectSocket(sockets.url, b.token))
    const told = musicStateWhere(sb, x => x.channels.length === 1)
    sb.emit('call:join', { conversationId: voice.id, kind: 'channel' })
    const late = chans(await told)[0]
    expect(late.paused).toBe(true)
    expect(late.now!.elapsedMs).toBe(frozen)
  })

  it('a song does not end while paused', async () => {
    // The service holds a paused song, so an end reported meanwhile is stale:
    // acting on it would skip the song somebody is about to resume.
    const { a, sa, ch, at, room } = await playing()
    const two = await giveTrack(a, 'Two')
    sa.emit('music:queue', { ...at, trackId: two })
    await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)

    musicTrackEnded(room, ch)
    await sleep(200)
    const c = musicRooms.view(room).channels[0]
    expect(c.now?.title).toBe('One')
    expect(c.paused).toBe(true)
    expect(c.queued).toBe(1)
  })

  it('resume after the service lost the song starts it again where it stopped', async () => {
    // A service restarted during the pause holds nothing; it says so with a
    // 409, and the song is started again from the room's frozen point.
    const { sa, at, room } = await playing()
    sa.emit('music:seek', { ...at, sec: 90 })
    await musicStateWhere(sa, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 90_000)
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)

    stub.calls.length = 0
    stub.status['/resume'] = 409
    sa.emit('music:resume', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === false)
    expect(paths()).toEqual(['/resume', '/play-track'])
    expect(stub.calls[1].body).toMatchObject({ room, startSec: 90 })
  })

  it('resume after the service was rolled back mid-pause starts the song again too', async () => {
    // An older service answers 404 to /resume. It cannot hold anything —
    // its restart lost the song — so this is a restart, not a failure.
    const { sa, at, room } = await playing()
    sa.emit('music:seek', { ...at, sec: 75 })
    await musicStateWhere(sa, x => (chans(x)[0]?.now?.elapsedMs ?? 0) >= 75_000)
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)

    stub.calls.length = 0
    stub.status['/resume'] = 404
    stub.status['/capabilities'] = 404
    sa.emit('music:resume', at)
    const after = await musicStateWhere(sa, x => chans(x)[0]?.paused === false)
    expect(paths().slice(0, 2)).toEqual(['/resume', '/play-track'])
    expect(stub.calls[1].body).toMatchObject({ room, startSec: 75 })
    // And Pause goes away with it: this service cannot pause.
    expect(chans(after)[0]).not.toHaveProperty('pausable')
  })

  describe('putting the service back in line after a refused commit', () => {
    // A resume the service carried out, refused by the room because a seek
    // moved the paused point while it was being asked: the room is still
    // paused, so the service is told to pause again. If that lands while the
    // next song is still starting, the service answers 409 — and the pause
    // has to be tried again, or the song plays under a room that says Paused.
    const count = (p: string) => paths().filter(x => x === p).length
    const until = async (ok: () => boolean, ms = 3000) => {
      for (let t = 0; t < ms && !ok(); t += 25) await sleep(25)
    }
    const refusedResume = async () => {
      const ctx = await playing()
      const { sa, sb, at } = ctx
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      let release = () => {}
      stub.hold['/resume'] = new Promise<void>(r => { release = r })
      stub.calls.length = 0
      const err = nextEvent(sa, 'music:error')
      sa.emit('music:resume', at)
      await until(() => paths().includes('/resume'))   // out, and held by the service
      sb.emit('music:seek', { ...at, sec: 30 })        // the paused point moves meanwhile
      await musicStateWhere(sa, x => chans(x)[0]?.now?.elapsedMs === 30_000)
      return { ...ctx, err, release }
    }

    it('retries a pause the service refuses while a song starts, until it holds', async () => {
      const { err, release, room } = await refusedResume()
      stub.status['/pause'] = [409, 409, 200]
      release()
      expect((await err).reason).toMatch(/changed while resuming/i)
      await until(() => count('/pause') >= 3)
      expect(count('/pause')).toBe(3)
      await sleep(600)
      expect(count('/pause')).toBe(3)                  // held: no more tries
      expect(musicRooms.view(room).channels[0].paused).toBe(true)
    })

    it('keeps retrying through a seek while paused: still paused, same song', async () => {
      const { sb, at, err, release } = await refusedResume()
      stub.status['/pause'] = [409, 409, 409, 200]
      release()
      await err
      await until(() => count('/pause') >= 2)
      sb.emit('music:seek', { ...at, sec: 50 })
      await until(() => count('/pause') >= 4)
      expect(count('/pause')).toBe(4)
    })

    it('stops retrying once the room is no longer paused on that song', async () => {
      const { sb, at, err, release } = await refusedResume()
      stub.status['/pause'] = 409
      release()
      await err
      await until(() => count('/pause') >= 2)
      sb.emit('music:skip', at)                        // nothing queued: the song is over
      await musicStateWhere(sb, x => chans(x)[0]?.now === null)
      await sleep(300)
      const settled = count('/pause')
      await sleep(700)
      expect(count('/pause')).toBe(settled)
    })
  })

  describe('two people pressing at once', () => {
    // Both presses pass the check while the service is being asked for the
    // first. One pause or resume is in flight per channel; the other waits
    // for it, and finding the room already the way it asked is a success,
    // not "It is already paused."
    const count = (p: string) => paths().filter(x => x === p).length
    const until = async (ok: () => boolean, ms = 3000) => {
      for (let t = 0; t < ms && !ok(); t += 25) await sleep(25)
    }
    const errorsOn = (...ss: ClientSocket[]) => {
      const seen: string[] = []
      for (const s of ss) s.on('music:error', (e: { reason: string }) => seen.push(e.reason))
      return seen
    }
    const holdPath = (p: string) => {
      let release = () => {}
      stub.hold[p] = new Promise<void>(r => { release = r })
      return () => release()
    }

    it('Pause twice: the service is asked once, and nobody is told it is already paused', async () => {
      const { sa, sb, at, room } = await playing()
      const errors = errorsOn(sa, sb)
      const release = holdPath('/pause')
      stub.calls.length = 0
      sa.emit('music:pause', at); sb.emit('music:pause', at)
      await until(() => paths().includes('/pause'))
      await sleep(150)                                 // both presses are in
      release()
      await musicStateWhere(sb, x => chans(x)[0]?.paused === true)
      await sleep(300)
      expect(errors).toEqual([])
      expect(count('/pause')).toBe(1)
      expect(musicRooms.view(room).channels[0].paused).toBe(true)
    })

    it('Resume twice: the service is asked once, and nobody is told it is not paused', async () => {
      const { sa, sb, at, room } = await playing()
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      const errors = errorsOn(sa, sb)
      const release = holdPath('/resume')
      stub.calls.length = 0
      sa.emit('music:resume', at); sb.emit('music:resume', at)
      await until(() => paths().includes('/resume'))
      await sleep(150)
      release()
      await musicStateWhere(sb, x => chans(x)[0]?.paused === false)
      await sleep(300)
      expect(errors).toEqual([])
      expect(count('/resume')).toBe(1)
      expect(musicRooms.view(room).channels[0].paused).toBe(false)
    })

    it('Resume twice after a seek while paused starts the song once', async () => {
      const { sa, sb, at } = await playing()
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      sb.emit('music:seek', { ...at, sec: 120 })
      await musicStateWhere(sa, x => chans(x)[0]?.now?.elapsedMs === 120_000)
      const errors = errorsOn(sa, sb)
      const release = holdPath('/play-track')
      stub.calls.length = 0
      sa.emit('music:resume', at); sb.emit('music:resume', at)
      await until(() => paths().includes('/play-track'))
      await sleep(150)
      release()
      await musicStateWhere(sb, x => chans(x)[0]?.paused === false)
      await sleep(300)
      expect(errors).toEqual([])
      expect(count('/play-track')).toBe(1)
    })

    it('a resume overtaken by a skip is not an error: the room is playing, as asked', async () => {
      const { a, sa, sb, at } = await playing()
      const two = await giveTrack(a, 'Two')
      sa.emit('music:queue', { ...at, trackId: two })
      await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      const errors = errorsOn(sa)
      const release = holdPath('/resume')
      stub.calls.length = 0
      sa.emit('music:resume', at)
      await until(() => paths().includes('/resume'))
      sb.emit('music:skip', at)
      await musicStateWhere(sa, x => chans(x)[0]?.now?.title === 'Two')
      release()
      await sleep(300)
      expect(errors).toEqual([])
    })

    it('a resume that must restart the song does not, once a skip has moved on', async () => {
      // The service lost the song (409), so resume would start it again — but
      // a skip landed while the service was asked. Starting the old song now
      // could reach the service after the skip's and replace the new one.
      const { a, sa, sb, at } = await playing()
      const two = await giveTrack(a, 'Two')
      sa.emit('music:queue', { ...at, trackId: two })
      await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      const errors = errorsOn(sa)
      stub.status['/resume'] = 409
      const release = holdPath('/resume')
      stub.calls.length = 0
      sa.emit('music:resume', at)
      await until(() => paths().includes('/resume'))
      sb.emit('music:skip', at)
      await musicStateWhere(sa, x => chans(x)[0]?.now?.title === 'Two')
      await until(() => count('/play-track') >= 1)
      release()
      await sleep(300)
      expect(count('/play-track')).toBe(1)            // the skip's, and only that
      expect(errors).toEqual([])
    })

    it('a second refused commit does not start a second retry loop', async () => {
      // Refused resume #1 leaves a retry loop pausing the service every
      // quarter second while it answers 409. Refused resume #2 starts the
      // loop again: one loop per channel, so the rate stays one loop's.
      const ctx = await playing()
      const { sa, sb, at } = ctx
      sa.emit('music:pause', at)
      await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
      stub.status['/pause'] = 409
      const refuse = async (path: string, sec: number) => {
        const release = holdPath(path)
        const err = nextEvent(sa, 'music:error')
        const before = count(path)
        sa.emit('music:resume', at)
        await until(() => count(path) > before)
        sb.emit('music:seek', { ...at, sec })
        await musicStateWhere(sa, x => chans(x)[0]?.now?.elapsedMs === sec * 1000)
        release()
        expect((await err).reason).toMatch(/changed while resuming/i)
      }
      await refuse('/resume', 30)
      await until(() => count('/pause') >= 2)
      // The paused point moved, so this resume starts the song: hold that.
      await refuse('/play-track', 40)
      await sleep(300)
      const from = count('/pause')
      await sleep(1000)
      // One loop asks about four times a second; two would ask about eight.
      expect(count('/pause') - from).toBeLessThanOrEqual(5)
    })
  })

  it('seek while paused moves the point without playing, and resume starts there', async () => {
    const { sa, sb, at } = await playing()
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)

    stub.calls.length = 0
    sb.emit('music:seek', { ...at, sec: 120 })
    const moved = await musicStateWhere(sa, x => chans(x)[0]?.now?.elapsedMs === 120_000)
    expect(chans(moved)[0].paused).toBe(true)
    await sleep(200)
    expect(paths()).not.toContain('/play-track')

    sa.emit('music:resume', at)
    await musicStateWhere(sb, x => chans(x)[0]?.paused === false)
    // The service still holds the old point, so it is not merely released.
    expect(paths()).toEqual(['/play-track'])
    expect(stub.calls[0].body).toMatchObject({ startSec: 120 })
  })

  it('skip while paused plays the next song, unpaused, for everyone', async () => {
    const { a, sa, sb, at } = await playing()
    const two = await giveTrack(a, 'Two')
    sa.emit('music:queue', { ...at, trackId: two })
    await musicStateWhere(sa, x => chans(x)[0]?.queue.length === 1)
    sa.emit('music:pause', at)
    await musicStateWhere(sa, x => chans(x)[0]?.paused === true)
    sb.emit('music:skip', at)
    const next = await musicStateWhere(sa, x => chans(x)[0]?.now?.title === 'Two')
    expect(chans(next)[0].paused).toBe(false)
  })

  it('ignores a member who is not in the call', async () => {
    // Connected, never joined the call: the same gate as every music event.
    const { at, room } = await playing()
    const outsider = await register()
    const so = track(await connectSocket(sockets.url, outsider.token))
    so.emit('music:pause', at)
    await sleep(300)
    expect(paths()).not.toContain('/pause')
    expect(musicRooms.view(room).channels[0].paused).toBe(false)
  })
})

describe('who may change a channel, and skipping by vote', () => {
  // The server's owner holds Manage music, so the owner is used as the person
  // who sets a channel up and the others are ordinary members: the rule is
  // only visible on people who do not have it.
  const NOT_LISTENING = 'Only people listening can change this channel.'
  const L1 = 'https://cdn.example.com/one.mp3'
  const L2 = 'https://cdn.example.com/two.mp3'
  const L3 = 'https://cdn.example.com/three.mp3'
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  type Entry = { id: string; addedBy: string; pinned: boolean }
  type Ch = {
    id: string; createdBy: string; control: string; shuffle: boolean; loop: string
    now: { url: string | null; entryId?: string; id: string; elapsedMs: number } | null
    queue: Entry[]; queued: number; listeners: string[]
    vote: { voters: string[]; needed: number } | null
    lastChange: { why: string; votes: number; listeners: number; failed: string | null } | null
  }
  const chans = (v: MusicView) => v.channels as unknown as Ch[]

  /** An owner and `n` ordinary members, all in the call. */
  const crew = async (n: number) => {
    const owner = await register()
    const people: TestUser[] = []
    for (let i = 0; i < n; i++) people.push(await register())
    const { server, channels } = await mkServer(owner)
    await Server.updateOne({ _id: server.id }, { $push: { members: { $each: people.map(p => p.id) } } })
    const voice = channels.find((c: { type: string }) => c.type === 'voice')
    const so = await inCall(owner, voice.id)
    const sp: ClientSocket[] = []
    for (const p of people) sp.push(await inCall(p, voice.id))
    return { owner, people, server, voice, so, sp, room: `voice:${voice.id}` }
  }
  type Crew = Awaited<ReturnType<typeof crew>>
  const at = (c: Crew, channelId: string) => ({ conversationId: c.voice.id, kind: 'channel', channelId })

  /** The owner starts a channel playing L1; returns its id. */
  const start = async (c: Crew, url = L1, by: ClientSocket = c.so) => {
    by.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', url })
    return (await musicStateWhere(c.so, x => x.channels.length >= 1)).channels[0].id
  }
  const queueLink = async (c: Crew, ch: string, url: string, by: ClientSocket = c.so, extra: object = {}) => {
    const had = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queued
    by.emit('music:queue', { ...at(c, ch), url, ...extra })
    await musicStateWhere(c.so, x => (chans(x)[0]?.queued ?? 0) === had + 1)
  }
  const listen = async (c: Crew, ch: string, ...who: ClientSocket[]) => {
    for (const s of who) s.emit('music:listen', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.listeners.length === who.length)
  }
  const nowUrl = (c: Crew) => chans(musicRooms.view(c.room) as unknown as MusicView)[0]?.now?.url

  const grantManage = async (c: Crew, who: TestUser) => {
    const role = await Role.create({
      server: c.server.id, name: 'DJ', position: 5, permissions: serializeBits(PERMISSIONS.ManageMusic),
    })
    await Server.updateOne({ _id: c.server.id }, { $push: { memberRoles: { user: who.id, roles: [role._id] } } })
  }

  it('a member in the call but not listening cannot skip', async () => {
    const c = await crew(1)
    const ch = await start(c)
    const err = nextEvent(c.sp[0], 'music:error')
    c.sp[0].emit('music:skip', at(c, ch))
    expect((await err).reason).toBe(NOT_LISTENING)
    expect(nowUrl(c)).toBe(L1)
  })

  it('with control set to the call, a non-listener can skip', async () => {
    const c = await crew(1)
    await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
    const ch = await start(c)
    await queueLink(c, ch, L2)
    c.sp[0].emit('music:skip', at(c, ch))
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    expect(chans(after)[0].control).toBe('call')
  })

  it('Manage music skips without listening or voting', async () => {
    const c = await crew(4)
    const [dj, b, d, e] = c.people
    await grantManage(c, dj)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await listen(c, ch, c.sp[1], c.sp[2], c.sp[3])      // three listening: a vote is needed
    c.sp[0].emit('music:skip', at(c, ch))                 // the DJ is not one of them
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    expect(chans(after)[0].vote).toBeNull()
    expect(chans(after)[0].lastChange?.why).toBe('skip')
    void [b, d, e]
  })

  it('with three listening, skip starts a vote; a second voter passes it', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await listen(c, ch, ...c.sp)

    c.sp[0].emit('music:skip', at(c, ch))
    const open = await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    expect(chans(open)[0].vote).toEqual({ voters: [c.people[0].id], needed: 2 })
    expect(chans(open)[0].now?.url).toBe(L1)

    c.sp[1].emit('music:skip', at(c, ch))
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    expect(chans(after)[0].vote).toBeNull()
    expect(chans(after)[0].lastChange).toEqual({ why: 'vote', votes: 2, listeners: 3, failed: null })
  })

  it('pressing skip again withdraws the vote', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await listen(c, ch, ...c.sp)
    c.sp[0].emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    c.sp[0].emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.vote === null)
    expect(nowUrl(c)).toBe(L1)
  })

  it('a skip about a song that has since changed does nothing', async () => {
    const c = await crew(1)
    await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await queueLink(c, ch, L3)
    const playing = chans(musicRooms.view(c.room) as unknown as MusicView)[0].now!.id
    c.sp[0].emit('music:skip', { ...at(c, ch), entryId: playing })
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    // The same press again, now stale: it must not skip L2.
    c.sp[0].emit('music:skip', { ...at(c, ch), entryId: playing })
    await sleep(300)
    expect(nowUrl(c)).toBe(L2)
  })

  it('the adder skips their own song alone, even without control', async () => {
    const c = await crew(4)
    // Member 0 opens the channel and does not listen; 1-3 do, so three listen.
    const ch = await start(c, L1, c.sp[0])
    await queueLink(c, ch, L2)
    await listen(c, ch, c.sp[1], c.sp[2], c.sp[3])
    c.sp[0].emit('music:skip', at(c, ch))
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    expect(chans(after)[0].lastChange?.why).toBe('skip')
  })

  it('play now under a vote pins the song next and counts as a vote', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await queueLink(c, ch, L3)
    await listen(c, ch, ...c.sp)
    const third = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue[1].id

    c.sp[0].emit('music:play-now', { ...at(c, ch), entryId: third })
    const open = await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    expect(chans(open)[0].now?.url).toBe(L1)                    // not cut
    expect(chans(open)[0].queue[0].id).toBe(third)              // waiting as Play next
    expect(chans(open)[0].vote!.voters).toEqual([c.people[0].id])

    // Asking again must not take the first ask back.
    c.sp[0].emit('music:play-now', { ...at(c, ch), entryId: third })
    await sleep(300)
    expect(chans(musicRooms.view(c.room) as unknown as MusicView)[0].vote!.voters).toEqual([c.people[0].id])

    c.sp[1].emit('music:skip', at(c, ch))                       // the second vote passes it
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L3)
  })

  it('previous under a vote pins the song before and counts as a vote', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    c.so.emit('music:skip', at(c, ch))                          // the owner skips alone: now L2, L1 behind
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    await listen(c, ch, ...c.sp)

    c.sp[0].emit('music:previous', at(c, ch))
    const open = await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    expect(chans(open)[0].now?.url).toBe(L2)
    expect(chans(open)[0].vote!.voters).toEqual([c.people[0].id])
    expect(chans(open)[0].queue[0].pinned).toBe(true)
    c.sp[1].emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L1)
  })

  it('queueing with at "now" plays at once when it can, and waits for a vote when it cannot', async () => {
    const c = await crew(3)
    await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
    const ch = await start(c)
    // Nobody listening: nothing to outvote, so it plays now.
    c.sp[0].emit('music:queue', { ...at(c, ch), url: L2, at: 'now' })
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    await listen(c, ch, ...c.sp)
    c.sp[1].emit('music:queue', { ...at(c, ch), url: L3, at: 'now' })   // not the adder of L2
    const open = await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    expect(chans(open)[0].now?.url).toBe(L2)
    expect(chans(open)[0].queue[0].pinned).toBe(true)
    expect(chans(open)[0].queued).toBe(1)
  })

  it('anyone with control can remove any song and clear', async () => {
    const c = await crew(2)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await queueLink(c, ch, L3)
    await listen(c, ch, c.sp[0])
    const [first, second] = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue
    // Not theirs: the owner added both.
    c.sp[0].emit('music:remove', { ...at(c, ch), entryId: first.id })
    await musicStateWhere(c.so, x => chans(x)[0]?.queued === 1)
    c.sp[0].emit('music:clear', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.queued === 0)
    expect(nowUrl(c)).toBe(L1)
    void second
  })

  it('someone without control can take back only their own entry', async () => {
    const c = await crew(2)
    await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
    const ch = await start(c)
    c.sp[0].emit('music:queue', { ...at(c, ch), url: L2 })
    await musicStateWhere(c.so, x => chans(x)[0]?.queued === 1)
    // Put the rule back to listeners without going through the API: the
    // cached value is what handlers read.
    applyMusicSettings(String(c.server.id), { ...DEFAULT_MUSIC_SETTINGS })
    const mine = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue[0].id
    c.so.emit('music:queue', { ...at(c, ch), url: L3 })
    await musicStateWhere(c.so, x => chans(x)[0]?.queued === 2)
    const theirs = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue.find(e => e.id !== mine)!.id

    const err = nextEvent(c.sp[0], 'music:error')
    c.sp[0].emit('music:remove', { ...at(c, ch), entryId: theirs })
    expect((await err).reason).toBe(NOT_LISTENING)
    c.sp[0].emit('music:remove', { ...at(c, ch), entryId: mine })
    await musicStateWhere(c.so, x => chans(x)[0]?.queued === 1)
  })

  it('move, shuffle and loop need control and reach the room', async () => {
    const c = await crew(1)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await queueLink(c, ch, L3)
    const err = nextEvent(c.sp[0], 'music:error')
    c.sp[0].emit('music:shuffle', { ...at(c, ch), on: true })
    expect((await err).reason).toBe(NOT_LISTENING)

    await listen(c, ch, c.sp[0])
    c.sp[0].emit('music:shuffle', { ...at(c, ch), on: true })
    await musicStateWhere(c.so, x => chans(x)[0]?.shuffle === true)
    c.sp[0].emit('music:loop', { ...at(c, ch), mode: 'queue' })
    await musicStateWhere(c.so, x => chans(x)[0]?.loop === 'queue')
    const last = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue[1].id
    c.sp[0].emit('music:move', { ...at(c, ch), entryId: last, toIndex: 0 })
    await musicStateWhere(c.so, x => chans(x)[0]?.queue[0]?.id === last)
  })

  it('stopping listening removes your vote', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await listen(c, ch, ...c.sp)
    c.sp[0].emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    c.sp[0].emit('music:listen', { ...at(c, ch), channelId: null })
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.listeners.length === 2)
    expect(chans(after)[0].vote).toBeNull()
    expect(nowUrl(c)).toBe(L1)
  })

  it('stopping listening can pass the rest', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await listen(c, ch, ...c.sp)
    c.sp[0].emit('music:skip', at(c, ch))                  // one of the two it takes
    await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    // Two left listening: a skip is instant, so the one vote in hand is enough.
    c.sp[2].emit('music:listen', { ...at(c, ch), channelId: null })
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
    expect(chans(after)[0].lastChange?.why).toBe('vote')
  })

  it('leaving the call takes your vote and can pass the rest', async () => {
    const c = await crew(3)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await listen(c, ch, ...c.sp)
    c.sp[0].emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    c.sp[2].emit('call:leave', { conversationId: c.voice.id, kind: 'channel' })
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
  })

  /**
   * Hold one person's Manage-music lookup open. Every skip, play-now and
   * previous asks for it (needsVote) and waits on the database; this parks the
   * handler of the one person at that await, so the song can change under
   * their press, and lets everyone else's lookups through to the real one.
   * Always `restore()` in a finally: a parked handler left behind would run
   * into the next test's reset.
   */
  const holdManage = (who: TestUser) => {
    const real = musicAccess.hasManageMusic
    let release: (v: boolean) => void = () => {}
    const gate = new Promise<boolean>(r => { release = r })
    let held = false
    const spy = vi.spyOn(musicAccess, 'hasManageMusic').mockImplementation((room, uid) => {
      if (uid !== who.id) return real(room, uid)
      held = true
      return gate
    })
    return {
      /** Resolves once the press has reached the lookup and is waiting on it. */
      parked: async () => { for (let i = 0; i < 100 && !held; i++) await sleep(20); expect(held, 'the press reached the lookup').toBe(true) },
      release: (v: boolean) => release(v),
      restore: () => { release(false); spy.mockRestore() },
    }
  }
  const viewOf = (c: Crew) => chans(musicRooms.view(c.room) as unknown as MusicView)[0]

  describe('a press about a song that changes while its rights are looked up', () => {
    // The lookup for Manage music is a few database reads. A song can end, or
    // be voted out, in that time. The press was about the song its person
    // saw, so it must not land on the one that replaced it: not as a vote
    // against it, and not as a skip or a play-now that cuts it.
    const LX = 'https://cdn.example.com/x.mp3'

    it('a skip vote is not cast against the song that replaced it', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2); await queueLink(c, ch, L3)
      await listen(c, ch, ...c.sp)
      const h = holdManage(c.people[0])
      try {
        c.sp[0].emit('music:skip', at(c, ch))
        await h.parked()
        c.sp[1].emit('music:skip', at(c, ch))                  // the other two vote L1 out meanwhile
        c.sp[2].emit('music:skip', at(c, ch))
        await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
        h.release(false)                                      // and now the first press finds it needs a vote
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(L2)
        expect(viewOf(c).vote).toBeNull()
      } finally { h.restore() }
    })

    it('an instant skip does not cut the song that replaced it', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2); await queueLink(c, ch, L3)
      await listen(c, ch, ...c.sp)
      const h = holdManage(c.people[0])
      try {
        c.sp[0].emit('music:skip', at(c, ch))
        await h.parked()
        c.sp[1].emit('music:skip', at(c, ch))
        c.sp[2].emit('music:skip', at(c, ch))
        await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
        h.release(true)                                       // Manage music: no vote needed, so it would skip at once
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(L2)
      } finally { h.restore() }
    })

    it('a skip does not throw when the song ended and nothing took its place', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await listen(c, ch, ...c.sp)
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      const h = holdManage(c.people[0])
      try {
        c.sp[0].emit('music:skip', at(c, ch))
        await h.parked()
        musicTrackEnded(c.room, ch)                           // L1 plays out; the queue is empty
        expect(viewOf(c).now).toBeNull()
        h.release(false)
        await sleep(300)
        expect(err).not.toHaveBeenCalled()
        expect(viewOf(c).vote).toBeNull()
      } finally { h.restore(); err.mockRestore() }
    })

    it('queueing at "now" counts no vote against the song that replaced it, and still queues the entry', async () => {
      const c = await crew(3)
      await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
      const ch = await start(c)
      await queueLink(c, ch, L2)
      await queueLink(c, ch, LX, c.so, { at: 'next' })        // pinned at the front: what plays after L1
      await listen(c, ch, ...c.sp)
      const h = holdManage(c.people[1])
      try {
        c.sp[1].emit('music:queue', { ...at(c, ch), url: L3, at: 'now' })
        await h.parked()
        musicTrackEnded(c.room, ch)                           // LX starts while the press waits
        expect(viewOf(c).now?.url).toBe(LX)
        h.release(false)
        await musicStateWhere(c.so, x => chans(x)[0]?.queue.some(e => e.pinned && e.addedBy === c.people[1].id) === true)
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(LX)
        expect(viewOf(c).vote).toBeNull()
      } finally { h.restore() }
    })

    it('queueing at "now" does not cut the song that replaced it when no vote is needed', async () => {
      const c = await crew(3)
      await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
      const ch = await start(c)
      await queueLink(c, ch, L2)
      await queueLink(c, ch, LX, c.so, { at: 'next' })
      await listen(c, ch, ...c.sp)
      const h = holdManage(c.people[1])
      try {
        c.sp[1].emit('music:queue', { ...at(c, ch), url: L3, at: 'now' })
        await h.parked()
        musicTrackEnded(c.room, ch)
        h.release(true)
        await musicStateWhere(c.so, x => chans(x)[0]?.queue.some(e => e.pinned && e.addedBy === c.people[1].id) === true)
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(LX)
      } finally { h.restore() }
    })

    it('previous pins nothing and votes against nothing when the song has changed', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2); await queueLink(c, ch, L3)
      c.so.emit('music:skip', at(c, ch))                      // the owner skips alone: now L2, L1 behind
      await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
      await listen(c, ch, ...c.sp)
      const h = holdManage(c.people[0])
      try {
        c.sp[0].emit('music:previous', at(c, ch))
        await h.parked()
        musicTrackEnded(c.room, ch)                           // L3 starts while the press waits
        expect(viewOf(c).now?.url).toBe(L3)
        const history = musicRooms.get(c.room, ch)!.history.length
        h.release(false)
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(L3)
        expect(viewOf(c).vote).toBeNull()
        expect(viewOf(c).queue.some(e => e.pinned)).toBe(false)
        expect(musicRooms.get(c.room, ch)!.history.length).toBe(history)   // nothing popped
      } finally { h.restore() }
    })

    it('play now pins nothing and votes against nothing when the song has changed', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2); await queueLink(c, ch, L3)
      await listen(c, ch, ...c.sp)
      const third = viewOf(c).queue[1].id
      const h = holdManage(c.people[0])
      try {
        c.sp[0].emit('music:play-now', { ...at(c, ch), entryId: third })
        await h.parked()
        musicTrackEnded(c.room, ch)                           // L2 starts while the press waits
        expect(viewOf(c).now?.url).toBe(L2)
        h.release(false)
        await sleep(300)
        expect(viewOf(c).now?.url).toBe(L2)
        expect(viewOf(c).vote).toBeNull()
        expect(viewOf(c).queue.some(e => e.pinned)).toBe(false)
      } finally { h.restore() }
    })
  })

  describe('Previous pressed again under a vote', () => {
    it('leaves one pinned copy and one vote, and pops the history once', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2); await queueLink(c, ch, L3)
      c.so.emit('music:skip', at(c, ch))
      await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
      c.so.emit('music:skip', at(c, ch))
      await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L3)   // L1 and L2 behind
      await listen(c, ch, ...c.sp)
      const history = musicRooms.get(c.room, ch)!.history.length

      c.sp[0].emit('music:previous', at(c, ch))
      await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
      c.sp[0].emit('music:previous', at(c, ch))               // the same listener again
      await sleep(300)

      expect(viewOf(c).queue.filter(e => e.pinned)).toHaveLength(1)
      expect(viewOf(c).vote!.voters).toEqual([c.people[0].id])
      expect(musicRooms.get(c.room, ch)!.history.length).toBe(history - 1)
    })
  })

  describe('a moderator removing somebody from the call', () => {
    it('takes them out of the channel they were listening to, and tells the room', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await listen(c, ch, ...c.sp)
      expect(dropFromCall(c.room, c.people[2].id)).toBe(true)
      const after = await musicStateWhere(c.so, x => chans(x)[0]?.listeners.length === 2)
      expect(chans(after)[0].listeners).not.toContain(c.people[2].id)
    })

    it('counts the votes again for those who are left, and can pass them', async () => {
      const c = await crew(3)
      const ch = await start(c)
      await queueLink(c, ch, L2)
      await listen(c, ch, ...c.sp)
      c.sp[0].emit('music:skip', at(c, ch))                   // one of the two it takes
      await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
      dropFromCall(c.room, c.people[2].id)                    // two are left: one vote is enough
      const after = await musicStateWhere(c.so, x => chans(x)[0]?.now?.url === L2)
      expect(chans(after)[0].lastChange?.why).toBe('vote')
    })

    it('does not let their own vote skip the song for the people left', async () => {
      const c = await crew(3)
      // Under "call" being in it is all the control a vote needs, so the only
      // thing that can drop a removed person's vote is their being out of the
      // call: the music is settled after the seat is gone, not before.
      await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
      const ch = await start(c)
      await queueLink(c, ch, L2)
      await listen(c, ch, ...c.sp)
      c.sp[2].emit('music:skip', at(c, ch))
      await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
      dropFromCall(c.room, c.people[2].id)                    // with two left, any one vote would pass
      const after = await musicStateWhere(c.so, x => chans(x)[0]?.listeners.length === 2)
      expect(chans(after)[0].vote).toBeNull()
      expect(chans(after)[0].now?.url).toBe(L1)
    })

    it('starts the empty-channel clock when the last listener is the one removed', async () => {
      const c = await crew(2)
      const ch = await start(c)
      await listen(c, ch, c.sp[0])
      expect(musicRooms.closePending(c.room, ch)).toBe(false)
      dropFromCall(c.room, c.people[0].id)                    // the owner and one more are still in the call
      expect(musicRooms.closePending(c.room, ch)).toBe(true)
    })

    it('starts it when removing the last person in the call too', async () => {
      const c = await crew(1)
      const ch = await start(c)
      await listen(c, ch, c.sp[0])
      dropFromCall(c.room, c.owner.id)
      dropFromCall(c.room, c.people[0].id)
      expect(musicRooms.closePending(c.room, ch)).toBe(true)
    })
  })

  it('changing music settings re-broadcasts that server\'s rooms', async () => {
    const c = await crew(1)
    await start(c)
    const seen = musicStateWhere(c.sp[0], x => (x.channels as unknown as Ch[])[0]?.control === 'call')
    const res = await app().patch(`/servers/${c.server.id}`).set(auth(c.owner)).send({ music: { control: 'call' } })
    expect(res.status).toBe(200)
    expect(chans(await seen)[0].control).toBe('call')
  })

  it('a settings change drops votes from people who lost control by it', async () => {
    const c = await crew(4)
    await Server.updateOne({ _id: c.server.id }, { $set: { music: { control: 'call' } } })
    const ch = await start(c)
    await listen(c, ch, c.sp[0], c.sp[1], c.sp[2])
    c.sp[3].emit('music:skip', at(c, ch))                  // not listening, but may under "call"
    await musicStateWhere(c.so, x => chans(x)[0]?.vote !== null)
    // Watching before the change: the broadcast can land before the reply does.
    const seen = musicStateWhere(c.so, x => chans(x)[0]?.control === 'listeners')
    const res = await app().patch(`/servers/${c.server.id}`).set(auth(c.owner)).send({ music: { control: 'listeners' } })
    expect(res.status).toBe(200)
    const after = await seen
    expect(chans(after)[0].vote).toBeNull()
  })

  it('the natural end follows loop song', async () => {
    const c = await crew(1)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    c.so.emit('music:loop', { ...at(c, ch), mode: 'song' })
    await musicStateWhere(c.so, x => chans(x)[0]?.loop === 'song')
    musicTrackEnded(c.room, ch)
    const after = await musicStateWhere(c.so, x => chans(x)[0]?.lastChange?.why === 'end')
    expect(chans(after)[0].now?.url).toBe(L1)
    expect(chans(after)[0].queued).toBe(1)
  })

  it('a link that cannot be fetched ends as failed and the call is told, in the state', async () => {
    const c = await crew(1)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    c.so.emit('music:loop', { ...at(c, ch), mode: 'song' })
    await musicStateWhere(c.so, x => chans(x)[0]?.loop === 'song')
    const told = musicStateWhere(c.sp[0], x => chans(x)[0]?.lastChange?.why === 'failed')
    musicTrackEnded(c.room, ch, true)
    const after = chans(await told)[0]
    expect(after.lastChange).toEqual({ why: 'failed', votes: 0, listeners: 0, failed: "Couldn't play that link." })
    // Repeating what cannot play would be an endless loop of errors.
    expect(after.now?.url).toBe(L2)
  })

  it('a failed song is not announced as an error to a member who is not in the call', async () => {
    const c = await crew(1)
    const ch = await start(c)
    const bystander = await register()
    await Server.updateOne({ _id: c.server.id }, { $push: { members: bystander.id } })
    const sb = track(await connectSocket(sockets.url, bystander.token))     // connected, never joined
    const errors: unknown[] = []
    sb.on('music:error', e => errors.push(e))
    c.sp[0].on('music:error', e => errors.push(e))
    const told = musicStateWhere(c.so, x => chans(x)[0]?.lastChange?.why === 'failed')
    musicTrackEnded(c.room, ch, true)
    await told
    await sleep(300)
    expect(errors).toEqual([])
  })

  it('a refusal names its channel', async () => {
    const c = await crew(1)
    const ch = await start(c)
    const err = nextEvent(c.sp[0], 'music:error')
    c.sp[0].emit('music:skip', at(c, ch))
    expect(await err).toEqual({ reason: NOT_LISTENING, channelId: ch })
  })

  it('edits are limited to sixty a minute: the 61st move is refused', async () => {
    const c = await crew(1)
    const ch = await start(c)
    await queueLink(c, ch, L2)
    await queueLink(c, ch, L3)
    await listen(c, ch, c.sp[0])
    const first = chans(musicRooms.view(c.room) as unknown as MusicView)[0].queue[0].id
    const errors: { reason: string; channelId: string }[] = []
    c.sp[0].on('music:error', e => errors.push(e))
    for (let i = 0; i < 60; i++) c.sp[0].emit('music:move', { ...at(c, ch), entryId: first, toIndex: i % 2 })
    await sleep(800)
    expect(errors).toEqual([])
    c.sp[0].emit('music:move', { ...at(c, ch), entryId: first, toIndex: 0 })
    await sleep(300)
    expect(errors).toEqual([{ reason: 'You are doing that too fast. Give it a moment.', channelId: ch }])
  })

  it('a listener who already has control is not checked for Manage music', async () => {
    const c = await crew(1)
    const ch = await start(c)
    await listen(c, ch, c.sp[0])
    const spy = vi.spyOn(musicAccess, 'hasManageMusic')
    try {
      c.sp[0].emit('music:shuffle', { ...at(c, ch), on: true })
      await musicStateWhere(c.so, x => chans(x)[0]?.shuffle === true)
      expect(spy).not.toHaveBeenCalled()
      // Not listening and not under "call": here the answer can matter.
      c.sp[0].emit('music:listen', { ...at(c, ch), channelId: null })
      await musicStateWhere(c.so, x => chans(x)[0]?.listeners.length === 0)
      c.sp[0].emit('music:shuffle', { ...at(c, ch), on: false })
      expect((await nextEvent(c.sp[0], 'music:error')).reason).toBe(NOT_LISTENING)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally { spy.mockRestore() }
  })

  it('seek, pause and resume need control', async () => {
    const c = await crew(1)
    const ch = await start(c)
    for (const [ev, extra] of [['music:seek', { sec: 30 }], ['music:pause', {}], ['music:resume', {}]] as const) {
      const err = nextEvent(c.sp[0], 'music:error')
      c.sp[0].emit(ev, { ...at(c, ch), ...extra })
      expect((await err).reason, ev).toBe(NOT_LISTENING)
    }
  })

  it('close is allowed to the creator, to control and to Manage music, and refused otherwise', async () => {
    const c = await crew(4)
    const [maker, hearer, dj, outsider] = c.sp
    await grantManage(c, c.people[2])
    const make = async () => {
      maker.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', url: L1 })
      return (await musicStateWhere(c.so, x => x.channels.length === 1)).channels[0].id
    }
    const closes = async (s: ClientSocket, ch: string) => {
      s.emit('music:close', at(c, ch))
      await musicStateWhere(c.so, x => x.channels.length === 0)
    }

    await closes(maker, await make())                      // the creator, not listening

    let ch = await make()
    await listen(c, ch, hearer)
    await closes(hearer, ch)                               // control by listening

    ch = await make()
    await closes(dj, ch)                                   // Manage music, not listening

    ch = await make()
    const err = nextEvent(outsider, 'music:error')
    outsider.emit('music:close', at(c, ch))
    expect((await err).reason).toBe(NOT_LISTENING)
    expect(musicRooms.channelsHere(c.room)).toBe(1)
  })
})

describe('channel history from a live call', () => {
  it('a song that starts in a voice channel shows up in the history', async () => {
    const a = await register()
    const { voice } = await seed(a)
    const s = await inCall(a, voice.id)
    const made = musicStateWhere(s, x => x.channels.length === 1)
    s.emit('music:create', {
      conversationId: voice.id, kind: 'channel', name: 'Chill', url: 'https://cdn.example.com/h.mp3',
    })
    await made
    let entries: { kind: string; ref: unknown; title: unknown; addedBy: string }[] = []
    for (let i = 0; i < 40 && entries.length === 0; i++) {
      await new Promise(r => setTimeout(r, 50))
      entries = (await app().get(`/music/history/${voice.id}`).set(auth(a))).body.entries
    }
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'link', ref: null, title: null, addedBy: a.id }),
    ])
    expect(JSON.stringify(entries)).not.toContain('cdn.example.com')
  })
})

describe('private music db songs in a channel', () => {
  // A song from the private music db is named by its id alone. The server asks
  // the lookup layer for everything else, so nothing a client types about it
  // reaches the room, and the provider's opaque `data` stays on the server.
  // The lookup and the service client are stand-ins: what is checked is what
  // the socket layer does with what they say.
  const NOT_AVAILABLE = "That song isn't available."
  const DOWN = "The private music db isn't available on this server right now."
  const L1 = 'https://cdn.example.com/one.mp3'
  const L2 = 'https://cdn.example.com/two.mp3'
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  const song = (id: string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
    id, title: `Title ${id}`, artist: 'Ebi', artistId: 'artist-1', album: 'Album',
    durationSec: 200, hasCover: true, data: `https://cdn.example.test/raw?k=opaque-${id}`, ...over,
  })

  let known: Map<string, ProviderTrack>
  let status: musicService.CatalogStatus
  let lookup: ReturnType<typeof vi.spyOn>
  let fresh: ReturnType<typeof vi.spyOn>
  let play: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    known = new Map([['m1', song('m1', { title: 'Chera Rafti' })], ['m2', song('m2')], ['bare', song('bare', { hasCover: false, durationSec: null })]])
    status = 'ready'
    // A fresh copy per call, as a cache that is handed out to several members would not be.
    lookup = vi.spyOn(musicSearch, 'lookupCatalog').mockImplementation(async (ids: string[]) =>
      new Map(ids.filter(i => known.has(i)).map(i => [i, { ...known.get(i)! }] as const)))
    fresh = vi.spyOn(musicService, 'catalogStatusFresh').mockImplementation(async () => status)
    // Taken by the service unless a test says otherwise.
    play = vi.spyOn(musicService, 'musicPlayCatalog').mockResolvedValue(true)
  })
  afterEach(() => { lookup.mockRestore(); fresh.mockRestore(); play.mockRestore() })

  type Entry = { id: string; kind: string; title: string | null; artist: string | null; durationSec: number | null; coverPath: string | null; ref: string | null; addedBy: string }
  type Ch = {
    id: string; now: (Entry & { url: string | null; cover: string | null }) | null
    queue: Entry[]; queued: number
    lastChange: { why: string; failed: string | null } | null
  }
  const chans = (v: unknown) => (v as MusicView).channels as unknown as Ch[]

  /** An owner (who holds Manage music) and `n` members, all in the call. `control: 'call'` lets the members act without listening. */
  const crew = async (n: number, control?: 'call') => {
    const owner = await register()
    const people: TestUser[] = []
    for (let i = 0; i < n; i++) people.push(await register())
    const { server, channels } = await mkServer(owner)
    await Server.updateOne({ _id: server.id }, { $push: { members: { $each: people.map(p => p.id) } } })
    if (control) await Server.updateOne({ _id: server.id }, { $set: { music: { control } } })
    const voice = channels.find((c: { type: string }) => c.type === 'voice')
    const so = await inCall(owner, voice.id)
    const sp: ClientSocket[] = []
    for (const p of people) sp.push(await inCall(p, voice.id))
    return { owner, people, server, voice, so, sp, room: `voice:${voice.id}` }
  }
  type Crew = Awaited<ReturnType<typeof crew>>
  const at = (c: Crew, channelId: string) => ({ conversationId: c.voice.id, kind: 'channel', channelId })
  const start = async (c: Crew, url = L1) => {
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', url })
    return (await musicStateWhere(c.so, x => x.channels.length >= 1)).channels[0].id
  }
  const queued = (c: Crew, n: number) => musicStateWhere(c.so, x => chans(x)[0]?.queued === n)
  const view = (c: Crew) => chans(musicRooms.view(c.room))[0]

  it('queueing a catalog id takes the title from the server', async () => {
    const c = await crew(0)
    const ch = await start(c)
    const seen = queued(c, 1)
    // Everything but the id is the client's own say-so, and none of it counts.
    c.so.emit('music:queue', {
      ...at(c, ch),
      source: { kind: 'catalog', id: 'm1', title: 'x', artist: 'y', durationSec: 1, hasCover: false, data: 'evil', url: 'https://evil.example/a.mp3' },
    })
    const state = await seen

    expect(chans(state)[0].queue).toHaveLength(1)
    expect(chans(state)[0].queue[0]).toMatchObject({
      kind: 'catalog', title: 'Chera Rafti', artist: 'Ebi', durationSec: 200,
      coverPath: '/music/cover/catalog/m1', ref: 'm1', addedBy: c.owner.id,
    })
    expect(lookup).toHaveBeenCalledWith(['m1'], c.owner.id)
    // What the room was told carries no opaque value and no address.
    const text = JSON.stringify(state)
    expect(text).not.toMatch(/"data"/)
    expect(text).not.toContain('opaque-m1')
    expect(text).not.toContain('evil')
  })

  it('starting a channel from a catalog id plays it through the provider with what the server knows', async () => {
    const c = await crew(0)
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', source: { kind: 'catalog', id: 'm1', title: 'x' } })
    const state = await musicStateWhere(c.so, x => x.channels.length === 1)

    expect(chans(state)[0].now).toMatchObject({ kind: 'catalog', title: 'Chera Rafti', ref: 'm1', url: null })
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    // The opaque value goes to the service, which is the one place it is for.
    expect(play).toHaveBeenCalledWith(c.room, chans(state)[0].id, {
      id: 'm1', data: known.get('m1')!.data, title: 'Chera Rafti', artist: 'Ebi',
    }, 0)
  })

  it('an unknown catalog id is refused', async () => {
    const c = await crew(0)
    const ch = await start(c)
    const err = nextEvent(c.so, 'music:error')
    c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'nope' } })
    expect(await err).toEqual({ reason: NOT_AVAILABLE, channelId: ch })
    expect(view(c).queued).toBe(0)

    // Starting a channel with it is refused the same way, and makes no channel.
    const made = nextEvent(c.so, 'music:error')
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Second', source: { kind: 'catalog', id: 'nope' } })
    expect((await made).reason).toBe(NOT_AVAILABLE)
    expect(musicRooms.channelsHere(c.room)).toBe(1)
  })

  it('a member who leaves while the song is looked up makes no channel', async () => {
    const c = await crew(1)
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    lookup.mockImplementation(async (ids: string[]) => {
      await gate
      return new Map(ids.map(i => [i, song(i)] as const))
    })
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Late', source: { kind: 'catalog', id: 'm1' } })
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())

    c.so.emit('call:leave', { conversationId: c.voice.id, kind: 'channel' })
    await sleep(200)
    release()
    await sleep(300)

    expect(musicRooms.channelsHere(c.room)).toBe(0)
    expect(play).not.toHaveBeenCalled()
  })

  it('catalog unavailable refuses with the plain note', async () => {
    const c = await crew(0)
    const ch = await start(c)
    for (const s of ['unavailable', 'absent'] as const) {
      status = s
      const err = nextEvent(c.so, 'music:error')
      c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'nope' } })
      expect(await err, s).toEqual({ reason: DOWN, channelId: ch })
    }
    expect(view(c).queued).toBe(0)
  })

  it('a missing or non-string id is refused without asking the lookup or the service', async () => {
    const c = await crew(0)
    const ch = await start(c)
    // Few enough, with the channel's own create, to stay inside the ten a minute.
    const bad: unknown[] = [undefined, '', 5, {}, ['m1']]
    for (const id of bad) {
      const err = nextEvent(c.so, 'music:error')
      c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id } })
      expect((await err).reason, JSON.stringify(id)).toBe(NOT_AVAILABLE)
    }
    // Nothing that is not a source of ours is one: it is ignored, so the event has no song in it.
    for (const source of ['m1', { kind: 'library', id: 'm1' }, { id: 'm1' }]) {
      const err = nextEvent(c.so, 'music:error')
      c.so.emit('music:queue', { ...at(c, ch), source })
      expect((await err).reason, JSON.stringify(source)).not.toMatch(/too fast|available/i)
    }
    expect(lookup).not.toHaveBeenCalled()
    // A status probe can wait eight seconds: it is not asked when there is nothing to look up.
    expect(fresh).not.toHaveBeenCalled()
    expect(view(c).queued).toBe(0)
  })

  /** L1 playing with `m1` and then L2 waiting. */
  const withSongWaiting = async (members: number) => {
    const c = await crew(members)
    const ch = await start(c)
    c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'm1' } })
    await queued(c, 1)
    c.so.emit('music:queue', { ...at(c, ch), url: L2 })
    await queued(c, 2)
    return { c, ch }
  }

  it('a failed catalog song tells the call and moves on', async () => {
    const { c, ch } = await withSongWaiting(1)
    c.so.emit('music:skip', at(c, ch))
    await musicStateWhere(c.sp[0], x => chans(x)[0]?.now?.ref === 'm1')
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))

    // The service takes a song first and opens it after: one it cannot open is
    // reported by its end report, the same one a library track that cannot be read gets.
    const told = musicStateWhere(c.sp[0], x => chans(x)[0]?.lastChange?.why === 'failed')
    musicTrackEnded(c.room, ch, true)
    const after = chans(await told)[0]

    // Every listener is told by the state itself, with the song's own name...
    expect(after.lastChange).toMatchObject({ why: 'failed', failed: "Couldn't play Chera Rafti." })
    // ...and the channel has moved on to what was waiting behind it.
    expect(after.now?.url).toBe(L2)
    expect(after.queued).toBe(0)
  })

  // A false from the start call means refused, unreachable or too slow to answer.
  // It is not a report that the song cannot be played, so it ends nothing.
  it('a start the service does not take leaves a new catalog song where it is', async () => {
    const { c, ch } = await withSongWaiting(0)
    play.mockResolvedValue(false)
    c.so.emit('music:skip', at(c, ch))
    await musicStateWhere(c.so, x => chans(x)[0]?.now?.ref === 'm1')
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    await sleep(300)

    expect(view(c).now?.ref).toBe('m1')
    expect(view(c).queued).toBe(1)                     // L2 still waits its turn
    expect(view(c).lastChange).toMatchObject({ why: 'skip', failed: null })
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('a start the service does not take on a seek, a restart or a repeat leaves the song playing', async () => {
    const { c, ch } = await withSongWaiting(0)
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    c.so.emit('music:loop', { ...at(c, ch), mode: 'song' })
    await musicStateWhere(c.so, x => (chans(x)[0] as unknown as { loop: string })?.loop === 'song')
    play.mockResolvedValue(false)

    c.so.emit('music:seek', { ...at(c, ch), sec: 60 })
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    await sleep(200)
    expect(view(c).now?.ref).toBe('m1')

    c.so.emit('music:previous', at(c, ch))             // a minute in: from the top
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(3))
    await sleep(200)
    expect(view(c).now?.ref).toBe('m1')

    musicTrackEnded(c.room, ch)                        // played out, and on repeat
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(4))
    await sleep(200)

    expect(view(c).now?.ref).toBe('m1')
    expect(view(c).queued).toBe(1)
    expect(view(c).lastChange?.failed).toBeNull()
  })

  it('a late false from an older attempt cannot end a newer one', async () => {
    const { c, ch } = await withSongWaiting(0)
    let giveUp: (ok: boolean) => void = () => {}
    play.mockImplementationOnce(() => new Promise<boolean>(r => { giveUp = r }))
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    c.so.emit('music:seek', { ...at(c, ch), sec: 60 }) // a second attempt at the same song
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2))

    giveUp(false)
    await sleep(300)
    expect(view(c).now?.ref).toBe('m1')
  })

  it('the rate limit still applies to catalog adds', async () => {
    const c = await crew(0)
    const ch = await start(c)
    const errors: { reason: string }[] = []
    c.so.on('music:error', e => errors.push(e))
    // Ten in a minute are allowed (the channel's own create was one of them).
    for (let i = 0; i < 12; i++) c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: `nope-${i}` } })
    await vi.waitFor(() => expect(errors).toHaveLength(12))
    const tooFast = errors.filter(e => /too fast/i.test(e.reason))
    expect(tooFast.length).toBeGreaterThanOrEqual(2)
    // The ones over the limit never reached the lookup.
    expect(lookup.mock.calls.length).toBe(12 - tooFast.length)
  })

  it('two members adding the same catalog id both resolve, each with a copy of its own', async () => {
    const c = await crew(1, 'call')
    const ch = await start(c)
    let n = 0
    // A lookup that hands each caller a different opaque value for the same id.
    lookup.mockImplementation(async (ids: string[]) => new Map(ids.map(i => [i, song(i, { data: `tok-${++n}` })] as const)))
    c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'm1' } })
    await queued(c, 1)
    c.sp[0].emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'm1' } })
    const state = await queued(c, 2)

    // Both are there. Whose turn is first is the turn order's business, so they are read by adder.
    expect(chans(state)[0].queue.map(e => e.ref)).toEqual(['m1', 'm1'])
    expect(chans(state)[0].queue.map(e => e.addedBy).sort()).toEqual([c.owner.id, c.people[0].id].sort())
    const held = musicRooms.get(c.room, ch)!.queue
    const dataOf = (who: string) => held.map(t => (t.kind === 'catalog' && t.addedBy === who ? t.data : null)).find(d => d !== null)
    expect(dataOf(c.owner.id)).toBe('tok-1')
    expect(dataOf(c.people[0].id)).toBe('tok-2')
    // Each is its own object: changing one cannot change the other.
    expect(held[0]).not.toBe(held[1])
    expect(JSON.stringify(state)).not.toContain('tok-')

    // And each plays with its own.
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(play.mock.calls.map((call: unknown[]) => (call[2] as { data: string }).data).sort()).toEqual(['tok-1', 'tok-2'])
  })

  it('opens the song again through the provider on a seek and on previous, without a new lookup', async () => {
    const c = await crew(0)
    const ch = await start(c)
    c.so.emit('music:queue', { ...at(c, ch), source: { kind: 'catalog', id: 'm1' } })
    await queued(c, 1)
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    expect(lookup).toHaveBeenCalledTimes(1)
    const asked = { id: 'm1', data: known.get('m1')!.data, title: 'Chera Rafti', artist: 'Ebi' }
    expect(play).toHaveBeenLastCalledWith(c.room, ch, asked, 0)

    // The same entry, from a later point: the same call a library track makes.
    c.so.emit('music:seek', { ...at(c, ch), sec: 60 })
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(play).toHaveBeenLastCalledWith(c.room, ch, asked, 60)

    // Out to the link and back: the song before it, from the top.
    c.so.emit('music:skip', at(c, ch))                 // nothing queued: the channel goes quiet
    await musicStateWhere(c.so, x => chans(x)[0]?.now === null)
    c.so.emit('music:previous', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(3))
    expect(play).toHaveBeenLastCalledWith(c.room, ch, asked, 0)
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  /** A catalog song in `owner`'s library, with a name of its own so it can be told from the lookup's. */
  const saveSong = (owner: TestUser, id: string, durationSec = 180) =>
    Track.create({
      ownerId: new Types.ObjectId(owner.id), title: 'Saved Title', artist: 'Saved Artist', album: '',
      durationSec, bytes: 0, store: { kind: 'catalog', id }, source: 'catalog', scan: 'skipped',
    })

  it('a saved catalog song from the library plays through the provider', async () => {
    const c = await crew(0)
    const saved = await saveSong(c.owner, 'm1')
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', trackId: String(saved._id) })
    const state = await musicStateWhere(c.so, x => x.channels.length === 1)

    // Its name and length are the reference's; the cover and the opaque value are the lookup's.
    expect(chans(state)[0].now).toMatchObject({
      kind: 'catalog', title: 'Saved Title', artist: 'Saved Artist', durationSec: 180,
      ref: 'm1', coverPath: '/music/cover/catalog/m1', url: null,
    })
    expect(lookup).toHaveBeenCalledWith(['m1'], c.owner.id)
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    expect(play).toHaveBeenCalledWith(c.room, chans(state)[0].id, {
      id: 'm1', data: known.get('m1')!.data, title: 'Saved Title', artist: 'Saved Artist',
    }, 0)
    expect(JSON.stringify(state)).not.toContain('opaque-m1')
  })

  it('a saved song the lookup cannot find still plays, without data', async () => {
    const c = await crew(0)
    const ch = await start(c)
    const saved = await saveSong(c.owner, 'gone', 0)
    c.so.emit('music:queue', { ...at(c, ch), trackId: String(saved._id) })
    const state = await queued(c, 1)

    // A length nobody knew is unknown, not zero.
    expect(chans(state)[0].queue[0]).toMatchObject({ kind: 'catalog', title: 'Saved Title', durationSec: null, coverPath: null })
    c.so.emit('music:skip', at(c, ch))
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    expect(play).toHaveBeenCalledWith(c.room, ch, { id: 'gone', data: null, title: 'Saved Title', artist: 'Saved Artist' }, 0)
  })

  it('a saved song is refused with the plain note, as a catalog id is, while the private music db is down', async () => {
    const c = await crew(0)
    const ch = await start(c)
    const saved = await saveSong(c.owner, 'gone')
    for (const s of ['unavailable', 'absent'] as const) {
      status = s
      const err = nextEvent(c.so, 'music:error')
      c.so.emit('music:queue', { ...at(c, ch), trackId: String(saved._id) })
      expect(await err, s).toEqual({ reason: DOWN, channelId: ch })
    }
    expect(view(c).queued).toBe(0)

    // Starting a channel with it is refused the same way, and makes no channel.
    const made = nextEvent(c.so, 'music:error')
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Second', trackId: String(saved._id) })
    expect((await made).reason).toBe(DOWN)
    expect(musicRooms.channelsHere(c.room)).toBe(1)
  })

  it('a stored file of the library is queued whatever the private music db is doing', async () => {
    const c = await crew(0)
    const ch = await start(c)
    status = 'absent'
    const own = await Track.create({
      ownerId: new Types.ObjectId(c.owner.id), title: 'Own File', durationSec: 60, bytes: 1,
      store: { kind: 'gridfs', id: new Types.ObjectId() }, source: 'upload', scan: 'skipped',
    })
    c.so.emit('music:queue', { ...at(c, ch), trackId: String(own._id) })
    const state = await queued(c, 1)

    expect(chans(state)[0].queue[0]).toMatchObject({ kind: 'library', title: 'Own File' })
    expect(lookup).not.toHaveBeenCalled()
    expect(fresh).not.toHaveBeenCalled()
  })

  it("another member's saved song is refused like any other track of theirs", async () => {
    const c = await crew(1, 'call')
    const ch = await start(c)
    const saved = await saveSong(c.owner, 'm1')
    const err = nextEvent(c.sp[0], 'music:error')
    c.sp[0].emit('music:queue', { ...at(c, ch), trackId: String(saved._id) })

    expect((await err).reason).toBe('No such track.')
    expect(lookup).not.toHaveBeenCalled()
  })

  it('records a catalog play in the history by its id and name, never the opaque value or an address', async () => {
    const c = await crew(0)
    c.so.emit('music:create', { conversationId: c.voice.id, kind: 'channel', name: 'Chill', source: { kind: 'catalog', id: 'm1' } })
    await musicStateWhere(c.so, x => x.channels.length === 1)
    let entries: unknown[] = []
    for (let i = 0; i < 40 && entries.length === 0; i++) {
      await sleep(50)
      entries = (await app().get(`/music/history/${c.voice.id}`).set(auth(c.owner))).body.entries
    }
    expect(entries).toEqual([{
      kind: 'catalog', ref: 'm1', title: 'Chera Rafti', artist: 'Ebi', durationSec: 200,
      addedBy: c.owner.id, playedAt: expect.any(String),
      // The lookup is a stand-in here, so no cover is known.
      cover: null, coverPath: null,
    }])
    const stored = JSON.stringify(await MusicHistory.find().lean())
    expect(stored).not.toContain('"data"')
    for (const text of [JSON.stringify(entries), stored]) {
      expect(text).not.toContain('opaque-m1')
      expect(text).not.toContain('cdn.example.test')
    }
  })
})
