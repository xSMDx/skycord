/**
 * What GET /servers/:sid says about each channel: what the caller may do in it,
 * and which channels are hidden from @everyone. The app draws from this; every
 * endpoint still checks for itself.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app, connectDb, disconnectDb, resetDb, register, auth, type TestUser } from './helpers'
import { Server } from '../models/Server'
import { PERMISSIONS, serializeBits, parseBits, has } from '../permissions'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)

const seed = async () => {
  const owner = await register(), member = await register()
  const srv = (await app().post('/servers').set(auth(owner)).send({ name: 'PW' })).body
  const sid = srv.server.id
  await Server.updateOne({ _id: sid }, { $push: { members: member.id } })
  const text = srv.channels.find((c: any) => c.type === 'text')
  const voice = srv.channels.find((c: any) => c.type === 'voice')
  const roles = (await app().get(`/servers/${sid}/roles`).set(auth(owner))).body.roles
  const everyone = roles.find((r: any) => r.isEveryone)
  return { owner, member, sid, text, voice, everyone }
}
const detail = async (u: TestUser, sid: string) =>
  (await app().get(`/servers/${sid}`).set(auth(u))).body
const overwrite = (owner: TestUser, sid: string, cid: string, rows: object[]) =>
  app().patch(`/servers/${sid}/channels/${cid}`).set(auth(owner)).send({ overwrites: rows })
const may = (body: any, cid: string, perm: keyof typeof PERMISSIONS) =>
  has(parseBits(body.me.channels[cid]), perm)

describe('my permissions in each channel', () => {
  it('follow the channel, not only the server', async () => {
    const { owner, member, sid, text, voice, everyone } = await seed()
    await overwrite(owner, sid, text.id, [
      { id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.SendMessages) },
    ])
    const body = await detail(member, sid)
    expect(may(body, text.id, 'SendMessages')).toBe(false)
    expect(may(body, text.id, 'ViewChannels')).toBe(true)
    expect(may(body, voice.id, 'Connect')).toBe(true)
    expect(may(await detail(owner, sid), text.id, 'SendMessages')).toBe(true)
  })

  it('say nothing about a channel the caller cannot see', async () => {
    const { owner, member, sid, text, everyone } = await seed()
    await overwrite(owner, sid, text.id, [
      { id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) },
    ])
    const body = await detail(member, sid)
    expect(body.me.channels[text.id]).toBeUndefined()
    expect(body.privateChannels).toEqual([])
    expect((await detail(owner, sid)).privateChannels).toEqual([text.id])
  })

  it('count a channel as private through its category', async () => {
    const { owner, sid, text, everyone } = await seed()
    const cat = (await app().post(`/servers/${sid}/categories`).set(auth(owner)).send({ name: 'staff' })).body.category
    await app().patch(`/servers/${sid}/categories/${cat.id}`).set(auth(owner)).send({
      overwrites: [{ id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) }],
    })
    await app().patch(`/servers/${sid}/channels/${text.id}`).set(auth(owner)).send({ category: cat.id })
    expect((await detail(owner, sid)).privateChannels).toEqual([text.id])
  })
})
