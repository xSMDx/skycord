import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { Server, MAX_SERVER_MEMBERS } from '../models/Server'
import { Role } from '../models/Role'
import { Message } from '../models/Message'
import { Attachment } from '../models/Attachment'
import { ServerBan } from '../models/ServerBan'
import { ServerInvite } from '../models/ServerInvite'
import { Types } from 'mongoose'
import * as bansUtil from '../utils/bans'
import { undoJoinIfBanned } from '../controllers/serversController'
import { PERMISSIONS, serializeBits } from '../permissions'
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

/** Give `uid` a role carrying exactly `bits`, at `position`. */
const grant = async (sid: string, uid: string, bits: bigint, position = 5) => {
  const role = await Role.create({
    server: sid, name: 'granted', position, permissions: serializeBits(bits),
  })
  await Server.updateOne(
    { _id: sid },
    { $push: { memberRoles: { user: uid, roles: [role._id] } } },
  )
  return role
}

const ban = (u: TestUser, sid: string, uid: string, body: Record<string, unknown> = {}) =>
  app().put(`/servers/${sid}/bans/${uid}`).set(auth(u)).send(body)
const unban = (u: TestUser, sid: string, uid: string) =>
  app().delete(`/servers/${sid}/bans/${uid}`).set(auth(u))
const listBans = (u: TestUser, sid: string) =>
  app().get(`/servers/${sid}/bans`).set(auth(u))

const banRow = (sid: string, uid: string) => ServerBan.findOne({ server: sid, user: uid }).lean()

