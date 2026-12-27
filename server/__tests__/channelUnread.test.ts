/**
 * Server channels in the chat list: what was said last, how much is unread and
 * how much of that mentions you, kept on the server so a reload loses nothing.
 *
 * A channel's line is the later of the person's own marker for it and their
 * baseline for its server (`s:<serverId>`), which is made the first time their
 * list includes that server.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import mongoose, { Types } from 'mongoose'
import { app, connectDb, disconnectDb, resetDb, register, auth, type TestUser } from './helpers'
import { Message } from '../models/Message'
import { ReadMark } from '../models/ReadMark'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { PERMISSIONS } from '../permissions'
import { markRead, UNREAD_CAP } from '../utils/unread'

// Indexes build in the background: the one-baseline-per-server check leans on the unique one.
beforeAll(async () => { await connectDb(); await ReadMark.init() })
afterAll(disconnectDb)
beforeEach(resetDb)

const DAY = 24 * 60 * 60_000
const NOWHERE = '64b7f0c2a1b2c3d4e5f60718'

/** Markers and messages are stamped to the millisecond: leave a gap so "after" is unambiguous. */
const tick = () => new Promise(r => setTimeout(r, 8))

/** A raw insert, for an exact `createdAt`. It skips the model's hook, so `mentions` is given by hand. */
const row = (cid: string, author: TestUser, content: string, at = Date.now(), extra: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(), conversationId: cid, kind: 'channel',
  authorId: new Types.ObjectId(author.id), authorName: author.username, authorAvatar: null, authorAvatarCrop: null,
  content, attachments: [], systemType: null, reactions: [], pinned: false, mentionsEveryone: false, mentions: [],
  edited: false, replyTo: null, replyToIds: [], createdAt: new Date(at), updatedAt: new Date(at), ...extra,
})
const put = (...args: Parameters<typeof row>) => Message.collection.insertOne(row(...args))

const textOf = (channels: any[]) => channels.find((c: any) => c.type === 'text')
const voiceOf = (channels: any[]) => channels.find((c: any) => c.type === 'voice')

const mkServer = async (owner: TestUser, member: TestUser, name: string) => {
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name })).body
  await Server.updateOne({ _id: server.id }, { $push: { members: member.id } })
  return { sid: server.id as string, cid: textOf(channels).id as string, voice: voiceOf(channels).id as string }
}

/** B owns server S and A is a plain member, so S's overwrites bind A and not B. */
const world = async () => {
  const a = await register(), b = await register()
  return { a, b, ...await mkServer(b, a, 'S') }
}

const mkText = async (owner: TestUser, sid: string, name: string) =>
  (await app().post(`/servers/${sid}/channels`).set(auth(owner)).send({ name, type: 'text' })).body.channel.id as string

const everyoneId = async (owner: TestUser, sid: string) => {
  await app().get(`/servers/${sid}/roles`).set(auth(owner))
  return (await Role.findOne({ server: sid, isEveryone: true }))!._id
}
const denyEveryone = async (owner: TestUser, sid: string, perm: bigint) =>
  [{ id: await everyoneId(owner, sid), type: 'role', allow: '0', deny: perm.toString() }]

const list = (u: TestUser) => app().get('/conversations/channels').set(auth(u))
const rows = async (u: TestUser) => {
  const res = await list(u)
  expect(res.status).toBe(200)
  return res.body.channels as any[]
}
const rowOf = async (u: TestUser, cid: string) => (await rows(u)).find(c => c.id === cid)
const readChannel = (u: TestUser, cid: string) => app().put(`/conversations/channels/${cid}/read`).set(auth(u))
const readServer = (u: TestUser, sid: string) => app().put(`/conversations/servers/${sid}/read`).set(auth(u))

