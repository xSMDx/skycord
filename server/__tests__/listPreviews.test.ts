/**
 * What the DM and group lists say about the last message: who wrote it, what it
 * was, and for groups how much of the unread mentions you.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app, connectDb, disconnectDb, resetDb, register, auth, befriend, type TestUser } from './helpers'
import { Message } from '../models/Message'
import { ReadMark } from '../models/ReadMark'
import { dmConvId } from '../controllers/messagesController'

beforeAll(async () => { await connectDb(); await ReadMark.init() })
afterAll(disconnectDb)
beforeEach(resetDb)

/** Messages are stamped to the millisecond: leave a gap so "after" is unambiguous. */
const tick = () => new Promise(r => setTimeout(r, 8))

const post = async (
  conversationId: string, kind: 'dm' | 'group' | 'system', from: TestUser, content: string,
  extra: Record<string, unknown> = {},
) => {
  await tick()
  return Message.create({ conversationId, kind, authorId: from.id, authorName: from.username, content, ...extra })
}

const dms = async (u: TestUser) => (await app().get('/conversations/dms').set(auth(u))).body.dms as any[]
const groups = async (u: TestUser) => (await app().get('/conversations/groups').set(auth(u))).body.groups as any[]
const groupRow = async (u: TestUser, id: string) => (await groups(u)).find(g => g.id === id)

const makeGroup = async (owner: TestUser, ...others: TestUser[]) => {
  for (const o of others) await befriend(owner, o)
  const res = await app().post('/conversations/groups').set(auth(owner)).send({ memberIds: others.map(o => o.id), name: 'crew' })
  expect(res.status).toBe(201)
  return res.body.group as Record<string, any>
}

describe('the DM list', () => {
  it('says which of you wrote last', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    const conv = dmConvId(a.id, b.id)
    await post(conv, 'dm', a, 'from a')
    expect((await dms(a))[0].lastAuthorId).toBe(a.id)
    expect((await dms(b))[0].lastAuthorId).toBe(a.id)
    await post(conv, 'dm', b, 'from b')
    expect((await dms(a))[0].lastAuthorId).toBe(b.id)
    expect((await dms(b))[0].lastAuthorId).toBe(b.id)
  })
})

describe('the group list', () => {
  it('carries its last message, who wrote it, and the first 80 characters of it', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await post(g.id, 'group', b, 'earlier')
    const long = 'abcdefgh'.repeat(500)
    await post(g.id, 'group', a, long)
    expect(await groupRow(b, g.id)).toMatchObject({
      lastMessage: long.slice(0, 80), lastAttachments: null,
      lastAuthorId: a.id, lastAuthorName: a.username, lastSystem: null,
    })
  })

  it('a call or rename line is marked as a system line', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await post(g.id, 'group', b, 'hello')
    await post(g.id, 'system', a, `${a.username} started a call`, { systemType: 'call' })
    expect(await groupRow(b, g.id)).toMatchObject({
      lastMessage: `${a.username} started a call`, lastSystem: 'call',
      lastAuthorId: null, lastAuthorName: null,
    })
    await post(g.id, 'system', a, `${a.username} changed the group name: x`, { systemType: 'rename' })
    expect((await groupRow(b, g.id)).lastSystem).toBe('rename')
  })

  it('a files-only message gives a summary and no text', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await post(g.id, 'group', a, '', {
      attachments: [{ key: 'k', name: 'cat.png', size: 3, mime: 'image/png', kind: 'image', width: 1, height: 1 }],
    })
    expect(await groupRow(b, g.id)).toMatchObject({
      lastMessage: '', lastAttachments: { count: 1, kind: 'image', name: 'cat.png', mime: 'image/png' },
      lastAuthorId: a.id,
    })
  })

  it('with nothing said yet', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    const row = await groupRow(b, g.id)
    expect(row).toMatchObject({
      lastMessage: '', lastAttachments: null, lastAuthorId: null, lastAuthorName: null, lastSystem: null,
    })
    expect(row).not.toHaveProperty('unread')
    expect(row).not.toHaveProperty('mentions')
  })

  it('counts your mentions apart from plain unread', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await groups(b); await tick()
    await post(g.id, 'group', a, 'one')
    await post(g.id, 'group', a, `hey <@${b.username}>`)
    await post(g.id, 'group', a, 'three')
    await post(g.id, 'group', b, `my own <@${b.username}>`)
    expect(await groupRow(b, g.id)).toMatchObject({ unread: 3, mentions: 1 })
    await tick()
    expect((await app().put(`/conversations/groups/${g.id}/read`).set(auth(b))).status).toBe(200)
    const row = await groupRow(b, g.id)
    expect(row).not.toHaveProperty('unread')
    expect(row).not.toHaveProperty('mentions')
  })

  it("the fields today's client reads are unchanged", async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await post(g.id, 'group', a, 'hi')
    const row = await groupRow(a, g.id)
    expect(Object.keys(row).sort()).toEqual([
      'id', 'type', 'name', 'avatar', 'owner', 'memberCount', 'members', 'lastMessageAt', 'createdAt',
      'lastMessage', 'lastAttachments', 'lastAuthorId', 'lastAuthorName', 'lastSystem',
    ].sort())
    for (const key of ['id', 'type', 'name', 'avatar', 'owner', 'memberCount', 'members', 'lastMessageAt', 'createdAt']) {
      expect(row[key]).toEqual(g[key])
    }
  })
})
