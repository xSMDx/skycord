/**
 * Creating a channel as private in one step.
 *
 * One request, not create-then-hide: the announcement of a new channel reaches
 * every member who may see it the moment it exists, so a channel hidden a
 * second later has already shown them its name.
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
import { PERMISSIONS, serializeBits } from '../permissions'

let sockets: Awaited<ReturnType<typeof withSocketServer>>
const open: ClientSocket[] = []
beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const connect = async (u: TestUser) => {
  const s = await connectSocket(sockets.url, u.token)
  open.push(s)
  return s
}
const arrives = (s: ClientSocket, name: string, ms = 500) =>
  new Promise<boolean>(resolve => {
    const on = () => { clearTimeout(t); s.off(name, on); resolve(true) }
    const t = setTimeout(() => { s.off(name, on); resolve(false) }, ms)
    s.on(name, on)
  })

const seed = async () => {
  const owner = await register(), member = await register()
  const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'PC' })).body.server.id
  await Server.updateOne({ _id: sid }, { $push: { members: member.id } })
  return { owner, member, sid }
}
const create = (u: TestUser, sid: string, body: object) =>
  app().post(`/servers/${sid}/channels`).set(auth(u)).send({ name: 'plans', type: 'text', ...body })
const detail = async (u: TestUser, sid: string) =>
  (await app().get(`/servers/${sid}`).set(auth(u))).body
const sees = async (u: TestUser, sid: string, cid: string) =>
  (await detail(u, sid)).channels.some((c: any) => c.id === cid)
const giveRole = async (owner: TestUser, sid: string, uid: string, name: string, bits: bigint) => {
  const role = (await app().post(`/servers/${sid}/roles`).set(auth(owner))
    .send({ name, permissions: serializeBits(bits) })).body.role
  await app().put(`/servers/${sid}/members/${uid}/roles`).set(auth(owner)).send({ roles: [role.id] })
  return role
}

describe('creating a private channel', () => {
  it('never announces it to somebody who cannot see it', async () => {
    const { owner, member, sid } = await seed()
    const theirs = await connect(member)
    const heard = arrives(theirs, 'channel:created')
    const res = await create(owner, sid, { private: true })
    expect(res.status).toBe(201)
    expect(await heard).toBe(false)
    expect(await sees(member, sid, res.body.channel.id)).toBe(false)
    expect((await detail(owner, sid)).privateChannels).toEqual([res.body.channel.id])
  })

  it('keeps it visible to a creator who is not the owner, and to them only', async () => {
    const { owner, member, sid } = await seed()
    const other = await register()
    await Server.updateOne({ _id: sid }, { $push: { members: other.id } })
    await giveRole(owner, sid, member.id, 'builders', PERMISSIONS.ManageChannels | PERMISSIONS.ManageRoles)
    const res = await create(member, sid, { private: true })
    expect(res.status).toBe(201)
    expect(await sees(member, sid, res.body.channel.id)).toBe(true)
    expect(await sees(other, sid, res.body.channel.id)).toBe(false)
  })

  it('needs Manage Roles, like any change to who may see a channel', async () => {
    const { owner, member, sid } = await seed()
    await giveRole(owner, sid, member.id, 'builders', PERMISSIONS.ManageChannels)
    const res = await create(member, sid, { private: true })
    expect(res.status).toBe(403)
    expect(await Channel.countDocuments({ server: sid, name: 'plans' })).toBe(0)
  })

  it('shuts the door of a voice channel too, which is what the Permissions tab calls private', async () => {
    const { owner, member, sid } = await seed()
    await giveRole(owner, sid, member.id, 'builders', PERMISSIONS.ManageChannels | PERMISSIONS.ManageRoles)
    const res = await create(member, sid, { private: true, type: 'voice', name: 'huddle' })
    expect(res.status).toBe(201)
    const locked = serializeBits(PERMISSIONS.ViewChannels | PERMISSIONS.Connect)
    const rows = (await Channel.findById(res.body.channel.id).lean())!.overwrites!
    expect(rows.map((o: any) => [o.type, o.allow, o.deny])).toEqual([
      ['role', '0', locked],
      ['member', locked, '0'],
    ])
  })

  it('adds nothing inside a category that is private already', async () => {
    const { owner, member, sid } = await seed()
    const role = await giveRole(owner, sid, member.id, 'staff', 0n)
    const everyone = (await app().get(`/servers/${sid}/roles`).set(auth(owner))).body.roles
      .find((r: any) => r.isEveryone)
    const cat = (await app().post(`/servers/${sid}/categories`).set(auth(owner)).send({ name: 'staff' })).body.category
    await app().patch(`/servers/${sid}/categories/${cat.id}`).set(auth(owner)).send({
      overwrites: [
        { id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) },
        { id: role.id, type: 'role', allow: serializeBits(PERMISSIONS.ViewChannels), deny: '0' },
      ],
    })
    const res = await create(owner, sid, { private: true, category: cat.id })
    expect(res.status).toBe(201)
    expect(await sees(member, sid, res.body.channel.id)).toBe(true)
    expect((await Channel.findById(res.body.channel.id).lean())!.overwrites ?? []).toHaveLength(0)
  })
})

describe('where @everyone sees nothing by default and a role lets people in', () => {
  const membersOnly = async () => {
    const world = await seed()
    await Role.updateOne({ server: world.sid, isEveryone: true }, { $set: { permissions: serializeBits(0n) } })
    await giveRole(world.owner, world.sid, world.member.id, 'member', PERMISSIONS.ViewChannels)
    return world
  }

  it('a private channel is still hidden from that role', async () => {
    const { owner, member, sid } = await membersOnly()
    const res = await create(owner, sid, { private: true })
    expect(res.status).toBe(201)
    expect(await sees(member, sid, res.body.channel.id)).toBe(false)
    expect((await detail(owner, sid)).privateChannels).toEqual([res.body.channel.id])
  })

  it('an ordinary channel is not called private', async () => {
    const { owner, member, sid } = await membersOnly()
    const res = await create(owner, sid, {})
    expect(await sees(member, sid, res.body.channel.id)).toBe(true)
    expect((await detail(owner, sid)).privateChannels).toEqual([])
  })
})

describe('a private channel inside a category with rules for a role', () => {
  it('gives its creator nothing the category refuses them', async () => {
    const { owner, member, sid } = await seed()
    const role = await giveRole(owner, sid, member.id, 'builders', PERMISSIONS.ManageChannels | PERMISSIONS.ManageRoles)
    const cat = (await app().post(`/servers/${sid}/categories`).set(auth(owner)).send({ name: 'quiet' })).body.category
    await app().patch(`/servers/${sid}/categories/${cat.id}`).set(auth(owner)).send({
      overwrites: [{ id: role.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.Connect) }],
    })
    const res = await create(member, sid, { private: true, type: 'voice', name: 'huddle', category: cat.id })
    expect(res.status).toBe(201)
    const rows = (await Channel.findById(res.body.channel.id).lean())!.overwrites!
    const mine = rows.find((o: any) => o.type === 'member')!
    expect(mine.allow).toBe(serializeBits(PERMISSIONS.ViewChannels))
  })
})

describe('what a new channel tells the app', () => {
  it('asks for a refetch when the channel starts with rules of its own or its category’s', async () => {
    const { owner, member, sid } = await seed()
    const theirs = await connect(member)
    const plain = arrives(theirs, 'server:accessChanged')
    await create(owner, sid, {})
    expect(await plain).toBe(false)

    const everyone = (await app().get(`/servers/${sid}/roles`).set(auth(owner))).body.roles
      .find((r: any) => r.isEveryone)
    const cat = (await app().post(`/servers/${sid}/categories`).set(auth(owner)).send({ name: 'quiet' })).body.category
    await app().patch(`/servers/${sid}/categories/${cat.id}`).set(auth(owner)).send({
      overwrites: [{ id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.SendMessages) }],
    })
    await new Promise(r => setTimeout(r, 300))
    const ruled = arrives(theirs, 'server:accessChanged')
    await create(owner, sid, { name: 'rules', category: cat.id })
    expect(await ruled).toBe(true)
  })
})
