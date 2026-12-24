/**
 * Moving a member between voice channels.
 *
 * Seats are made through a real socket (`call:join`), and the media server is
 * faked. A moved person may sit in the new channel without Connect for as long
 * as they are in it; the other access rules hold for them as for anyone.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { Channel } from '../models/Channel'
import { PERMISSIONS, serializeBits } from '../permissions'
import {
  voiceRoomOfUser, cancelAllCallEnds, setRosterProbe, sweepCallRosters, dropFromCall,
} from '../sockets/chatSocket'
import { checkVoiceRoom } from '../sockets/callAccess'
import { recordMove, resetMoves, wasMovedInto } from '../utils/movedIn'

const lk = vi.hoisted(() => ({
  remove: vi.fn(async (_room: string, _identity: string) => undefined),
}))
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<typeof import('livekit-server-sdk')>()),
  RoomServiceClient: class {
    removeParticipant = lk.remove
    updateParticipant = async () => undefined
    mutePublishedTrack = async () => undefined
    getParticipant = async () => ({ tracks: [] })
    listParticipants = async () => []
  },
}))

process.env.CALL_ROSTER_SWEEP_MS = '0'

const roster = new Map<string, string[]>()
let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => {
  await connectDb()
  sockets = await withSocketServer()
  setRosterProbe(async room => roster.get(room) ?? [])
})
afterAll(async () => { setRosterProbe(null); await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  resetMoves()
  lk.remove.mockClear()
  roster.clear()
  await resetDb()
})

const eventually = async (check: () => void, ms = 3000) => {
  const until = Date.now() + ms
  for (;;) {
    try { check(); return } catch (err) {
      if (Date.now() > until) throw err
      await new Promise(r => setTimeout(r, 30))
    }
  }
}
const settle = (ms = 400) => new Promise(r => setTimeout(r, ms))

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'VM' })).body
const joinAsMember = (sid: string, uid: string) =>
  Server.updateOne({ _id: sid }, { $push: { members: uid } })
const addVoice = async (u: TestUser, sid: string, name = 'second') =>
  (await app().post(`/servers/${sid}/channels`).set(auth(u)).send({ name, type: 'voice' })).body.channel

const grant = async (sid: string, uid: string, bits: bigint, position = 5) => {
  const role = await Role.create({ server: sid, name: 'granted', position, permissions: serializeBits(bits) })
  await Server.updateOne({ _id: sid }, { $push: { memberRoles: { user: uid, roles: [role._id] } } })
  return role
}

/** Deny `bits` to @everyone on a channel, through the API so running calls are re-checked. */
const deny = async (u: TestUser, sid: string, cid: string, bits: bigint) => {
  const roles = (await app().get(`/servers/${sid}/roles`).set(auth(u))).body.roles
  const everyone = roles.find((r: any) => r.isEveryone)
  const res = await app().patch(`/servers/${sid}/channels/${cid}`).set(auth(u)).send({
    overwrites: [{ id: everyone.id, type: 'role', allow: '0', deny: serializeBits(bits) }],
  })
  expect(res.status).toBe(200)
}

/** A connection that records what it is told. */
const connect = async (u: TestUser) => {
  const sock = await connectSocket(sockets.url, u.token)
  open.push(sock)
  const moved: any[] = []
  const told: any[] = []
  sock.on('voice:moved', p => moved.push(p))
  sock.on('voice:disconnected', p => told.push(p))
  return { sock, moved, told }
}
const call = (sock: ClientSocket, event: 'call:join' | 'call:leave' | 'call:rejoin', channelId: string) =>
  sock.emit(event, { conversationId: channelId, kind: 'channel' })

/** Put `u` in a voice channel the way the app does. */
const seat = async (u: TestUser, channelId: string) => {
  const c = await connect(u)
  for (let i = 0; i < 100 && voiceRoomOfUser(u.id) !== `voice:${channelId}`; i++) {
    if (i % 10 === 0) call(c.sock, 'call:join', channelId)
    await settle(40)
  }
  expect(voiceRoomOfUser(u.id)).toBe(`voice:${channelId}`)
  return c
}
type Conn = Awaited<ReturnType<typeof connect>>

/** What the moved person's app does: leave the old channel, join the new one. */
const follow = async (u: TestUser, c: Conn, from: string, to: string) => {
  call(c.sock, 'call:leave', from)
  call(c.sock, 'call:join', to)
  await eventually(() => expect(voiceRoomOfUser(u.id)).toBe(`voice:${to}`))
}

