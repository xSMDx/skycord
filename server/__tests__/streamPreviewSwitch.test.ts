/**
 * The sharer's "Let others see a preview of my screen" switch, on the server.
 *
 * The client reports the switch with its voice state (`preview`, true unless it
 * says false: a client from before the switch sends nothing and is "on"). While
 * it is off the server takes no picture from that person, drops the one it
 * holds the moment the switch goes off (also in the middle of a share), and
 * never serves one, so a stale picture cannot outlive the switch. The rest of
 * the preview rules are in streamPreview.test.ts.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { streamPreviews } from '../utils/streamPreviews'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const track = (s: ClientSocket) => { open.push(s); return s }

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'Switch' })).body.server
const mkVoice = async (u: TestUser, sid: string) =>
  (await app().post(`/servers/${sid}/channels`).set(auth(u)).send({ type: 'voice', name: 'Lounge' })).body.channel

const channelCall = async (owner: TestUser, others: TestUser[] = []) => {
  const s = await mkServer(owner)
  if (others.length) await Server.updateOne({ _id: s.id }, { $push: { members: { $each: others.map(m => m.id) } } })
  const v = await mkVoice(owner, s.id)
  return { id: v.id as string, sid: s.id as string, room: `voice:${v.id}` }
}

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

/**
 * Report a voice state and wait until the room shows it. `preview` is left out
 * of the payload when undefined, which is what a client from before the switch
 * sends.
 */
const report = async (
  s: ClientSocket, u: TestUser, call: { room: string },
  over: { sharing: boolean; preview?: boolean },
) => {
  const seen = stateWhere(s, call.room, p => {
    const st = p.states?.[u.id]
    return !!st && st.sharing === over.sharing && (over.preview === undefined || st.preview === over.preview)
  })
  s.emit('voice:state', {
    muted: false, deafened: false, sharing: over.sharing,
    ...(over.preview === undefined ? {} : { preview: over.preview }),
  })
  return seen
}

/** A sharer, seated and sharing, with the switch as given (undefined: not reported at all). */
const sharer = async (call: { id: string; room: string }, u: TestUser, preview?: boolean) => {
  const sock = track(await connectSocket(sockets.url, u.token))
  await seat(sock, u, call)
  await report(sock, u, call, { sharing: true, preview })
  return sock
}

const put = (u: TestUser) =>
  app().put('/voice/stream-preview').set(auth(u)).set('Content-Type', 'image/jpeg').send(JPEG)
const get = (u: TestUser, channelId: string, sharerId: string) =>
  app().get(`/voice/stream-preview/${channelId}/${sharerId}`).set(auth(u)).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = []
    res.on('data', (c: Buffer) => chunks.push(c))
    res.on('end', () => cb(null, Buffer.concat(chunks)))
  })

describe('with the switch on (today\'s behaviour)', () => {
  it('takes and serves a picture when the client says preview: true', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharer(call, a, true)
    expect((await put(a)).status).toBe(204)
    expect((await get(b, call.id, a.id)).status).toBe(200)
  })

  it('a client that sends no flag at all is on: nothing changes for it', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharer(call, a, undefined)
    expect((await put(a)).status).toBe(204)
    expect((await get(b, call.id, a.id)).status).toBe(200)
  })

  it('tells the room the flag as true by default', async () => {
    const a = await register()
    const call = await channelCall(a)
    const sock = track(await connectSocket(sockets.url, a.token))
    await seat(sock, a, call)
    const st = await report(sock, a, call, { sharing: true })
    expect(st.states[a.id].preview).toBe(true)
  })
})

describe('with the switch off', () => {
  it('takes no picture from them: 403, and nothing is stored', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharer(call, a, false)
    expect((await put(a)).status).toBe(403)
    expect(streamPreviews.get(call.room, a.id)).toBeNull()
    expect((await get(b, call.id, a.id)).status).toBe(404)
  })

  it('tells the room, so a viewer can show the right placeholder', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const viewer = track(await connectSocket(sockets.url, b.token))
    await seat(viewer, b, call)
    const told = stateWhere(viewer, call.room, p => p.states?.[a.id]?.preview === false && p.states?.[a.id]?.sharing === true)
    await sharer(call, a, false)
    expect((await told).states[a.id].preview).toBe(false)
  })

  it('drops the picture it already holds the moment the switch goes off, in the middle of a share', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const sock = await sharer(call, a, true)
    expect((await put(a)).status).toBe(204)
    expect((await get(b, call.id, a.id)).status).toBe(200)

    await report(sock, a, call, { sharing: true, preview: false })

    expect(streamPreviews.get(call.room, a.id)).toBeNull()
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await put(a)).status).toBe(403)
  })

  it('never serves a picture while it is off, even one that somehow sits in the store', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    await sharer(call, a, false)
    streamPreviews.put(call.room, a.id, JPEG, Date.now())      // a stale picture the drop missed
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await get(a, call.id, a.id)).status).toBe(404)
  })

  it('turned back on in the middle of a share, the next picture is taken and served', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const sock = await sharer(call, a, true)
    expect((await put(a)).status).toBe(204)
    await report(sock, a, call, { sharing: true, preview: false })
    expect((await put(a)).status).toBe(403)
    await report(sock, a, call, { sharing: true, preview: true })
    expect((await put(a)).status).toBe(204)
    expect((await get(b, call.id, a.id)).status).toBe(200)
  })

  it('a share that starts with it off, then ends and starts again with it on, begins with no picture', async () => {
    const a = await register(), b = await register()
    const call = await channelCall(a, [b])
    const sock = await sharer(call, a, false)
    await report(sock, a, call, { sharing: false, preview: false })
    await report(sock, a, call, { sharing: true, preview: true })
    expect((await get(b, call.id, a.id)).status).toBe(404)
    expect((await put(a)).status).toBe(204)
  })
})