describe('PUT /servers/:sid/bans/:uid', () => {
  it('owner bans a member: membership and side-cars gone, ban stored', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    // A role and a voice restriction, to prove the shared removal clears both.
    await grant(server.id, victim.id, PERMISSIONS.SendMessages, 1)
    await Server.updateOne({ _id: server.id }, { $push: { memberVoice: { user: victim.id, mute: true, deafen: false } } })

    const res = await ban(owner, server.id, victim.id, { reason: 'spam' })
    expect(res.status).toBe(200)
    expect(res.body.ban).toMatchObject({
      user: { id: victim.id, username: victim.username },
      reason: 'spam',
    })
    expect(typeof res.body.ban.createdAt).toBe('string')

    const s = await Server.findById(server.id).lean()
    expect(s!.members.map(m => m.toString())).not.toContain(victim.id)
    expect((s!.memberRoles ?? []).some(r => r.user.toString() === victim.id)).toBe(false)
    expect((s!.memberVoice ?? []).some(v => v.user.toString() === victim.id)).toBe(false)
    expect(await banRow(server.id, victim.id)).toMatchObject({ reason: 'spam' })
    expect((await banRow(server.id, victim.id))!.bannedBy!.toString()).toBe(owner.id)
  })

  it('moderator with BanMembers above the target can ban', async () => {
    const owner = await register(), mod = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await joinAsMember(server.id, victim.id)
    await grant(server.id, mod.id, PERMISSIONS.BanMembers, 5)

    expect((await ban(mod, server.id, victim.id)).status).toBe(200)
    expect(await banRow(server.id, victim.id)).not.toBeNull()
  })

  it('equal rank is refused 403', async () => {
    const owner = await register(), mod = await register(), peer = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await joinAsMember(server.id, peer.id)
    await grant(server.id, mod.id, PERMISSIONS.BanMembers, 5)
    await grant(server.id, peer.id, PERMISSIONS.SendMessages, 5)

    expect((await ban(mod, server.id, peer.id)).status).toBe(403)
    expect(await banRow(server.id, peer.id)).toBeNull()
  })

  it('nobody can ban the owner, administrator included 403', async () => {
    const owner = await register(), admin = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, admin.id)
    await grant(server.id, admin.id, PERMISSIONS.Administrator, 9)

    expect((await ban(admin, server.id, owner.id)).status).toBe(403)
    expect(await banRow(server.id, owner.id)).toBeNull()
  })

  it('banning yourself is 400', async () => {
    const owner = await register()
    const { server } = await mkServer(owner)
    expect((await ban(owner, server.id, owner.id)).status).toBe(400)
  })

  it('without BanMembers is 403', async () => {
    const owner = await register(), plain = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, plain.id)
    await joinAsMember(server.id, victim.id)

    expect((await ban(plain, server.id, victim.id)).status).toBe(403)
    expect(await banRow(server.id, victim.id)).toBeNull()
  })

  it('banning a non-member records the ban', async () => {
    const owner = await register(), gone = await register()
    const { server } = await mkServer(owner)

    const res = await ban(owner, server.id, gone.id)
    expect(res.status).toBe(200)
    expect(await banRow(server.id, gone.id)).not.toBeNull()
  })

  it('second ban keeps the first record', async () => {
    const owner = await register(), mod = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.BanMembers, 5)

    expect((await ban(owner, server.id, victim.id, { reason: 'first' })).status).toBe(200)
    const first = await banRow(server.id, victim.id)
    expect((await ban(mod, server.id, victim.id, { reason: 'second' })).status).toBe(200)

    expect(await ServerBan.countDocuments({ server: server.id, user: victim.id })).toBe(1)
    const after = await banRow(server.id, victim.id)
    expect(after!.reason).toBe('first')
    expect(after!.bannedBy!.toString()).toBe(owner.id)
    expect(after!.createdAt.getTime()).toBe(first!.createdAt.getTime())
  })

  it('reason is trimmed, empty becomes null, 513 chars is 400', async () => {
    const owner = await register(), a = await register(), b = await register(), c = await register()
    const { server } = await mkServer(owner)

    expect((await ban(owner, server.id, a.id, { reason: '  rude  ' })).body.ban.reason).toBe('rude')
    expect((await ban(owner, server.id, b.id, { reason: '    ' })).body.ban.reason).toBeNull()
    expect((await banRow(server.id, b.id))!.reason).toBeNull()
    // A lone surrogate half is made storable like every other text field
    // (wellFormed), so what is answered is what a reload would show.
    const lone = await ban(owner, server.id, c.id, { reason: 'bad\uD83D' })
    expect(lone.status).toBe(200)
    expect(lone.body.ban.reason).toBe('bad�')

    const d = await register()
    expect((await ban(owner, server.id, d.id, { reason: 'x'.repeat(512) })).status).toBe(200)
    const e = await register()
    expect((await ban(owner, server.id, e.id, { reason: 'x'.repeat(513) })).status).toBe(400)
    expect(await banRow(server.id, e.id)).toBeNull()
    expect((await ban(owner, server.id, e.id, { reason: 42 })).status).toBe(400)
  })

  it('deleteMessageSeconds 5 is 400', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    expect((await ban(owner, server.id, victim.id, { deleteMessageSeconds: 5 })).status).toBe(400)
    expect(await banRow(server.id, victim.id)).toBeNull()
    for (const ok of [0, 3600, 21600, 43200, 86400, 259200, 604800]) {
      const u = await register()
      expect((await ban(owner, server.id, u.id, { deleteMessageSeconds: ok })).status).toBe(200)
    }
  })

  it('a banned member in a live voice call is taken out of it', async () => {
    const owner = await register(), victim = await register()
    const { server, channels } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    const voice = channels.find((c: any) => c.type === 'voice')
    const vSock = track(await connectSocket(sockets.url, victim.token))
    const state = nextEvent(vSock, 'call:state')
    vSock.emit('call:join', { conversationId: voice.id, kind: 'channel' })
    await state

    expect((await ban(owner, server.id, victim.id)).status).toBe(200)
    expect(voiceRoomOfUser(victim.id)).toBeNull()
  })
})

