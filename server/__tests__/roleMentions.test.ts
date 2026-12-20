/**
 * `<@&RoleName>` — pinging everyone who holds a role.
 *
 * The server decides, at send, who a role ping reaches, and stores that on the
 * message (Message.mentions) so the live event, the catch-up and search all read
 * the same answer. Three rules are pinned here because the client trusts them:
 *   - the text is never edited to enforce a permission, only the ping is filtered;
 *   - an edit can drop a ping but never add one;
 *   - the author is never pinged by their own message.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { Types } from 'mongoose'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { Message } from '../models/Message'
import { PERMISSIONS } from '../permissions'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const MIN = 60_000
const textOf = (channels: any[]) => channels.find((c: any) => c.type === 'text')

const mkRole = async (owner: TestUser, sid: string, body: Record<string, unknown>) =>
  (await app().post(`/servers/${sid}/roles`).set(auth(owner)).send(body)).body.role
const give = (owner: TestUser, sid: string, uid: string, roles: string[]) =>
  app().put(`/servers/${sid}/members/${uid}/roles`).set(auth(owner)).send({ roles })
const send = (u: TestUser, sid: string, cid: string, content: string) =>
  app().post(`/servers/${sid}/channels/${cid}/messages`).set(auth(u)).send({ content })
const edit = (u: TestUser, id: string, content: string) =>
  app().patch(`/messages/${id}`).set(auth(u)).send({ content })
const stored = (id: string) => Message.findById(id).lean()
const ids = (xs: unknown[]) => xs.map(String).sort()

/**
 * `owner` owns the server. `author` is a plain member. `ann`, `bo` and the
 * author hold the (mentionable) Mods role; `cy` holds nothing.
 */
const world = async (mods: Record<string, unknown> = { mentionable: true }) => {
  const owner = await register(), author = await register()
  const ann = await register(), bo = await register(), cy = await register()
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name: 'RM' })).body
  await Server.updateOne({ _id: server.id }, { $push: { members: { $each: [author.id, ann.id, bo.id, cy.id] } } })
  const role = await mkRole(owner, server.id, { name: 'Mods', ...mods })
  for (const u of [author, ann, bo]) await give(owner, server.id, u.id, [role.id])
  return { owner, author, ann, bo, cy, sid: server.id as string, cid: textOf(channels).id as string, role }
}