describe('what counts as unread in a channel', () => {
  it('an account with an old baseline sees nothing unread the first time', async () => {
    const { a, b, cid } = await world()
    await ReadMark.create({ user: a.id, conversationId: '*', readAt: new Date(Date.now() - 7 * DAY) })
    for (const text of ['one', 'two', 'three']) await put(cid, b, text, Date.now() - DAY)

    const got = await rowOf(a, cid)
    expect(got).not.toHaveProperty('unread')
    expect(got).not.toHaveProperty('mentions')
    expect(got.lastMessage).toBeTruthy()
  })

  it('counts what others wrote after the first look, and not your own', async () => {
    const { a, b, cid } = await world()
    await rows(a); await tick()
    await put(cid, b, 'one'); await put(cid, b, 'two'); await put(cid, a, 'mine')
    expect((await rowOf(a, cid)).unread).toBe(2)
  })

  it('a server joined later starts as read', async () => {
    const { a, b } = await world()
    await rows(a); await tick()
    const { server, channels } = (await app().post('/servers').set(auth(b)).send({ name: 'old' })).body
    const cid = textOf(channels).id as string
    await put(cid, b, 'years ago', Date.now() - 400 * DAY)
    await put(cid, b, 'just before joining')
    await tick()
    await Server.updateOne({ _id: server.id }, { $push: { members: a.id } })

    expect(await rowOf(a, cid)).not.toHaveProperty('unread')
    await tick()
    await put(cid, b, 'new')
    expect((await rowOf(a, cid)).unread).toBe(1)
  })

  it.each(['an invite', 'the public list'])('coming back to a server through %s starts as read', async how => {
    const { a, b, sid, cid } = await world()
    await rows(a); await tick()
    expect((await app().delete(`/servers/${sid}/members/${a.id}`).set(auth(a))).status).toBe(200)
    await put(cid, b, 'said while away')
    await tick()
    if (how === 'an invite') {
      const { code } = (await app().post(`/servers/${sid}/invites`).set(auth(b)).send({})).body.invite
      expect((await app().post(`/invites/${code}`).set(auth(a))).status).toBe(200)
    } else {
      await Server.updateOne({ _id: sid }, { isPublic: true })
      expect((await app().post(`/servers/${sid}/join`).set(auth(a))).status).toBe(200)
    }

    expect(await rowOf(a, cid)).not.toHaveProperty('unread')
    await tick()
    await put(cid, b, 'new')
    expect((await rowOf(a, cid)).unread).toBe(1)
  })

  // An app that never asks for this list never marks a channel read either, so a
  // line drawn at the join would hold everything they have read since as unread.
  it('joining draws no line for someone whose app has never asked for the list', async () => {
    const a = await register(), b = await register()
    const { server, channels } = (await app().post('/servers').set(auth(b)).send({ name: 'S' })).body
    const { code } = (await app().post(`/servers/${server.id}/invites`).set(auth(b)).send({})).body.invite
    expect((await app().post(`/invites/${code}`).set(auth(a))).status).toBe(200)
    await tick()
    await put(textOf(channels).id, b, 'read in the old app')
    await tick()
    expect(await rowOf(a, textOf(channels).id)).not.toHaveProperty('unread')
  })

  // Their own marker for the channel is older than the server's line: the later one has to win.
  it.each(['marking the server read', 'leaving and coming back'])('%s covers a channel they had already read once', async how => {
    const { a, b, sid, cid } = await world()
    await rows(a)
    expect((await app().put(`/conversations/channels/${cid}/read`).set(auth(a))).status).toBe(200)
    await tick()
    await put(cid, b, 'after they read it')
    expect((await rowOf(a, cid)).unread).toBe(1)
    await tick()
    if (how === 'marking the server read') {
      expect((await app().put(`/conversations/servers/${sid}/read`).set(auth(a))).status).toBe(200)
    } else {
      const { code } = (await app().post(`/servers/${sid}/invites`).set(auth(b)).send({})).body.invite
      expect((await app().delete(`/servers/${sid}/members/${a.id}`).set(auth(a))).status).toBe(200)
      expect((await app().post(`/invites/${code}`).set(auth(a))).status).toBe(200)
    }
    expect(await rowOf(a, cid)).not.toHaveProperty('unread')
  })

  it('mentions counts a name, a role ping and @everyone, apart from plain unread', async () => {
    const { a, b, cid } = await world()
    await rows(a); await tick()
    await put(cid, b, 'plain')
    await put(cid, b, 'you', Date.now(), { mentions: [new Types.ObjectId(a.id)] })
    await put(cid, b, 'all of you', Date.now(), { mentionsEveryone: true })
    await put(cid, b, 'plain again')
    expect(await rowOf(a, cid)).toMatchObject({ unread: 4, mentions: 2 })
  })

  it('counts a role ping sent for real as a mention', async () => {
    const { a, b, sid, cid } = await world()
    const role = (await app().post(`/servers/${sid}/roles`).set(auth(b)).send({ name: 'Mods', mentionable: true })).body.role
    expect((await app().put(`/servers/${sid}/members/${a.id}/roles`).set(auth(b)).send({ roles: [role.id] })).status).toBe(200)
    await rows(a); await tick()
    const sent = await app().post(`/servers/${sid}/channels/${cid}/messages`).set(auth(b)).send({ content: 'hi <@&Mods>' })
    expect(sent.status).toBe(201)
    expect(await rowOf(a, cid)).toMatchObject({ unread: 1, mentions: 1 })
  })

  it('stops at the cap', async () => {
    const { a, b, cid } = await world()
    await rows(a); await tick()
    await Message.collection.insertMany(Array.from({ length: UNREAD_CAP + 5 }, (_, i) =>
      row(cid, b, `m${i}`, Date.now(), { mentions: [new Types.ObjectId(a.id)] })))
    expect(await rowOf(a, cid)).toMatchObject({ unread: UNREAD_CAP, mentions: UNREAD_CAP })
  })
})