describe('GET and DELETE /servers/:sid/bans', () => {
  it('GET bans needs BanMembers and lists newest first with user fields', async () => {
    const owner = await register(), plain = await register(), a = await register(), b = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, plain.id)
    await ban(owner, server.id, a.id, { reason: 'older' })
    await new Promise(r => setTimeout(r, 15))
    await ban(owner, server.id, b.id)

    expect((await listBans(plain, server.id)).status).toBe(403)

    const res = await listBans(owner, server.id)
    expect(res.status).toBe(200)
    expect(res.body.bans.map((x: any) => x.user.id)).toEqual([b.id, a.id])
    expect(res.body.bans[0]).toMatchObject({
      user: { id: b.id, username: b.username, displayName: b.username, avatar: null, avatarCrop: null },
      reason: null,
    })
    expect(res.body.bans[1].reason).toBe('older')
    expect(typeof res.body.bans[0].createdAt).toBe('string')
  })

  it('DELETE unbans and is idempotent', async () => {
    const owner = await register(), plain = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, plain.id)
    await ban(owner, server.id, victim.id)

    expect((await unban(plain, server.id, victim.id)).status).toBe(403)
    expect(await banRow(server.id, victim.id)).not.toBeNull()

    const first = await unban(owner, server.id, victim.id)
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ ok: true })
    expect(await banRow(server.id, victim.id)).toBeNull()
    expect((await unban(owner, server.id, victim.id)).status).toBe(200)
  })
})

