import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { voiceRoomOfUser, cancelAllCallEnds } from '../sockets/chatSocket'

/**
 * Kick and ban.
 *
 * No media server here. evictFromVoice builds a LiveKit RoomServiceClient, and
 * without this mock it would dial the CI placeholder address and log a refused
 * connection; with it the call is observable. The rest of the SDK stays real.
 */
const removeParticipant = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<typeof import('livekit-server-sdk')>()),
  RoomServiceClient: class { removeParticipant = removeParticipant },
}))

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  // Those disconnects schedule call ends; drop them so a timer cannot write
  // into the next test's database.
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  removeParticipant.mockClear()
  await resetDb()
})

const track = (s: ClientSocket) => { open.push(s); return s }

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'KB' })).body

const joinAsMember = async (sid: string, uid: string) =>
  Server.updateOne({ _id: sid }, { $push: { members: uid } })

const kick = (u: TestUser, sid: string, uid: string) =>
  app().delete(`/servers/${sid}/members/${uid}`).set(auth(u))

describe('kick and leave take the member out of a live voice call', () => {
  it('kick drops the kicked member from a live voice call in that server', async () => {
    const owner = await register(), victim = await register()
    const { server, channels } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    const voice = channels.find((c: any) => c.type === 'voice')

    // Seeded through a real call:join, never by writing the call map: how
    // seats are tracked inside chatSocket is not this test's business.
    const vSock = track(await connectSocket(sockets.url, victim.token))
    const state = nextEvent(vSock, 'call:state')
    vSock.emit('call:join', { conversationId: voice.id, kind: 'channel' })
    await state
    expect(voiceRoomOfUser(victim.id)).toBe(`voice:${voice.id}`)

    const told = nextEvent(vSock, 'voice:disconnected')
    const res = await kick(owner, server.id, victim.id)
    expect(res.status).toBe(200)

    expect(voiceRoomOfUser(victim.id)).toBeNull()
    // Their own client is told, so it can tear the call down.
    expect(await told).toMatchObject({ serverId: server.id, userId: victim.id, channelId: voice.id })
    expect(removeParticipant).toHaveBeenCalledWith(`voice:${voice.id}`, victim.id)
  })

  it('kick leaves a voice call in ANOTHER server alone', async () => {
    const ownerA = await register(), ownerB = await register(), victim = await register()
    const a = await mkServer(ownerA)
    const b = await mkServer(ownerB)
    await joinAsMember(a.server.id, victim.id)
    await joinAsMember(b.server.id, victim.id)
    const voiceB = b.channels.find((c: any) => c.type === 'voice')

    const vSock = track(await connectSocket(sockets.url, victim.token))
    const state = nextEvent(vSock, 'call:state')
    vSock.emit('call:join', { conversationId: voiceB.id, kind: 'channel' })
    await state

    expect((await kick(ownerA, a.server.id, victim.id)).status).toBe(200)

    // Out of A's member list, still in B's call.
    const aAfter = await Server.findById(a.server.id).lean()
    expect(aAfter!.members.map(m => m.toString())).not.toContain(victim.id)
    expect(voiceRoomOfUser(victim.id)).toBe(`voice:${voiceB.id}`)
    expect(removeParticipant).not.toHaveBeenCalled()
  })
})
