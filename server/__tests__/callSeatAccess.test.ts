/**
 * Who may be seated in a voice channel's call, over the socket.
 *
 * The voice token route checks ViewChannels (404) and Connect (403). The seat
 * is a second door into the same call, and a seat now carries more than it did:
 * the live picture of who is sharing and who is watching them (`stream:watchers`)
 * and the right to put a preview picture into the channel. So the socket
 * applies the same rule as the token route, or a member who cannot see a
 * private channel could sit in it with a modified client and read its streams.
 *
 * Found by the final review of voice-share-presence.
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
import { isInCall, cancelAllCallEnds } from '../sockets/chatSocket'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  await resetDb()
})

const track = (s: ClientSocket) => { open.push(s); return s }
const settle = (ms = 400) => new Promise(r => setTimeout(r, ms))

/** A voice channel owned by `owner`, with `member` in its server. */
const channelFor = async (owner: TestUser, member: TestUser) => {
  const s = (await app().post('/servers').set(auth(owner)).send({ name: 'Seats' })).body.server
  await Server.updateOne({ _id: s.id }, { $push: { members: member.id } })
  const v = (await app().post(`/servers/${s.id}/channels`).set(auth(owner)).send({ type: 'voice', name: 'Lounge' })).body.channel
  return { id: v.id as string, sid: s.id as string, room: `voice:${v.id}` }
}

/** Takes these permissions away from @everyone on the channel. */
const deny = async (owner: TestUser, call: { id: string; sid: string }, bits: number) => {
  await app().get(`/servers/${call.sid}/roles`).set(auth(owner))   // makes sure the @everyone role exists
  const everyone = await Role.findOne({ server: call.sid, isEveryone: true })
  await Channel.updateOne({ _id: call.id }, {
    $set: { overwrites: [{ id: everyone!._id, type: 'role', allow: '0', deny: String(bits) }] },
  })
}

describe('seating in a voice channel over the socket', () => {
  it('seats a member who may see and join it (the control)', async () => {
    const a = await register(), b = await register()
    const call = await channelFor(a, b)
    const sock = track(await connectSocket(sockets.url, b.token))
    sock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    await settle()
    expect(isInCall(call.room, b.id)).toBe(true)
  })

  it('does not seat a member who cannot see the channel, and tells them nothing about it', async () => {
    const a = await register(), b = await register()
    const call = await channelFor(a, b)
    await deny(a, call, PERMISSIONS.ViewChannels | PERMISSIONS.Connect)
    const sock = track(await connectSocket(sockets.url, b.token))
    const heard: string[] = []
    for (const ev of ['call:state', 'stream:watchers']) sock.on(ev, (p: any) => { if (p?.room === call.room) heard.push(ev) })
    sock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    await settle()
    expect(isInCall(call.room, b.id)).toBe(false)
    expect(heard).toEqual([])
  })

  it('does not seat a member who can see the channel but may not connect', async () => {
    const a = await register(), b = await register()
    const call = await channelFor(a, b)
    await deny(a, call, PERMISSIONS.Connect)
    const sock = track(await connectSocket(sockets.url, b.token))
    sock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    await settle()
    expect(isInCall(call.room, b.id)).toBe(false)
  })

  it('does not seat them on a rejoin either', async () => {
    const a = await register(), b = await register()
    const call = await channelFor(a, b)
    await deny(a, call, PERMISSIONS.ViewChannels | PERMISSIONS.Connect)
    const sock = track(await connectSocket(sockets.url, b.token))
    const heard: string[] = []
    sock.on('call:state', (p: any) => { if (p?.room === call.room) heard.push('call:state') })
    sock.emit('call:rejoin', { conversationId: call.id, kind: 'channel' })
    await settle()
    expect(isInCall(call.room, b.id)).toBe(false)
    expect(heard).toEqual([])
  })

  it('still seats the owner of a locked channel', async () => {
    const a = await register(), b = await register()
    const call = await channelFor(a, b)
    await deny(a, call, PERMISSIONS.ViewChannels | PERMISSIONS.Connect)
    const sock = track(await connectSocket(sockets.url, a.token))
    sock.emit('call:join', { conversationId: call.id, kind: 'channel' })
    await settle()
    expect(isInCall(call.room, a.id)).toBe(true)
  })
})
