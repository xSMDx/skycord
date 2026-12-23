import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import { app, connectDb, disconnectDb, resetDb, register, auth, withSocketServer, connectSocket, nextEvent } from './helpers'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { ServerBan } from '../models/ServerBan'
import { PERMISSIONS, serializeBits } from '../permissions'

/**
 * An id is hex, so ABC… and abc… are the same person to the database and two
 * different strings to `===`. Every rule about who may act on whom compares
 * strings: written in capitals, the owner's id read as "some stranger of no
 * rank", and a moderator could ban the owner from their own server.
 */
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<typeof import('livekit-server-sdk')>()),
  RoomServiceClient: class { removeParticipant = async () => undefined; mutePublishedTrack = async () => undefined },
}))

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []
beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

/** An owner, a moderator holding `perms`, someone of higher rank, and a plain member. */
const setup = async (perms: bigint) => {
  const owner = await register(), mod = await register(), senior = await register(), member = await register()
  const { server } = (await app().post('/servers').set(auth(owner)).send({ name: 'Case' })).body
  const low = await Role.create({ server: server.id, name: 'mod', position: 1, permissions: serializeBits(perms) })
  const high = await Role.create({ server: server.id, name: 'senior', position: 5, permissions: '0' })
  await Server.updateOne({ _id: server.id }, {
    $push: {
      members: { $each: [mod.id, senior.id, member.id] },
      memberRoles: { $each: [{ user: mod.id, roles: [low._id] }, { user: senior.id, roles: [high._id] }] },
    },
  })
  return { owner, mod, senior, member, sid: server.id as string, low: low._id.toString() }
}
const members = async (sid: string) => (await Server.findById(sid))!.members.map(String)

describe('an id written in capitals is the same person', () => {
  it('ban: neither the owner, nor someone above you, nor yourself', async () => {
    const { owner, mod, senior, sid } = await setup(PERMISSIONS.BanMembers)
    for (const u of [owner, senior, mod]) {
      const res = await app().put(`/servers/${sid}/bans/${u.id.toUpperCase()}`).set(auth(mod)).send({})
      expect([400, 403], u.id).toContain(res.status)
      expect(await members(sid)).toContain(u.id)
    }
    expect(await ServerBan.countDocuments()).toBe(0)
  })

  it('kick: neither the owner nor someone above you', async () => {
    const { owner, mod, senior, sid } = await setup(PERMISSIONS.KickMembers)
    for (const u of [owner, senior]) {
      const res = await app().delete(`/servers/${sid}/members/${u.id.toUpperCase()}`).set(auth(mod))
      expect([400, 403], u.id).toContain(res.status)
      expect(await members(sid)).toContain(u.id)
    }
  })

  it('a ban you may make still takes their devices out, and tells them', async () => {
    const { mod, member, sid } = await setup(PERMISSIONS.BanMembers)
    const s = await connectSocket(sockets.url, member.token); open.push(s)
    const told = nextEvent(s, 'server:notice'), left = nextEvent(s, 'server:memberLeft')
    expect((await app().put(`/servers/${sid}/bans/${member.id.toUpperCase()}`).set(auth(mod)).send({})).status).toBe(200)
    expect(await told).toMatchObject({ kind: 'ban' })
    expect(await left).toMatchObject({ userId: member.id })
    expect((await app().delete(`/servers/${sid}/bans/${member.id.toUpperCase()}`).set(auth(mod))).status).toBe(200)
    expect(await ServerBan.countDocuments()).toBe(0)
  })

  it('roles and voice moderation refuse the owner and the senior too', async () => {
    const { owner, mod, senior, sid, low } = await setup(PERMISSIONS.ManageRoles | PERMISSIONS.MuteMembers | PERMISSIONS.MoveMembers)
    for (const u of [owner, senior]) {
      const id = u.id.toUpperCase()
      const got = [
        (await app().put(`/servers/${sid}/members/${id}/roles`).set(auth(mod)).send({ roles: [] })).status,
        (await app().patch(`/servers/${sid}/members/${id}/voice`).set(auth(mod)).send({ serverMuted: true })).status,
        (await app().post(`/servers/${sid}/members/${id}/voice/disconnect`).set(auth(mod)).send({})).status,
      ]
      expect(got.every(x => x >= 400 && x < 500), `${u === owner ? 'owner' : 'senior'} ${got}`).toBe(true)
    }
    expect(low).toBeTruthy()
  })
})