describe('banned accounts cannot join', () => {
  const mkInvite = async (u: TestUser, sid: string) =>
    (await app().post(`/servers/${sid}/invites`).set(auth(u)).send({ expiry: 'never' })).body.invite
  const joinInvite = (u: TestUser, code: string) =>
    app().post(`/invites/${code}`).set(auth(u))
  const joinPublic = (u: TestUser, sid: string) =>
    app().post(`/servers/${sid}/join`).set(auth(u))
  const makePublic = (sid: string) => Server.updateOne({ _id: sid }, { isPublic: true })
  const memberIds = async (sid: string) =>
    (await Server.findById(sid).lean())!.members.map(m => m.toString())
  /** Fill a server to the member cap with ids that belong to nobody. */
  const fillToCap = async (sid: string) => {
    const filler = Array.from({ length: MAX_SERVER_MEMBERS - 1 }, () => new Types.ObjectId())
    await Server.updateOne({ _id: sid }, { $push: { members: { $each: filler } } })
  }

  it('banned user joining by invite gets 403 "You are banned from this server" and is not added', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    const invite = await mkInvite(owner, server.id)
    await joinAsMember(server.id, victim.id)
    await ban(owner, server.id, victim.id)

    const res = await joinInvite(victim, invite.code)
    expect(res.status).toBe(403)
    expect(res.body.message).toBe('You are banned from this server')
    expect(await memberIds(server.id)).not.toContain(victim.id)
  })

  it('banned user joining a public server gets 403', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    await makePublic(server.id)
    await ban(owner, server.id, victim.id)

    const res = await joinPublic(victim, server.id)
    expect(res.status).toBe(403)
    expect(res.body.message).toBe('You are banned from this server')
    expect(await memberIds(server.id)).not.toContain(victim.id)
  })

  it('a full server still answers 409 full for a non-banned user', async () => {
    const owner = await register(), fine = await register(), banned = await register()
    const { server } = await mkServer(owner)
    await makePublic(server.id)
    const invite = await mkInvite(owner, server.id)
    await ban(owner, server.id, banned.id)
    await fillToCap(server.id)

    expect((await joinInvite(fine, invite.code)).status).toBe(409)
    expect((await joinPublic(fine, server.id)).status).toBe(409)
    // The ban is answered first, so a banned person is never told "full".
    expect((await joinInvite(banned, invite.code)).status).toBe(403)
    expect((await joinPublic(banned, server.id)).status).toBe(403)
  })

  it('unbanned user can join again by invite', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    const invite = await mkInvite(owner, server.id)
    await ban(owner, server.id, victim.id)
    expect((await joinInvite(victim, invite.code)).status).toBe(403)

    await unban(owner, server.id, victim.id)
    const res = await joinInvite(victim, invite.code)
    expect(res.status).toBe(200)
    expect(res.body.joined).toBe(true)
    expect(await memberIds(server.id)).toContain(victim.id)
  })

  it('a kicked user is not banned and can rejoin', async () => {
    const owner = await register(), victim = await register()
    const { server } = await mkServer(owner)
    const invite = await mkInvite(owner, server.id)
    await joinAsMember(server.id, victim.id)
    expect((await kick(owner, server.id, victim.id)).status).toBe(200)

    expect((await joinInvite(victim, invite.code)).status).toBe(200)
  })

  it('invite preview says banned: true for a banned viewer and false otherwise', async () => {
    const owner = await register(), victim = await register(), other = await register()
    const { server } = await mkServer(owner)
    const invite = await mkInvite(owner, server.id)
    await ban(owner, server.id, victim.id)

    const asVictim = await app().get(`/invites/${invite.code}`).set(auth(victim))
    expect(asVictim.status).toBe(200)
    expect(asVictim.body.banned).toBe(true)
    const asOther = await app().get(`/invites/${invite.code}`).set(auth(other))
    expect(asOther.body.banned).toBe(false)
  })

  it('a ban created right after the pre-check undoes the join (invite and public)', async () => {
    const owner = await register(), viaInvite = await register(), viaPublic = await register()
    const { server } = await mkServer(owner)
    await makePublic(server.id)
    const invite = await mkInvite(owner, server.id)

    // The pre-check answers "not banned"; the ban lands before the write
    // returns. Deterministic: the ban is created INSIDE the stubbed first
    // read, so it exists by the time the post-write re-check (which reads
    // for real) runs.
    const spy = vi.spyOn(bansUtil, 'isBanned')
    for (const [who, join] of [
      [viaInvite, () => joinInvite(viaInvite, invite.code)],
      [viaPublic, () => joinPublic(viaPublic, server.id)],
    ] as const) {
      spy.mockImplementationOnce(async () => {
        await ServerBan.create({ server: server.id, user: who.id, bannedBy: owner.id })
        return false
      })
      const res = await join()
      expect(res.status).toBe(403)
      expect(res.body.message).toBe('You are banned from this server')
      expect(await memberIds(server.id)).not.toContain(who.id)
    }
    spy.mockRestore()
    // An undone join must not count as an invite use.
    expect((await ServerInvite.findOne({ code: invite.code }).lean())!.uses).toBe(0)
  })

  it('undoJoinIfBanned removes a banned joiner and leaves anyone else alone', async () => {
    const owner = await register(), victim = await register(), fine = await register()
    const { server } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    await joinAsMember(server.id, fine.id)
    await ServerBan.create({ server: server.id, user: victim.id, bannedBy: owner.id })
    const doc = await Server.findById(server.id)

    expect(await undoJoinIfBanned(doc, fine.id)).toBe(false)
    expect(await undoJoinIfBanned(doc, victim.id)).toBe(true)
    const ids = await memberIds(server.id)
    expect(ids).toContain(fine.id)
    expect(ids).not.toContain(victim.id)
  })
})

