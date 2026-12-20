/**
 * Who is watching each stream, end to end over sockets.
 *
 * A watcher's client sends the whole list of streams it has joined
 * (`stream:watching`), and everyone seated in that call hears the room's
 * picture (`stream:watchers`). The store's own rules are in
 * streamWatchersStore.test.ts; these check the wiring the store cannot see:
 * which room a report lands in, who hears about it, and what clears it.
 *
 * Only people in the call hear it. A stream's watchers are the call's own
 * business, and a voice channel's text room (`chan:`) reaches everyone who can
 * see the channel, so this is sent to seated connections, not to that room.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth, befriend,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Conversation } from '../models/Conversation'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const track = (s: ClientSocket) => { open.push(s); return s }

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'EA' })).body.server
const mkVoice = async (u: TestUser, sid: string) =>
  (await app().post(`/servers/${sid}/channels`).set(auth(u)).send({ type: 'voice', name: 'Lounge' })).body.channel

/** Resolves once this room's occupancy is exactly `ids`. */
const settledWith = (s: ClientSocket, room: string, ids: string[]): Promise<any> =>
  new Promise(resolve => {
    const on = (p: any) => {
      if (p.room !== room) return
      if (p.userIds.length === ids.length && ids.every(i => p.userIds.includes(i))) { s.off('call:state', on); resolve(p) }
    }
    s.on('call:state', on)
  })

/** Resolves on the first stream:watchers for `room` that `ok` accepts. */
const watchersWhere = (s: ClientSocket, room: string, ok: (streams: Record<string, string[]>) => boolean, ms = 3000): Promise<Record<string, string[]>> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => { s.off('stream:watchers', on); reject(new Error('no matching stream:watchers')) }, ms)
    const on = (p: any) => {
      if (p?.room !== room || !ok(p.streams)) return
      clearTimeout(timer); s.off('stream:watchers', on); resolve(p.streams)
    }
    s.on('stream:watchers', on)
  })

/** Every stream:watchers this socket gets for `room` over `ms`. */
const collect = (s: ClientSocket, room: string, ms = 300): Promise<any[]> =>
  new Promise(resolve => {
    const got: any[] = []
    const on = (p: any) => { if (p?.room === room) got.push(p.streams) }
    s.on('stream:watchers', on)
    setTimeout(() => { s.off('stream:watchers', on); resolve(got) }, ms)
  })

const empty = (st: Record<string, string[]>) => Object.keys(st).length === 0

/** A voice channel with `members` in its server, and the room name. */
const channelCall = async (members: TestUser[]) => {
  const [owner, ...rest] = members
  const s = await mkServer(owner)
  if (rest.length) await Server.updateOne({ _id: s.id }, { $push: { members: { $each: rest.map(m => m.id) } } })
  const v = await mkVoice(owner, s.id)
  return { id: v.id as string, room: `voice:${v.id}` }
}

/**
 * Seat these sockets in the call, waiting until all of them are in and each
 * has had its own answer to joining (a stream:watchers sent to it alone, which
 * lands after the occupancy broadcast and would otherwise leak into the next
 * thing a test listens for).
 */
const joinAll = async (pairs: [ClientSocket, TestUser][], conversationId: string, kind: 'channel' | 'group' | 'dm', room: string, conv?: (u: TestUser) => string) => {
  const done = settledWith(pairs[0][0], room, pairs.map(([, u]) => u.id))
  const answered = pairs.map(([s]) => watchersWhere(s, room, () => true))
  for (const [s, u] of pairs) s.emit('call:join', { conversationId: conv ? conv(u) : conversationId, kind })
  await Promise.all([done, ...answered])
}