describe('sending a role ping', () => {
  it('pings the holders of a mentionable role, never the author, and says so in the 201', async () => {
    const w = await world()
    const res = await send(w.author, w.sid, w.cid, 'hi <@&Mods>')
    expect(res.status).toBe(201)

    const m = await stored(res.body.message._id)
    expect(ids(m!.mentionRoles)).toEqual([w.role.id])
    expect(ids(m!.mentions)).toEqual(ids([w.ann.id, w.bo.id]))
    expect(m!.mentions.map(String)).not.toContain(w.author.id)
    expect(ids(res.body.message.mentionIds)).toEqual(ids([w.ann.id, w.bo.id]))
    expect(res.body.message.content).toBe('hi <@&Mods>')
  })

  it('matches the name without regard to case', async () => {
    const w = await world()
    const res = await send(w.author, w.sid, w.cid, 'hi <@&mODs>')
    expect(ids(res.body.message.mentionIds)).toEqual(ids([w.ann.id, w.bo.id]))
  })

  it('carries mentionIds on the live channel:receive event', async () => {
    const w = await world()
    const sock = await connectSocket(sockets.url, w.cy.token); open.push(sock)
    const got = new Promise<any>(res => sock.once('channel:receive', res))
    await send(w.author, w.sid, w.cid, 'live <@&Mods>')
    expect(ids((await got).mentionIds)).toEqual(ids([w.ann.id, w.bo.id]))
  })

  it('gives an ordinary message an empty mentionIds', async () => {
    const w = await world()
    const res = await send(w.author, w.sid, w.cid, 'nothing here')
    expect(res.body.message.mentionIds).toEqual([])
    expect((await stored(res.body.message._id))!.mentionRoles).toEqual([])
  })

  it('keeps a person ping and a role ping apart, and de-duplicates a holder named twice', async () => {
    const w = await world()
    const res = await send(w.author, w.sid, w.cid, `<@${w.ann.username}> <@${w.cy.username}> <@&Mods>`)
    expect(ids(res.body.message.mentionIds)).toEqual(ids([w.ann.id, w.bo.id, w.cy.id]))
  })

  it('does not ping a non-mentionable role for a member without Mention Everyone, and leaves the text alone', async () => {
    const w = await world({ mentionable: false })
    const res = await send(w.author, w.sid, w.cid, 'hi <@&Mods>')
    expect(res.status).toBe(201)
    const m = await stored(res.body.message._id)
    expect(m!.mentionRoles).toEqual([])
    expect(m!.mentions).toEqual([])
    expect(res.body.message.mentionIds).toEqual([])
    expect(m!.content).toBe('hi <@&Mods>')
  })

  it('pings a non-mentionable role for the owner, who holds everything', async () => {
    const w = await world({ mentionable: false })
    const res = await send(w.owner, w.sid, w.cid, 'hi <@&Mods>')
    expect(ids(res.body.message.mentionIds)).toEqual(ids([w.author.id, w.ann.id, w.bo.id]))
    expect(ids((await stored(res.body.message._id))!.mentionRoles)).toEqual([w.role.id])
  })

  it('pings a non-mentionable role for a member who holds Mention Everyone', async () => {
    const w = await world({ mentionable: false })
    const loud = await mkRole(w.owner, w.sid, { name: 'Loud', permissions: String(PERMISSIONS.MentionEveryone | PERMISSIONS.SendMessages | PERMISSIONS.ViewChannels) })
    await give(w.owner, w.sid, w.cy.id, [loud.id])
    const res = await send(w.cy, w.sid, w.cid, 'hi <@&Mods>')
    expect(ids(res.body.message.mentionIds)).toEqual(ids([w.author.id, w.ann.id, w.bo.id]))
  })

  it('resolves @everyone to nothing', async () => {
    const w = await world()
    const res = await send(w.author, w.sid, w.cid, 'hi <@&everyone>')
    expect(res.status).toBe(201)
    expect((await stored(res.body.message._id))!.mentionRoles).toEqual([])
    expect(res.body.message.mentionIds).toEqual([])
  })

  it('resolves an unknown role to nothing, and a role of another server to nothing', async () => {
    const w = await world()
    const other = await register()
    const o = (await app().post('/servers').set(auth(other)).send({ name: 'Other' })).body
    await mkRole(other, o.server.id, { name: 'Elsewhere', mentionable: true })
    const res = await send(w.author, w.sid, w.cid, 'hi <@&Ghost> <@&Elsewhere>')
    expect(res.body.message.mentionIds).toEqual([])
  })

  it('a role nobody holds pings nobody, though the role is still recorded', async () => {
    const w = await world()
    await mkRole(w.owner, w.sid, { name: 'Empty', mentionable: true })
    const res = await send(w.author, w.sid, w.cid, 'hi <@&Empty>')
    expect(res.status).toBe(201)
    expect(res.body.message.mentionIds).toEqual([])
    expect((await stored(res.body.message._id))!.mentionRoles).toHaveLength(1)
  })

  it('a role token alone never becomes a person mention', async () => {
    const w = await world()
    await app().patch('/users/me').set(auth(w.cy)).send({ displayName: '&Mods' })
    const res = await send(w.author, w.sid, w.cid, 'hi <@&Mods>')
    expect(res.body.message.mentionIds).not.toContain(w.cy.id)
  })
})

