/**
 * A sharer's preview picture, end to end: PUT /voice/stream-preview from the
 * sharer, GET /voice/stream-preview/:channelId/:userId for anyone who may see
 * the channel, and what clears it. The store's own rules are in
 * streamPreviewStore.test.ts.
 *
 * The picture is only ever for a share that is live: it is refused from anyone
 * who is not sharing in a call, and it is gone the moment the share ends, the
 * sharer leaves or the room empties.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Role } from '../models/Role'
import { PERMISSIONS } from '../permissions'
import { streamPreviews, PREVIEW_MAX_BYTES } from '../utils/streamPreviews'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const track = (s: ClientSocket) => { open.push(s); return s }

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'Previews' })).body.server
const mkVoice = async (u: TestUser, sid: string) =>
  (await app().post(`/servers/${sid}/channels`).set(auth(u)).send({ type: 'voice', name: 'Lounge' })).body.channel

/** A voice channel with these people in its server. */
const channelCall = async (owner: TestUser, others: TestUser[] = []) => {
  const s = await mkServer(owner)
  if (others.length) await Server.updateOne({ _id: s.id }, { $push: { members: { $each: others.map(m => m.id) } } })
  const v = await mkVoice(owner, s.id)
  return { id: v.id as string, sid: s.id as string, room: `voice:${v.id}` }
}

/** Resolves on the first call:state for `room` that `ok` accepts. */
const stateWhere = (s: ClientSocket, room: string, ok: (p: any) => boolean, ms = 3000): Promise<any> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => { s.off('call:state', on); reject(new Error('no matching call:state')) }, ms)
    const on = (p: any) => { if (p?.room === room && ok(p)) { clearTimeout(timer); s.off('call:state', on); resolve(p) } }
    s.on('call:state', on)
  })

const seat = async (s: ClientSocket, u: TestUser, call: { id: string; room: string }) => {
  const seated = stateWhere(s, call.room, p => p.userIds.includes(u.id))
  s.emit('call:join', { conversationId: call.id, kind: 'channel' })
  await seated
}

const setSharing = async (s: ClientSocket, u: TestUser, call: { room: string }, sharing: boolean) => {
  const seen = stateWhere(s, call.room, p => !!p.states?.[u.id] && p.states[u.id].sharing === sharing)
  s.emit('voice:state', { muted: false, deafened: false, sharing })
  await seen
}

/** The sharer, seated and sharing, plus their socket. */
const sharerIn = async (call: { id: string; room: string }, u: TestUser) => {
  const sock = track(await connectSocket(sockets.url, u.token))
  await seat(sock, u, call)
  await setSharing(sock, u, call, true)
  return sock
}

const put = (u: TestUser, body: Buffer | string = JPEG, type = 'image/jpeg') =>
  app().put('/voice/stream-preview').set(auth(u)).set('Content-Type', type).send(body)
const get = (u: TestUser, channelId: string, sharerId: string) =>
  app().get(`/voice/stream-preview/${channelId}/${sharerId}`).set(auth(u)).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = []
    res.on('data', (c: Buffer) => chunks.push(c))
    res.on('end', () => cb(null, Buffer.concat(chunks)))
  })

describe('PUT /voice/stream-preview', () => {
  it('takes a picture from someone sharing in a call: 204', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    expect((await put(a)).status).toBe(204)
    expect(streamPreviews.get(call.room, a.id)?.bytes).toEqual(JPEG)
  })

  it('refuses someone who is not in a call: 403', async () => {
    const a = await register()
    await channelCall(a)
    expect((await put(a)).status).toBe(403)
  })

  it('refuses someone seated in a call who is not sharing: 403', async () => {
    const a = await register()
    const call = await channelCall(a)
    const sock = track(await connectSocket(sockets.url, a.token))
    await seat(sock, a, call)
    expect((await put(a)).status).toBe(403)
    expect(streamPreviews.get(call.room, a.id)).toBeNull()
  })

  it('refuses anything that is not a JPEG: 415', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    // A PNG under a JPEG label, an SVG, and a JPEG under another label.
    expect((await put(a, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).status).toBe(415)
    expect((await put(a, '<svg onload="x()"/>')).status).toBe(415)
    expect((await put(a, JPEG, 'image/png')).status).toBe(415)
    expect((await put(a, Buffer.alloc(0))).status).toBe(415)
    expect(streamPreviews.get(call.room, a.id)).toBeNull()
  })

  it('refuses a picture over 48 KB: 413', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    const big = Buffer.concat([JPEG.subarray(0, 3), Buffer.alloc(PREVIEW_MAX_BYTES + 1, 1)])
    const res = await put(a, big)
    expect(res.status).toBe(413)
    expect(res.body.message).toBeTruthy()
    expect(streamPreviews.get(call.room, a.id)).toBeNull()
  })

  it('takes a picture of exactly 48 KB', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    const edge = Buffer.concat([JPEG.subarray(0, 3), Buffer.alloc(PREVIEW_MAX_BYTES - 3, 1)])
    expect((await put(a, edge)).status).toBe(204)
  })

  it('takes one picture in five seconds: the next is 429 and keeps the first', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    expect((await put(a)).status).toBe(204)
    const other = Buffer.concat([JPEG.subarray(0, 3), Buffer.from([9, 9, 9])])
    const res = await put(a, other)
    expect(res.status).toBe(429)
    expect(res.headers['retry-after']).toBeTruthy()
    expect(streamPreviews.get(call.room, a.id)?.bytes).toEqual(JPEG)
  })

  it('a refused picture does not use up the gap', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    expect((await put(a, '<svg/>')).status).toBe(415)
    expect((await put(a)).status).toBe(204)
  })

  it('needs a signed-in user: 401', async () => {
    const res = await app().put('/voice/stream-preview').set('Content-Type', 'image/jpeg').send(JPEG)
    expect(res.status).toBe(401)
  })
})

