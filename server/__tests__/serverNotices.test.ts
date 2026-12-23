import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import { Types } from 'mongoose'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { ServerBan } from '../models/ServerBan'
import { ServerNotice } from '../models/ServerNotice'
import { Channel } from '../models/Channel'
import * as bansUtil from '../utils/bans'
import { ServerInvite } from '../models/ServerInvite'
import { undoJoinIfBanned, removeFromServer } from '../controllers/serversController'
import { getIO } from '../sockets/chatSocket'

/** What a server tells one person itself: kicked, banned, a ban lifted. */
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<typeof import('livekit-server-sdk')>()),
  RoomServiceClient: class { removeParticipant = async () => undefined },
}))

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  vi.restoreAllMocks()
  await resetDb()
})

const join = (sid: string, uid: string) => Server.updateOne({ _id: sid }, { $push: { members: uid } })
const kick = (u: TestUser, sid: string, uid: string, body?: object) =>
  app().delete(`/servers/${sid}/members/${uid}`).set(auth(u)).send(body)
const ban = (u: TestUser, sid: string, uid: string, body: object = {}) =>
  app().put(`/servers/${sid}/bans/${uid}`).set(auth(u)).send(body)
const unban = (u: TestUser, sid: string, uid: string) =>
  app().delete(`/servers/${sid}/bans/${uid}`).set(auth(u))
const told = async (u: TestUser) =>
  (await app().get('/users/me/server-notices').set(auth(u))).body.notices as any[]

/** An owner with a server, and a member of it. */
const setup = async () => {
  const owner = await register(), member = await register()
  const { server } = (await app().post('/servers').set(auth(owner)).send({ name: 'Night Shift' })).body
  await join(server.id, member.id)
  return { owner, member, sid: server.id as string }
}