describe('editing a role ping never widens it', () => {
  const sendPing = async (w: Awaited<ReturnType<typeof world>>) =>
    (await send(w.author, w.sid, w.cid, 'hi <@&Mods>')).body.message._id as string

  it('an edit that removes the role token drops the holders', async () => {
    const w = await world()
    const id = await sendPing(w)
    expect((await edit(w.author, id, 'never mind')).status).toBe(200)
    const m = await stored(id)
    expect(m!.mentions).toEqual([])
    expect(m!.mentionRoles).toEqual([])
  })

  it('an edit that keeps the role token keeps the holders', async () => {
    const w = await world()
    const id = await sendPing(w)
    await edit(w.author, id, 'hello again <@&Mods>')
    const m = await stored(id)
    expect(ids(m!.mentions)).toEqual(ids([w.ann.id, w.bo.id]))
    expect(ids(m!.mentionRoles)).toEqual([w.role.id])
  })

  it('an edit that adds the role token to a message that had none adds nobody', async () => {
    const w = await world()
    const id = (await send(w.author, w.sid, w.cid, 'plain')).body.message._id as string
    await edit(w.author, id, 'now <@&Mods>')
    const m = await stored(id)
    expect(m!.mentions).toEqual([])
    expect(m!.mentionRoles).toEqual([])
  })

  it('an edit that adds a second role to a message that pinged one adds nobody from the second', async () => {
    const w = await world()
    const crew = await mkRole(w.owner, w.sid, { name: 'Crew', mentionable: true })
    await give(w.owner, w.sid, w.cy.id, [crew.id])
    const id = await sendPing(w)
    await edit(w.author, id, '<@&Mods> <@&Crew>')
    const m = await stored(id)
    expect(ids(m!.mentions)).toEqual(ids([w.ann.id, w.bo.id]))
    expect(ids(m!.mentionRoles)).toEqual([w.role.id])
  })

  it('a member who got the role after the send is not added by a later edit', async () => {
    const w = await world()
    const id = await sendPing(w)
    await give(w.owner, w.sid, w.cy.id, [w.role.id])
    await edit(w.author, id, 'edited <@&Mods>')
    expect(ids((await stored(id))!.mentions)).toEqual(ids([w.ann.id, w.bo.id]))
  })

  it('a member who left the role after the send is dropped by a later edit', async () => {
    const w = await world()
    const id = await sendPing(w)
    await give(w.owner, w.sid, w.bo.id, [])
    await edit(w.author, id, 'edited <@&Mods>')
    expect(ids((await stored(id))!.mentions)).toEqual([w.ann.id])
  })

  it('an edit may still name a person, and keeps the holders', async () => {
    const w = await world()
    const id = await sendPing(w)
    await edit(w.author, id, `<@${w.cy.username}> <@&Mods>`)
    expect(ids((await stored(id))!.mentions)).toEqual(ids([w.ann.id, w.bo.id, w.cy.id]))
  })

  it('narrows to the roles still named when a message pinged two', async () => {
    const w = await world()
    const crew = await mkRole(w.owner, w.sid, { name: 'Crew', mentionable: true })
    await give(w.owner, w.sid, w.cy.id, [crew.id])
    const id = (await send(w.author, w.sid, w.cid, '<@&Mods> <@&Crew>')).body.message._id as string
    expect(ids((await stored(id))!.mentions)).toEqual(ids([w.ann.id, w.bo.id, w.cy.id]))
    await edit(w.author, id, 'only <@&Crew> now')
    const m = await stored(id)
    expect(ids(m!.mentions)).toEqual([w.cy.id])
    expect(ids(m!.mentionRoles)).toEqual([crew.id])
  })

  it('follows the same rule on the socket edit path', async () => {
    const w = await world()
    const id = await sendPing(w)
    await give(w.owner, w.sid, w.cy.id, [w.role.id])
    const sock = await connectSocket(sockets.url, w.author.token); open.push(sock)
    const ack = await new Promise<any>(res => sock.emit('message:edit', { messageId: id, content: 'again <@&Mods>' }, res))
    expect(ack.ok).toBe(true)
    expect(ids((await stored(id))!.mentions)).toEqual(ids([w.ann.id, w.bo.id]))
    const ack2 = await new Promise<any>(res => sock.emit('message:edit', { messageId: id, content: 'gone' }, res))
    expect(ack2.ok).toBe(true)
    expect((await stored(id))!.mentions).toEqual([])
  })

  it('a deleted role stored on a message is harmless to an edit', async () => {
    const w = await world()
    const id = await sendPing(w)
    await Role.deleteOne({ _id: w.role.id })
    expect((await edit(w.author, id, 'still <@&Mods>')).status).toBe(200)
    const m = await stored(id)
    expect(m!.mentionRoles).toEqual([])
    expect(m!.mentions).toEqual([])
  })

  it('an edit of a message with no role is untouched by the role rules', async () => {
    const w = await world()
    const id = (await send(w.author, w.sid, w.cid, `<@${w.cy.username}> hi`)).body.message._id as string
    await edit(w.author, id, `<@${w.ann.username}> hi`)
    expect(ids((await stored(id))!.mentions)).toEqual([w.ann.id])
  })
})

describe('the hook on its own', () => {
  it('does not give a DM or group message a role ping', async () => {
    const w = await world()
    const m = await Message.create({
      conversationId: `${w.author.id}_${w.ann.id}`, kind: 'dm', authorId: w.author.id, authorName: 'x',
      content: 'hi <@&Mods>', mentionRoles: [new Types.ObjectId(w.role.id)],
    })
    expect(m.mentions).toEqual([])
    expect(m.mentionRoles).toEqual([])
  })
})

describe('the catch-up (GET /users/me/missed)', () => {
  it('counts a role ping for a holder in a channel left at Only @mentions, and not for a non-holder', async () => {
    const w = await world()
    const t0 = Date.now() - 10 * MIN
    await send(w.author, w.sid, w.cid, 'plain chatter')
    await send(w.author, w.sid, w.cid, 'wake up <@&Mods>')

    const mine = await app().get(`/users/me/missed?since=${t0}`).set(auth(w.ann))
    expect(mine.status).toBe(200)
    expect(mine.body.events.map((e: any) => e.content)).toEqual(['wake up <@&Mods>'])

    const theirs = await app().get(`/users/me/missed?since=${t0}`).set(auth(w.cy))
    expect(theirs.body.events).toEqual([])
  })
})