describe('GET /voice/stream-preview/:channelId/:userId', () => {
  it('gives a member of the server the sharer\'s latest picture, uncached', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharerIn(call, a)
    await put(a)
    const res = await get(b, call.id, a.id)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/^image\/jpeg/)
    expect(res.headers['cache-control']).toMatch(/no-store/)
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.compare(res.body as Buffer, JPEG)).toBe(0)
  })

  it('gives the sharer their own picture too', async () => {
    const a = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    await put(a)
    expect((await get(a, call.id, a.id)).status).toBe(200)
  })

  it('says 404 when there is no picture yet', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharerIn(call, a)
    expect((await get(b, call.id, a.id)).status).toBe(404)
  })

  it('says 404 to someone outside the server, as if there were nothing', async () => {
    const a = await register(), outsider = await register()
    const call = await channelCall(a)
    await sharerIn(call, a)
    await put(a)
    expect((await get(outsider, call.id, a.id)).status).toBe(404)
  })

  it('says 404 to a member who cannot see the channel', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharerIn(call, a)
    await put(a)
    await app().get(`/servers/${call.sid}/roles`).set(auth(a))
    const everyone = await Role.findOne({ server: call.sid, isEveryone: true })
    const lock = (PERMISSIONS.ViewChannels | PERMISSIONS.Connect).toString()
    await Channel.updateOne({ _id: call.id }, { $set: { overwrites: [{ id: everyone!._id, type: 'role', allow: '0', deny: lock }] } })
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await get(a, call.id, a.id)).status).toBe(200)
  })

  it('says 404 for an id that is not an id, and for a channel that is not a voice channel', async () => {
    const a = await register()
    const s = await mkServer(a)
    const text = (await app().post(`/servers/${s.id}/channels`).set(auth(a)).send({ type: 'text', name: 'chat' })).body.channel
    expect((await get(a, 'not-an-id', a.id)).status).toBe(404)
    expect((await get(a, text.id, a.id)).status).toBe(404)
  })

  it('needs a signed-in user: 401', async () => {
    expect((await app().get('/voice/stream-preview/x/y')).status).toBe(401)
  })
})

describe('when the picture goes', () => {
  it('the share ends: gone, and no new picture is taken', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const sock = await sharerIn(call, a)
    await put(a)
    expect((await get(b, call.id, a.id)).status).toBe(200)
    await setSharing(sock, a, call, false)
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await put(a)).status).toBe(403)
  })

  it('the next share starts with no picture and a fresh gap', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const sock = await sharerIn(call, a)
    await put(a)
    await setSharing(sock, a, call, false)
    await setSharing(sock, a, call, true)
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await put(a)).status).toBe(204)
  })

  it('the sharer leaves while others stay: gone', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const aSock = await sharerIn(call, a)
    const bSock = track(await connectSocket(sockets.url, b.token))
    await seat(bSock, b, call)
    await put(a)
    const left = stateWhere(bSock, call.room, p => !p.userIds.includes(a.id))
    aSock.emit('call:leave', { conversationId: call.id, kind: 'channel' })
    await left
    expect((await get(b, call.id, a.id)).status).toBe(404)
  })

  it('the last person leaves and the room empties: gone', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const aSock = await sharerIn(call, a)
    await put(a)
    aSock.emit('call:leave', { conversationId: call.id, kind: 'channel' })
    await new Promise(r => setTimeout(r, 300))
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect(streamPreviews.get(call.room, a.id)).toBeNull()
  })

  it('the sharer\'s connection drops: gone', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const aSock = await sharerIn(call, a)
    const bSock = track(await connectSocket(sockets.url, b.token))
    await seat(bSock, b, call)
    await put(a)
    const left = stateWhere(bSock, call.room, p => !p.userIds.includes(a.id))
    aSock.disconnect()
    await left
    expect((await get(b, call.id, a.id)).status).toBe(404)
  })

  it('a moderator disconnects the sharer: gone', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharerIn(call, b)
    await put(b)
    const bSock = open[open.length - 1]
    const out = stateWhere(bSock, call.room, p => !p.userIds.includes(b.id))
    const res = await app().post(`/servers/${call.sid}/members/${b.id}/voice/disconnect`).set(auth(a))
    expect(res.status).toBeLessThan(300)
    await out
    expect((await get(a, call.id, b.id)).status).toBe(404)
  })
})