describe('what is written', () => {
  it('a kick: which server, who did it by name, and the reason', async () => {
    const { owner, member, sid } = await setup()
    expect((await kick(owner, sid, member.id, { reason: '  spam links ' })).status).toBe(200)
    const [n, ...rest] = await told(member)
    expect(rest).toEqual([])
    expect(n).toMatchObject({ serverId: sid, serverName: 'Night Shift', kind: 'kick', reason: 'spam links', read: false })
    expect(n.byName).toBeTruthy()
    expect(new Date(n.createdAt).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  it('never carries the admin\'s account id, only the name', async () => {
    const { owner, member, sid } = await setup()
    await kick(owner, sid, member.id)
    expect(JSON.stringify(await told(member))).not.toContain(owner.id)
    expect(JSON.stringify(await ServerNotice.findOne().lean())).not.toContain(owner.id)
  })

  it('a kick with no body at all still works, as every older app sends it', async () => {
    const { owner, member, sid } = await setup()
    expect((await app().delete(`/servers/${sid}/members/${member.id}`).set(auth(owner))).status).toBe(200)
    expect((await told(member))[0]).toMatchObject({ kind: 'kick', reason: null })
  })

  it('a reason that is too long, or is not text, is 400 and kicks nobody', async () => {
    const { owner, member, sid } = await setup()
    expect((await kick(owner, sid, member.id, { reason: 'x'.repeat(513) })).status).toBe(400)
    expect((await kick(owner, sid, member.id, { reason: { $gt: '' } })).status).toBe(400)
    expect((await Server.findById(sid))!.members.map(String)).toContain(member.id)
    expect(await told(member)).toEqual([])
  })

  it('a ban carries its reason, and lifting it is told after it', async () => {
    const { owner, member, sid } = await setup()
    await ban(owner, sid, member.id, { reason: 'raid' })
    await unban(owner, sid, member.id)
    expect((await told(member)).map(n => [n.kind, n.reason])).toEqual([['unban', null], ['ban', 'raid']])
  })

  it('still names the server once it is gone', async () => {
    const { owner, member, sid } = await setup()
    await kick(owner, sid, member.id)
    await Server.deleteOne({ _id: sid })
    expect((await told(member))[0]).toMatchObject({ serverName: 'Night Shift', serverIcon: null })
  })

  it('sends a server\'s icon once, however many messages it has sent', async () => {
    const { owner, member, sid } = await setup()
    await Server.updateOne({ _id: sid }, { $set: { icon: 'data:image/png;base64,AAAA' } })
    await ban(owner, sid, member.id)
    await unban(owner, sid, member.id)
    expect((await told(member)).map(n => n.serverIcon)).toEqual(['data:image/png;base64,AAAA', null])
  })
})

describe('when nothing is said', () => {
  it('leaving by yourself, reason or not', async () => {
    const { member, sid } = await setup()
    expect((await kick(member, sid, member.id, { reason: 'bye' })).status).toBe(200)
    expect(await told(member)).toEqual([])
  })

  it('kicking somebody who is not a member', async () => {
    const { owner, sid } = await setup()
    const stranger = await register()
    await kick(owner, sid, stranger.id, { reason: 'hello there' })
    expect(await told(stranger)).toEqual([])
  })

  it('banning a stranger and lifting it: a server is no way to message people', async () => {
    const { owner, sid } = await setup()
    const stranger = await register()
    await ban(owner, sid, stranger.id, { reason: 'read this' })
    await unban(owner, sid, stranger.id)
    expect(await told(stranger)).toEqual([])
  })

  it('a refused kick', async () => {
    const { owner, member, sid } = await setup()
    const other = await register()
    await join(sid, other.id)
    expect((await kick(member, sid, other.id)).status).toBe(403)
    expect((await kick(member, sid, owner.id)).status).toBe(400)
    expect(await ServerNotice.countDocuments()).toBe(0)
  })

  it('a join undone because of a ban', async () => {
    const { member, sid } = await setup()
    await ServerBan.create({ server: sid, user: member.id, bannedBy: member.id })
    await undoJoinIfBanned(await Server.findById(sid), member.id)
    expect(await told(member)).toEqual([])
  })

  it('lifting the same ban twice at once says it once', async () => {
    const { owner, member, sid } = await setup()
    await ban(owner, sid, member.id)
    const both = await Promise.all([unban(owner, sid, member.id), unban(owner, sid, member.id)])
    expect(both.map(r => r.status)).toEqual([200, 200])
    expect((await told(member)).filter(n => n.kind === 'unban')).toHaveLength(1)
  })

  it('two kicks at once say it once', async () => {
    const { owner, member, sid } = await setup()
    await Promise.all([kick(owner, sid, member.id), kick(owner, sid, member.id)])
    expect(await told(member)).toHaveLength(1)
  })
})

describe('how it arrives', () => {
  it('reaches the person before the server leaves their list, and nobody else', async () => {
    const { owner, member, sid } = await setup()
    const mine = await connectSocket(sockets.url, member.token), theirs = await connectSocket(sockets.url, owner.token)
    open.push(mine, theirs)
    const seen: string[] = [], leaked: any[] = []
    mine.on('server:notice', () => seen.push('notice'))
    mine.on('server:memberLeft', () => seen.push('left'))
    theirs.on('server:notice', p => leaked.push(p))
    const [notice, left, ownerLeft] = [nextEvent(mine, 'server:notice'), nextEvent(mine, 'server:memberLeft'), nextEvent(theirs, 'server:memberLeft')]
    await kick(owner, sid, member.id, { reason: 'spam' })
    expect(await notice).toMatchObject({ serverId: sid, kind: 'kick', reason: 'spam', read: false })
    await left
    expect(seen).toEqual(['notice', 'left'])
    // What everyone else is told is unchanged: no reason, no name of who did it.
    expect(Object.keys((await ownerLeft) as object).sort()).toEqual(['serverId', 'userId'])
    expect(leaked).toEqual([])
  })

  it('a lifted ban reaches someone who is not a member any more', async () => {
    const { owner, member, sid } = await setup()
    await ban(owner, sid, member.id)
    const mine = await connectSocket(sockets.url, member.token); open.push(mine)
    const notice = nextEvent(mine, 'server:notice')
    await unban(owner, sid, member.id)
    expect(await notice).toMatchObject({ serverId: sid, kind: 'unban' })
  })

  it('the kick stands when the message about it cannot be written', async () => {
    const { owner, member, sid } = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(ServerNotice, 'create').mockRejectedValueOnce(new Error('disk full') as never)
    expect((await kick(owner, sid, member.id)).status).toBe(200)
    expect((await Server.findById(sid))!.members.map(String)).not.toContain(member.id)
  })
})

describe('reading them', () => {
  it('needs you to be signed in, and shows you only your own', async () => {
    const { owner, member, sid } = await setup()
    await kick(owner, sid, member.id)
    expect((await app().get('/users/me/server-notices')).status).toBe(401)
    expect(await told(owner)).toEqual([])
  })

  it('marks one server\'s read, for you alone', async () => {
    const { owner, member, sid } = await setup()
    const other = (await app().post('/servers').set(auth(owner)).send({ name: 'Other' })).body.server.id
    await join(other, member.id)
    await kick(owner, sid, member.id); await kick(owner, other, member.id)
    const read = (u: TestUser, id: string) => app().put(`/users/me/server-notices/${id}/read`).set(auth(u))
    await read(owner, sid)
    expect((await told(member)).every(n => !n.read)).toBe(true)
    expect((await read(member, sid)).body).toEqual({ ok: true })
    expect((await told(member)).map(n => [n.serverName, n.read])).toEqual([['Other', false], ['Night Shift', true]])
    // Again, and with something that is not an id: nothing to do, not an error.
    expect((await read(member, sid)).status).toBe(200)
    expect((await read(member, 'nonsense')).status).toBe(200)
  })

  it('answers the newest hundred', async () => {
    const { member, sid } = await setup()
    await ServerNotice.insertMany(Array.from({ length: 103 }, (_, i) => ({
      user: member.id, server: new Types.ObjectId(sid), serverName: `n${i}`, kind: 'kick', byName: 'A', createdAt: new Date(1_700_000_000_000 + i * 1000),
    })))
    const list = await told(member)
    expect(list).toHaveLength(100)
    expect(list[0].serverName).toBe('n102')
  })
})

describe('two things at once', () => {
  it('a ban lifted while the message about it is being written is still told as lifted', async () => {
    const { owner, member, sid } = await setup()
    // The unban starts at the worst moment: the ban is recorded, its message is not.
    const write = ServerNotice.create.bind(ServerNotice)
    let lifting: Promise<unknown> | undefined
    vi.spyOn(ServerNotice, 'create').mockImplementationOnce((async (doc: any) => {
      lifting = unban(owner, sid, member.id).then(r => r)
      await new Promise(r => setTimeout(r, 200))
      return write(doc)
    }) as never)
    expect((await ban(owner, sid, member.id)).status).toBe(200)
    await lifting
    expect(await ServerBan.countDocuments()).toBe(0)
    expect((await told(member)).map(n => n.kind)).toEqual(['unban', 'ban'])
  })

  it('a join overtaken by a ban is refused, and their devices hear nothing more from the server', async () => {
    const { owner, sid } = await setup()
    const joiner = await register()
    const { code } = (await app().post(`/servers/${sid}/invites`).set(auth(owner)).send({})).body.invite
    const channel = await Channel.findOne({ server: sid, type: 'text' })
    const s = await connectSocket(sockets.url, joiner.token); open.push(s)
    const left = nextEvent(s, 'server:memberLeft')
    // Both checks of the join pass; the whole ban runs just after the second.
    vi.spyOn(bansUtil, 'isBanned')
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => { await ban(owner, sid, joiner.id); return false })
    const res = await app().post(`/invites/${code}`).set(auth(joiner))
    expect([res.status, res.body.message]).toEqual([403, 'You are banned from this server'])
    expect(await left).toEqual({ serverId: sid, userId: joiner.id })
    expect((await getIO()!.in(`chan:${channel!._id}`).fetchSockets()).map(x => x.id)).not.toContain(s.id)
    expect((await ServerInvite.findOne({ code }).lean())!.uses).toBe(0)
  })

  it('a refused join leaves nobody in the others\' member list', async () => {
    const { owner, sid } = await setup()
    const joiner = await register()
    const { code } = (await app().post(`/servers/${sid}/invites`).set(auth(owner)).send({})).body.invite
    const s = await connectSocket(sockets.url, owner.token); open.push(s)
    const heard: string[] = []
    s.on('server:memberJoined', () => heard.push('joined'))
    s.on('server:memberLeft', () => heard.push('left'))
    vi.spyOn(bansUtil, 'isBanned')
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => { await ban(owner, sid, joiner.id); return false })
    expect((await app().post(`/invites/${code}`).set(auth(joiner))).status).toBe(403)
    await new Promise(r => setTimeout(r, 200))
    expect(heard[heard.length - 1]).toBe('left')
  })

  it('a removal that started before the join still reaches the person removed', async () => {
    const { sid } = await setup()
    const joiner = await register()
    const before = await Server.findById(sid)
    await Server.updateOne({ _id: sid }, { $addToSet: { members: joiner.id } })
    const s = await connectSocket(sockets.url, joiner.token); open.push(s)
    const left = nextEvent(s, 'server:memberLeft')
    await removeFromServer(before, joiner.id)
    expect(await left).toEqual({ serverId: sid, userId: joiner.id })
  })
})

describe('a deleted server', () => {
  it('leaves no bans behind, but keeps what it told people', async () => {
    const { owner, member, sid } = await setup()
    await ban(owner, sid, member.id)
    expect((await app().delete(`/servers/${sid}`).set(auth(owner))).status).toBe(200)
    expect(await ServerBan.countDocuments()).toBe(0)
    expect(await told(member)).toHaveLength(1)
  })
})