const moveTo = (u: TestUser, sid: string, uid: string, channelId: unknown) =>
  app().post(`/servers/${sid}/members/${uid}/voice/move`).set(auth(u)).send({ channelId })
const token = (u: TestUser, channelId: string) =>
  app().post('/voice/token').set(auth(u)).send({ conversationId: channelId, kind: 'channel' })

/** Owner, a moderator holding Move Members, a member, the default voice channel and a second one. */
const scene = async () => {
  const owner = await register(), mod = await register(), target = await register()
  const { server, channels } = await mkServer(owner)
  await joinAsMember(server.id, mod.id)
  await joinAsMember(server.id, target.id)
  await grant(server.id, mod.id, PERMISSIONS.MoveMembers)
  const from = channels.find((c: any) => c.type === 'voice')
  const text = channels.find((c: any) => c.type === 'text')
  const to = await addVoice(owner, server.id)
  return { owner, mod, target, server, from, to, text }
}

describe('POST /servers/:sid/members/:uid/voice/move: who may', () => {
  it('a moderator with Move Members above the target', async () => {
    const { mod, target, server, from, to } = await scene()
    await seat(target, from.id)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ userId: target.id, fromChannelId: from.id, toChannelId: to.id })
  })

  it('not on an equal rank, not without Move Members, not the owner', async () => {
    const { owner, mod, target, server, from, to } = await scene()
    const nobody = await register()
    await joinAsMember(server.id, nobody.id)
    await seat(target, from.id)
    expect((await moveTo(nobody, server.id, target.id, to.id)).status).toBe(403)
    await grant(server.id, target.id, PERMISSIONS.MoveMembers, 5)
    expect((await moveTo(mod, server.id, target.id, to.id)).status).toBe(403)

    const admin = await register()
    await joinAsMember(server.id, admin.id)
    await grant(server.id, admin.id, PERMISSIONS.Administrator, 9)
    await seat(owner, from.id)
    expect((await moveTo(admin, server.id, owner.id, to.id)).status).toBe(403)
  })

  it('not yourself, not a stranger, not somebody who is in no call', async () => {
    const { owner, mod, target, server, from, to } = await scene()
    const idle = await moveTo(mod, server.id, target.id, to.id)
    expect(idle.status).toBe(409)
    expect(idle.body.message).toBe('They are not in a voice channel')

    await seat(owner, from.id)
    const self = await moveTo(owner, server.id, owner.id, to.id)
    expect(self.status).toBe(400)
    expect(self.body.message).toBe('Click the channel to move yourself')

    const stranger = await register()
    expect((await moveTo(mod, server.id, stranger.id, to.id)).status).toBe(404)
  })

  it('not out of a channel the mover cannot see', async () => {
    const { owner, mod, target, server, from, to } = await scene()
    const staff = await grant(server.id, target.id, 0n, 1)
    const roles = (await app().get(`/servers/${server.id}/roles`).set(auth(owner))).body.roles
    const everyone = roles.find((r: any) => r.isEveryone)
    await Channel.updateOne({ _id: from.id }, { $set: { overwrites: [
      { id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) },
      { id: staff._id, type: 'role', allow: serializeBits(PERMISSIONS.ViewChannels), deny: '0' },
    ] } })
    await seat(target, from.id)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(409)
    expect(res.body.message).toBe('They are not in a voice channel')
  })

  it('only into another voice channel of this server', async () => {
    const { owner, mod, target, server, from, text } = await scene()
    const other = await mkServer(await register())
    const foreign = other.channels.find((c: any) => c.type === 'voice')
    await seat(target, from.id)
    expect((await moveTo(mod, server.id, target.id, text.id)).status).toBe(404)
    expect((await moveTo(mod, server.id, target.id, foreign.id)).status).toBe(404)
    expect((await moveTo(mod, server.id, target.id, 'nope')).status).toBe(404)
    expect((await moveTo(owner, server.id, target.id, undefined)).status).toBe(400)
    const same = await moveTo(mod, server.id, target.id, from.id)
    expect(same.status).toBe(400)
    expect(same.body.message).toBe('They are already in that channel')
  })

  it('the person moved must see the destination; Connect is not asked of them', async () => {
    const { owner, target, server, from, to } = await scene()
    await seat(target, from.id)
    await deny(owner, server.id, to.id, PERMISSIONS.ViewChannels)
    const hidden = await moveTo(owner, server.id, target.id, to.id)
    expect(hidden.status).toBe(403)
    expect(hidden.body.message).toBe("They can't see that channel")

    await deny(owner, server.id, to.id, PERMISSIONS.Connect)
    expect((await moveTo(owner, server.id, target.id, to.id)).status).toBe(200)
  })

  it('the mover must be able to connect there', async () => {
    const { owner, mod, target, server, from, to } = await scene()
    await seat(target, from.id)
    await deny(owner, server.id, to.id, PERMISSIONS.Connect)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(403)
    expect(res.body.message).toBe("You can't join that channel")
  })
})