describe('delete message history on ban', () => {
  const textOf = (channels: any[]) => channels.find((c: any) => c.type === 'text')
  const MIN = 60_000

  /** A message by `author` in `conversationId`, backdated by `agoMs`. */
  const seedMessage = async (
    author: TestUser, conversationId: string, kind: 'channel' | 'dm', agoMs: number, content = 'hi',
  ) => {
    const m = await Message.create({
      conversationId, kind, authorId: author.id, authorName: author.username, content,
    })
    // Backdated after the create, through the raw collection: createdAt is
    // immutable to Mongoose updates, which would silently ignore it.
    await Message.collection.updateOne({ _id: m._id }, { $set: { createdAt: new Date(Date.now() - agoMs) } })
    return m._id.toString()
  }
  const exists = async (id: string) => !!(await Message.exists({ _id: id }))

  it('ban with 3600 deletes the target\'s channel messages from the last hour in this server only', async () => {
    const owner = await register(), ownerB = await register(), victim = await register()
    const a = await mkServer(owner)
    const b = await mkServer(ownerB)
    await joinAsMember(a.server.id, victim.id)
    await joinAsMember(b.server.id, victim.id)
    const chA = textOf(a.channels).id, chB = textOf(b.channels).id

    const recent   = await seedMessage(victim, chA, 'channel', 30 * MIN)
    const old      = await seedMessage(victim, chA, 'channel', 120 * MIN)
    const elsewhere = await seedMessage(victim, chB, 'channel', 30 * MIN)
    const dm       = await seedMessage(victim, `${owner.id}_${victim.id}`, 'dm', 30 * MIN)
    const others   = await seedMessage(owner, chA, 'channel', 30 * MIN)

    const res = await ban(owner, a.server.id, victim.id, { deleteMessageSeconds: 3600 })
    expect(res.status).toBe(200)

    expect(await exists(recent)).toBe(false)
    expect(await exists(old)).toBe(true)
    expect(await exists(elsewhere)).toBe(true)
    expect(await exists(dm)).toBe(true)
    // Somebody else's message in the same window is not the target's.
    expect(await exists(others)).toBe(true)
  })

  it('each deleted message is announced as message:deleted to its chan: room', async () => {
    const owner = await register(), victim = await register()
    const { server, channels } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    const ch = textOf(channels).id
    const one = await seedMessage(victim, ch, 'channel', 10 * MIN)
    const two = await seedMessage(victim, ch, 'channel', 20 * MIN)

    const oSock = track(await connectSocket(sockets.url, owner.token))
    const seen: string[] = []
    oSock.on('message:deleted', (p: { messageId: string }) => seen.push(p.messageId))

    expect((await ban(owner, server.id, victim.id, { deleteMessageSeconds: 3600 })).status).toBe(200)
    await new Promise(r => setTimeout(r, 300))
    expect(seen.sort()).toEqual([one, two].sort())
  })

  it('0 deletes nothing', async () => {
    const owner = await register(), victim = await register()
    const { server, channels } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    const ch = textOf(channels).id
    const msg = await seedMessage(victim, ch, 'channel', 1 * MIN)

    const oSock = track(await connectSocket(sockets.url, owner.token))
    let announced = 0
    oSock.on('message:deleted', () => { announced++ })

    expect((await ban(owner, server.id, victim.id, { deleteMessageSeconds: 0 })).status).toBe(200)
    expect((await ban(owner, server.id, victim.id)).status).toBe(200)
    await new Promise(r => setTimeout(r, 200))
    expect(await exists(msg)).toBe(true)
    expect(announced).toBe(0)
  })

  it('deleted messages release their attachments, as the socket delete does', async () => {
    const owner = await register(), victim = await register()
    const { server, channels } = await mkServer(owner)
    await joinAsMember(server.id, victim.id)
    const ch = textOf(channels).id

    const up = await app().post('/messages/attachments').set(auth(victim))
      .set('X-Filename', 'a.txt').send(Buffer.from('bytes'))
    const sent = await app().post(`/servers/${server.id}/channels/${ch}/messages`).set(auth(victim))
      .send({ content: '', attachments: [up.body.attachment.key] })
    expect(sent.status).toBe(201)
    expect(await Attachment.countDocuments()).toBe(1)

    expect((await ban(owner, server.id, victim.id, { deleteMessageSeconds: 3600 })).status).toBe(200)
    expect(await Message.countDocuments({ conversationId: ch })).toBe(0)
    expect(await Attachment.countDocuments()).toBe(0)
  })
})