describe('the last message of a channel', () => {
  it('says what was said last and by whom', async () => {
    const { a, b, sid, cid } = await world()
    await put(cid, a, 'earlier', Date.now() - 1000)
    const at = Date.now()
    await put(cid, b, 'the latest', at)
    expect(await rowOf(a, cid)).toEqual({
      id: cid, serverId: sid, category: null, lastMessageAt: new Date(at).toISOString(), lastMessage: 'the latest',
      lastAttachments: null, lastAuthorId: b.id, lastAuthorName: b.username,
    })

    await tick()
    const long = 'abcdefgh'.repeat(500)
    await put(cid, b, long)
    expect((await rowOf(a, cid)).lastMessage).toBe(long.slice(0, 80))

    await tick()
    await put(cid, b, '', Date.now(), {
      attachments: [{ key: 'k', name: 'cat.png', size: 3, mime: 'image/png', kind: 'image', width: 1, height: 1 }],
    })
    expect(await rowOf(a, cid)).toMatchObject({
      lastMessage: '', lastAttachments: { count: 1, kind: 'image', name: 'cat.png', mime: 'image/png' },
    })

    await tick()
    await put(cid, a, 'my own words')
    expect(await rowOf(a, cid)).toMatchObject({ lastMessage: 'my own words', lastAuthorId: a.id })
  })

  it('each row names its category, or null', async () => {
    const { a, b, sid, cid } = await world()
    const inside = await mkText(b, sid, 'inside')
    const category = await Category.create({ server: sid, name: 'Staff' })
    await Channel.updateOne({ _id: inside }, { category: category._id })

    expect((await rowOf(a, inside)).category).toBe(category._id.toString())
    expect((await rowOf(a, cid)).category).toBeNull()
  })

  it('a channel with nothing in it has nulls and no counts', async () => {
    const { a, sid, cid } = await world()
    expect(await rows(a)).toEqual([{
      id: cid, serverId: sid, category: null, lastMessageAt: null, lastMessage: '',
      lastAttachments: null, lastAuthorId: null, lastAuthorName: null,
    }])
  })
})

describe('a channel the caller may not read', () => {
  it('never mentions a channel the caller may not read', async () => {
    const { a, b, sid } = await world()
    const view = await denyEveryone(b, sid, PERMISSIONS.ViewChannels)
    const hidden = await mkText(b, sid, 'hidden')
    await Channel.updateOne({ _id: hidden }, { $set: { overwrites: view } })
    const byCategory = await mkText(b, sid, 'by-category')
    const cat = await Category.create({ server: sid, name: 'Staff', overwrites: view })
    await Channel.updateOne({ _id: byCategory }, { $set: { category: cat._id } })
    const locked = await mkText(b, sid, 'locked')
    await Channel.updateOne({ _id: locked }, { $set: { overwrites: view, hideWhenDenied: false } })
    const noHistory = await mkText(b, sid, 'no-history')
    await Channel.updateOne({ _id: noHistory }, { $set: { overwrites: await denyEveryone(b, sid, PERMISSIONS.ReadMessageHistory) } })

    const closed = [hidden, byCategory, locked, noHistory]
    await rows(a); await rows(b); await tick()
    for (const id of closed) await put(id, b, `secret of ${id}`, Date.now(), { mentionsEveryone: true })

    const body = JSON.stringify((await list(a)).body)
    for (const id of closed) expect(body).not.toContain(id)
    expect(body).not.toContain('secret of')

    const owners = (await rows(b)).map(c => c.id)
    for (const id of closed) expect(owners).toContain(id)
  })

  it('drops a channel hidden after messages arrived', async () => {
    const { a, b, sid, cid } = await world()
    await rows(a); await tick()
    await put(cid, b, 'while you could see')
    expect((await rowOf(a, cid)).unread).toBe(1)
    await Channel.updateOne({ _id: cid }, { $set: { overwrites: await denyEveryone(b, sid, PERMISSIONS.ViewChannels) } })
    const body = JSON.stringify((await list(a)).body)
    expect(body).not.toContain(cid)
    expect(body).not.toContain('while you could see')
  })

  it('answers alike for a hidden channel and one that does not exist', async () => {
    const { a, b, sid, cid, voice } = await world()
    const elsewhere = (await app().post('/servers').set(auth(b)).send({ name: 'not yours' })).body
    await Channel.updateOne({ _id: cid }, { $set: { overwrites: await denyEveryone(b, sid, PERMISSIONS.ViewChannels) } })

    const gone = await readChannel(a, NOWHERE)
    expect(gone.status).toBe(404)
    expect(gone.body).toEqual({ message: 'Channel not found' })
    for (const id of [cid, voice, textOf(elsewhere.channels).id]) {
      const res = await readChannel(a, id)
      expect({ status: res.status, body: res.body }).toEqual({ status: gone.status, body: gone.body })
    }
    expect(await ReadMark.countDocuments({ user: a.id })).toBe(0)
  })
})