describe('a channel’s own rules count too', () => {
  /** Deny `bits` on a channel to one role, written straight to it. */
  const denyRole = (channelId: string, roleId: unknown, bits: bigint) =>
    Channel.updateOne({ _id: channelId }, { $set: { overwrites: [
      { id: roleId, type: 'role', allow: '0', deny: serializeBits(bits) },
    ] } })
  const roleOf = async (name: string, sid: string) => (await Role.findOne({ server: sid, name }))!._id

  it('nobody is moved out of a channel that denies the mover Move Members', async () => {
    const { mod, target, server, from, to } = await scene()
    await denyRole(from.id, await roleOf('granted', server.id), PERMISSIONS.MoveMembers)
    await seat(target, from.id)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(403)
    expect(res.body.message).toBe('You cannot move that member')
  })

  it('nor into one', async () => {
    const { mod, target, server, from, to } = await scene()
    await denyRole(to.id, await roleOf('granted', server.id), PERMISSIONS.MoveMembers)
    await seat(target, from.id)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(403)
    expect(res.body.message).toBe('You cannot move that member')
  })

  it('a destination hidden from the mover answers like one that does not exist', async () => {
    const { mod, target, server, from, to } = await scene()
    await denyRole(to.id, await roleOf('granted', server.id), PERMISSIONS.ViewChannels)
    await seat(target, from.id)
    const res = await moveTo(mod, server.id, target.id, to.id)
    expect(res.status).toBe(404)
    expect(res.body.message).toBe('That is not a voice channel of this server')
  })

  it('somebody who hangs up while the move is being checked is not moved', async () => {
    const { mod, target, server, from, to } = await scene()
    await seat(target, from.id)
    // The destination is the last thing read before the move is sent.
    const find = Channel.findById.bind(Channel)
    const spy = vi.spyOn(Channel, 'findById').mockImplementation(((id: unknown, ...rest: any[]) => {
      if (String(id) === to.id) dropFromCall(`voice:${from.id}`, target.id)
      return (find as any)(id, ...rest)
    }) as never)
    const res = await moveTo(mod, server.id, target.id, to.id)
    spy.mockRestore()
    expect(res.status).toBe(409)
    expect(wasMovedInto(target.id, to.id)).toBe(false)
  })
})

