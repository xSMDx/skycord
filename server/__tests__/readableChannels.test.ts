/**
 * The one rule for "text channels this person may read" (utils/readableChannels),
 * shared by the catch-up and the chat list so the two cannot disagree.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app, connectDb, disconnectDb, resetDb, register, auth, type TestUser } from './helpers'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { PERMISSIONS } from '../permissions'
import { readableTextChannels } from '../utils/readableChannels'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)

const textOf = (channels: any[]) => channels.find((c: any) => c.type === 'text')

/** B owns server S and A is a plain member, so S's overwrites bind A and not B. */
const world = async (name = 'S') => {
  const a = await register(), b = await register()
  const { server, channels } = (await app().post('/servers').set(auth(b)).send({ name })).body
  await Server.updateOne({ _id: server.id }, { $push: { members: a.id } })
  return { a, b, sid: server.id as string, cid: textOf(channels).id as string }
}

const everyoneId = async (owner: TestUser, sid: string) => {
  await app().get(`/servers/${sid}/roles`).set(auth(owner))
  return (await Role.findOne({ server: sid, isEveryone: true }))!._id
}

const mkText = async (owner: TestUser, sid: string, name: string) =>
  (await app().post(`/servers/${sid}/channels`).set(auth(owner)).send({ name, type: 'text' })).body.channel.id as string

const idsFor = async (u: TestUser) => (await readableTextChannels(u.id)).map(c => c.id).sort()

describe('readableTextChannels', () => {
  it('lists the text channels of every server the person is in, and no voice channel', async () => {
    const one = await world('one')
    const two = (await app().post('/servers').set(auth(one.b)).send({ name: 'two' })).body
    await Server.updateOne({ _id: two.server.id }, { $push: { members: one.a.id } })
    const cat = await Category.create({ server: one.sid, name: 'Talk' })
    await Channel.updateOne({ _id: one.cid }, { $set: { category: cat._id } })

    const got = await readableTextChannels(one.a.id)
    expect([...got].sort((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: one.cid, serverId: one.sid, categoryId: cat._id.toString() },
      { id: textOf(two.channels).id, serverId: two.server.id, categoryId: null },
    ].sort((x, y) => x.id.localeCompare(y.id)))
    expect(await Channel.countDocuments({ type: 'voice' })).toBeGreaterThan(0)
  })

  it('leaves out a channel hidden from them, one hidden by its category, a locked one (hideWhenDenied: false), and one whose history they may not read', async () => {
    const { a, b, sid, cid } = await world()
    const everyone = await everyoneId(b, sid)
    const deny = (perm: bigint) => [{ id: everyone, type: 'role', allow: '0', deny: perm.toString() }]

    const hidden = await mkText(b, sid, 'hidden')
    await Channel.updateOne({ _id: hidden }, { $set: { overwrites: deny(PERMISSIONS.ViewChannels) } })
    const byCategory = await mkText(b, sid, 'by-category')
    const cat = await Category.create({ server: sid, name: 'Staff', overwrites: deny(PERMISSIONS.ViewChannels) })
    await Channel.updateOne({ _id: byCategory }, { $set: { category: cat._id } })
    const locked = await mkText(b, sid, 'locked')
    await Channel.updateOne({ _id: locked }, { $set: { overwrites: deny(PERMISSIONS.ViewChannels), hideWhenDenied: false } })
    const noHistory = await mkText(b, sid, 'no-history')
    await Channel.updateOne({ _id: noHistory }, { $set: { overwrites: deny(PERMISSIONS.ReadMessageHistory) } })

    expect(await idsFor(a)).toEqual([cid])
    expect(await idsFor(b)).toEqual([cid, hidden, byCategory, locked, noHistory].sort())
  })

  it('is empty for someone in no server', async () => {
    await world()
    const loner = await register()
    expect(await readableTextChannels(loner.id)).toEqual([])
  })
})