describe('marking read', () => {
  it('marking a channel read clears it and only it, and it stays cleared', async () => {
    const { a, b, sid, cid } = await world()
    const other = await mkText(b, sid, 'other')
    await rows(a); await tick()
    await put(cid, b, 'one'); await put(other, b, 'two')
    await tick()
    const res = await readChannel(a, cid)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
    for (let i = 0; i < 2; i++) {
      expect(await rowOf(a, cid)).not.toHaveProperty('unread')
      expect((await rowOf(a, other)).unread).toBe(1)
    }
  })

  it('a message after that counts again', async () => {
    const { a, b, cid } = await world()
    await rows(a); await tick()
    await put(cid, b, 'one'); await tick()
    await readChannel(a, cid); await tick()
    await put(cid, b, 'two')
    expect((await rowOf(a, cid)).unread).toBe(1)
  })

  it('marking a server read clears every channel in it and no other server', async () => {
    const { a, b, sid, cid } = await world()
    const second = await mkText(b, sid, 'second')
    const far = await mkServer(b, a, 'far')
    await rows(a); await tick()
    for (const id of [cid, second, far.cid]) await put(id, b, 'hi', Date.now(), { mentionsEveryone: true })
    await tick()
    const res = await readServer(a, sid)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
    for (const id of [cid, second]) {
      const got = await rowOf(a, id)
      expect(got).not.toHaveProperty('unread')
      expect(got).not.toHaveProperty('mentions')
    }
    expect(await rowOf(a, far.cid)).toMatchObject({ unread: 1, mentions: 1 })
  })

  it('a late, older mark never moves a marker back', async () => {
    const { a, cid } = await world()
    const now = new Date()
    await markRead(a.id, cid, now)
    await markRead(a.id, cid, new Date(+now - 60 * 60_000))
    expect(+(await ReadMark.findOne({ user: a.id, conversationId: cid }))!.readAt).toBe(+now)
  })

  it('refuses a malformed id', async () => {
    const { a } = await world()
    expect((await readChannel(a, 'nope')).status).toBe(400)
    expect((await readServer(a, 'nope')).status).toBe(400)
  })

  it('refuses a server you are not in', async () => {
    const { b, sid } = await world()
    const outsider = await register()
    for (const id of [sid, NOWHERE]) {
      const res = await readServer(outsider, id)
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ message: 'Server not found' })
    }
    expect(await ReadMark.countDocuments({ user: outsider.id })).toBe(0)
    expect((await readServer(b, sid)).status).toBe(200)
  })

  it('needs a sign-in (401)', async () => {
    const { sid, cid } = await world()
    expect((await app().get('/conversations/channels')).status).toBe(401)
    expect((await app().put(`/conversations/channels/${cid}/read`)).status).toBe(401)
    expect((await app().put(`/conversations/servers/${sid}/read`)).status).toBe(401)
  })
})

describe('the cost and the races', () => {
  it('two first looks at once both succeed', async () => {
    const { a, b, sid } = await world()
    const far = await mkServer(b, a, 'far')
    const all = await Promise.all(Array.from({ length: 6 }, () => list(a)))
    expect(all.map(r => r.status)).toEqual([200, 200, 200, 200, 200, 200])
    for (const id of [sid, far.sid]) {
      expect(await ReadMark.countDocuments({ user: a.id, conversationId: `s:${id}` })).toBe(1)
    }
  })

  it('a quiet channel costs one read', async () => {
    const { a, b, sid, cid } = await world()
    const ids = [cid]
    for (let i = 0; i < 5; i++) ids.push(await mkText(b, sid, `quiet-${i}`))
    for (const id of ids) await put(id, b, 'old news', Date.now() - DAY)
    await rows(a); await tick()
    await put(ids[2], b, 'something new')

    const ops: string[] = []
    mongoose.set('debug', (collection: string, method: string) => { if (collection === 'messages') ops.push(method) })
    try { await rows(a) } finally { mongoose.set('debug', false) }

    expect(ops.filter(m => m === 'findOne' || m === 'find')).toHaveLength(ids.length)
    expect(ops.filter(m => /count/i.test(m))).toHaveLength(2)
    expect(ops).toHaveLength(ids.length + 2)
  })
})