describe('somebody moved into a channel they cannot connect to', () => {
  const moved = async () => {
    const s = await scene()
    await deny(s.owner, s.server.id, s.to.id, PERMISSIONS.Connect)
    const c = await seat(s.target, s.from.id)
    expect((await moveTo(s.owner, s.server.id, s.target.id, s.to.id)).status).toBe(200)
    return { ...s, c, room: `voice:${s.to.id}` }
  }

  it('is told where to go, and only they are', async () => {
    const s = await scene()
    const bystander = await connect(s.mod)
    const c = await seat(s.target, s.from.id)
    await moveTo(s.owner, s.server.id, s.target.id, s.to.id)
    await eventually(() => expect(c.moved).toEqual([
      { serverId: s.server.id, userId: s.target.id, fromChannelId: s.from.id, toChannelId: s.to.id },
    ]))
    expect(bystander.moved).toEqual([])
  })

  it('gets a token and a seat, and keeps it through checks and sweeps', async () => {
    const s = await moved()
    expect((await token(s.target, s.to.id)).status).toBe(200)
    await follow(s.target, s.c, s.from.id, s.to.id)

    await deny(s.owner, s.server.id, s.to.id, PERMISSIONS.Connect)
    roster.set(s.room, [s.target.id])
    await sweepCallRosters()
    await settle()
    expect(voiceRoomOfUser(s.target.id)).toBe(s.room)
    expect(lk.remove).not.toHaveBeenCalledWith(s.room, s.target.id)
  })

  it('gets no token without having been moved', async () => {
    const s = await scene()
    await deny(s.owner, s.server.id, s.to.id, PERMISSIONS.Connect)
    expect((await token(s.target, s.to.id)).status).toBe(403)
  })

  it('is still removed when the channel is hidden from them', async () => {
    const s = await moved()
    await follow(s.target, s.c, s.from.id, s.to.id)
    await deny(s.owner, s.server.id, s.to.id, PERMISSIONS.ViewChannels)
    await eventually(() => expect(voiceRoomOfUser(s.target.id)).toBeNull())
    expect(lk.remove).toHaveBeenCalledWith(s.room, s.target.id)
  })

  it('loses the pass when a check removes somebody listed but not seated', async () => {
    const { owner, server, target, to } = await scene()
    recordMove(target.id, to.id)
    await deny(owner, server.id, to.id, PERMISSIONS.ViewChannels)
    await checkVoiceRoom(`voice:${to.id}`, new Set([target.id]))
    expect(wasMovedInto(target.id, to.id)).toBe(false)
  })

  it('loses the pass when disconnected before they get there', async () => {
    const { mod, server, target, from, to } = await scene()
    await seat(target, from.id)
    expect((await moveTo(mod, server.id, target.id, to.id)).status).toBe(200)
    const res = await app().post(`/servers/${server.id}/members/${target.id}/voice/disconnect`).set(auth(mod))
    expect(res.status).toBe(200)
    expect(wasMovedInto(target.id, to.id)).toBe(false)
  })

  it('cannot come back once they have left', async () => {
    const s = await moved()
    await follow(s.target, s.c, s.from.id, s.to.id)
    call(s.c.sock, 'call:leave', s.to.id)
    await eventually(() => expect(voiceRoomOfUser(s.target.id)).toBeNull())
    expect((await token(s.target, s.to.id)).status).toBe(403)
  })

  it('can come back after their connection drops', async () => {
    const s = await moved()
    await follow(s.target, s.c, s.from.id, s.to.id)
    s.c.sock.disconnect()
    await eventually(() => expect(voiceRoomOfUser(s.target.id)).toBeNull())
    expect((await token(s.target, s.to.id)).status).toBe(200)
    const again = await connect(s.target)
    await eventually(() => {
      call(again.sock, 'call:rejoin', s.to.id)
      expect(voiceRoomOfUser(s.target.id)).toBe(s.room)
    })
  })

  it('cannot come back after a moderator disconnects them', async () => {
    const s = await moved()
    await follow(s.target, s.c, s.from.id, s.to.id)
    const res = await app().post(`/servers/${s.server.id}/members/${s.target.id}/voice/disconnect`)
      .set(auth(s.owner)).send({})
    expect(res.status).toBe(200)
    expect((await token(s.target, s.to.id)).status).toBe(403)
  })
})

describe('a full channel', () => {
  const full = async () => {
    const s = await scene()
    await Channel.updateOne({ _id: s.to.id }, { $set: { userLimit: 1 } })
    await seat(s.owner, s.to.id)
    await seat(s.target, s.from.id)
    return s
  }

  it('still takes somebody who is moved into it', async () => {
    const s = await full()
    expect((await token(s.target, s.to.id)).status).toBe(403)
    expect((await moveTo(s.mod, s.server.id, s.target.id, s.to.id)).status).toBe(200)
    expect((await token(s.target, s.to.id)).status).toBe(200)
  })

  it('takes anybody holding Move Members', async () => {
    const s = await full()
    expect((await token(s.mod, s.to.id)).status).toBe(200)
  })
})

describe('somebody who does not switch', () => {
  it('is taken out of the old channel after eight seconds', async () => {
    const s = await scene()
    const c = await seat(s.target, s.from.id)
    await moveTo(s.owner, s.server.id, s.target.id, s.to.id)
    await settle(7000)
    expect(voiceRoomOfUser(s.target.id)).toBe(`voice:${s.from.id}`)
    await eventually(() => expect(voiceRoomOfUser(s.target.id)).toBeNull())
    expect(lk.remove).toHaveBeenCalledWith(`voice:${s.from.id}`, s.target.id)
    // Sent before the seat clears, but still on its way to the client.
    await eventually(() =>
      expect(c.told).toContainEqual({ serverId: s.server.id, userId: s.target.id, channelId: s.from.id }))
  }, 30_000)
})