describe('stream:watching', () => {
  it('tells everyone in the call who is watching whom', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const toA = watchersWhere(aSock, call.room, st => !empty(st))
    const toB = watchersWhere(bSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    expect(await toA).toEqual({ [a.id]: [b.id] })
    expect(await toB).toEqual({ [a.id]: [b.id] })
  })

  it('is not sent to people who can see the channel but are not in the call', async () => {
    const a = await register(), b = await register(), c = await register()
    const call = await channelCall([a, b, c])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    const cSock = track(await connectSocket(sockets.url, c.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const toC = collect(cSock, call.room)
    const toA = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await toA
    expect(await toC).toEqual([])
  })

  it('cannot name somebody who is not in the call', async () => {
    const a = await register(), b = await register(), c = await register()
    const call = await channelCall([a, b, c])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const toA = collect(aSock, call.room)
    bSock.emit('stream:watching', { sharers: [c.id] })
    expect(await toA).toEqual([])
  })

  it('says nothing when the same list comes again', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const first = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await first
    const again = collect(aSock, call.room)
    bSock.emit('stream:watching', { sharers: [a.id] })
    expect(await again).toEqual([])
  })

  it('drops a watcher who hangs up', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const watching = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await watching
    const gone = watchersWhere(aSock, call.room, empty)
    bSock.emit('call:leave', { conversationId: call.id, kind: 'channel' })
    expect(await gone).toEqual({})
  })

  it('empties a stream when its share ends', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    aSock.emit('voice:state', { muted: false, deafened: false, sharing: true })
    const watching = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await watching
    const ended = watchersWhere(bSock, call.room, empty)
    aSock.emit('voice:state', { muted: false, deafened: false, sharing: false })
    expect(await ended).toEqual({})
  })

  it('tells somebody who joins what is already being watched', async () => {
    const a = await register(), b = await register(), c = await register()
    const call = await channelCall([a, b, c])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    const cSock = track(await connectSocket(sockets.url, c.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const watching = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await watching
    const toC = watchersWhere(cSock, call.room, st => !empty(st))
    cSock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    expect(await toC).toEqual({ [a.id]: [b.id] })
  })

  it('tells a connection that rejoins after a blip', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], call.id, 'channel', call.room)

    const watching = watchersWhere(aSock, call.room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    await watching
    // a's page comes back on a new socket while the old one is still seated.
    const a2 = track(await connectSocket(sockets.url, a.token))
    const toA2 = watchersWhere(a2, call.room, st => !empty(st))
    a2.emit('call:rejoin', { conversationId: call.id, kind: 'channel' })
    expect(await toA2).toEqual({ [a.id]: [b.id] })
  })

  it('stores nothing for a connection that is not in a call', async () => {
    const a = await register(), b = await register()
    const call = await channelCall([a, b])
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a]], call.id, 'channel', call.room)
    // b reports before joining, naming somebody who IS in the call: b has no
    // seat, so there is no call to put it in.
    const toA = collect(aSock, call.room)
    bSock.emit('stream:watching', { sharers: [a.id] })
    expect(await toA).toEqual([])
    const toB = watchersWhere(bSock, call.room, () => true)
    bSock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    expect(await toB).toEqual({})
  })

  it('works in a group call', async () => {
    const a = await register(), b = await register()
    const group = await Conversation.create({
      type: 'group', owner: a.id, members: [a.id, b.id], lastMessageAt: new Date(),
    })
    const gid = group._id.toString(), room = `group:${gid}`
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], gid, 'group', room)

    const toA = watchersWhere(aSock, room, st => !empty(st))
    bSock.emit('stream:watching', { sharers: [a.id] })
    expect(await toA).toEqual({ [a.id]: [b.id] })
  })

  it('works in a DM call', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    const room = `dm:${[a.id, b.id].sort().join('_')}`
    const aSock = track(await connectSocket(sockets.url, a.token))
    const bSock = track(await connectSocket(sockets.url, b.token))
    await joinAll([[aSock, a], [bSock, b]], '', 'dm', room, u => (u.id === a.id ? b.id : a.id))

    const toB = watchersWhere(bSock, room, st => !empty(st))
    aSock.emit('stream:watching', { sharers: [b.id] })
    expect(await toB).toEqual({ [b.id]: [a.id] })
  })
})
