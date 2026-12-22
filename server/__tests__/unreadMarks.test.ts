/**
 * Unread DMs and group chats that survive a reload: per-person read markers,
 * and the counts that ride back with the DM list and the group list.
 *
 * The rules under test (server/utils/unread.ts): a message is unread when
 * someone else wrote it, it is an ordinary message (not a "Call ended" line),
 * and it is newer than the person's marker. A conversation with no marker uses
 * the person's baseline, made the first time they ask, so history from before
 * markers existed is read.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app, connectDb, disconnectDb, resetDb, register, auth, befriend, type TestUser } from './helpers'
import { Message } from '../models/Message'
import { ReadMark } from '../models/ReadMark'
import { dmConvId } from '../controllers/messagesController'
import { markRead, UNREAD_CAP } from '../utils/unread'

// Indexes build in the background: the one-marker-per-chat checks below lean on the unique one.
beforeAll(async () => { await connectDb(); await ReadMark.init() })
afterAll(disconnectDb)
beforeEach(resetDb)

/** Messages are stamped to the millisecond: leave a gap so "after" is unambiguous. */
const tick = () => new Promise(r => setTimeout(r, 8))

const say = (from: TestUser, to: TestUser, content = 'hi', kind: 'dm' | 'system' = 'dm') =>
  Message.create({ conversationId: dmConvId(from.id, to.id), kind, authorId: from.id, authorName: from.username, content })

const dms = async (u: TestUser) => (await app().get('/conversations/dms').set(auth(u))).body.dms as { id: string; unread?: number }[]
const unreadFrom = async (me: TestUser, other: TestUser) => (await dms(me)).find(d => d.id === other.id)?.unread

describe('DM unread counts come back with the DM list', () => {
  it('counts what others wrote after the first time you looked, and not what was there before', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await say(a, b); await say(a, b); await say(a, b)       // history from before markers existed
    await tick()
    expect(await unreadFrom(b, a)).toBeUndefined()            // first look: all of it is read
    await tick()
    await say(a, b); await say(a, b)
    expect(await unreadFrom(b, a)).toBe(2)
  })

  it('is the same on a second load: the count lives on the server, not in a tab', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(b); await tick()
    await say(a, b)
    expect(await unreadFrom(b, a)).toBe(1)
    expect(await unreadFrom(b, a)).toBe(1)
  })

  it('never counts your own messages', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(b); await tick()
    await say(b, a); await say(b, a)
    expect(await unreadFrom(b, a)).toBeUndefined()
  })

  it('does not count a call line ("Call ended"), which is not a message', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(b); await tick()
    await say(a, b, 'hello')
    await say(a, b, 'Call ended', 'system')
    expect(await unreadFrom(b, a)).toBe(1)
  })

  it('stops counting at the cap, so the badge can say 99+', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(b); await tick()
    await Message.insertMany(Array.from({ length: UNREAD_CAP + 5 }, (_, i) => ({
      conversationId: dmConvId(a.id, b.id), kind: 'dm', authorId: a.id, authorName: a.username, content: `m${i}`,
    })))
    expect(await unreadFrom(b, a)).toBe(UNREAD_CAP)
  })

  it('counts each conversation on its own', async () => {
    const a = await register(), b = await register(), c = await register()
    await befriend(a, b); await befriend(c, b)
    await dms(b); await tick()
    await say(a, b); await say(c, b); await say(c, b); await say(c, b)
    expect(await unreadFrom(b, a)).toBe(1)
    expect(await unreadFrom(b, c)).toBe(3)
  })
})

describe('marking a DM read', () => {
  it('clears the count, and only until the next message', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(b); await tick()
    await say(a, b); await say(a, b)
    expect(await unreadFrom(b, a)).toBe(2)
    await tick()
    expect((await app().put(`/conversations/dms/${a.id}/read`).set(auth(b))).status).toBe(200)
    expect(await unreadFrom(b, a)).toBeUndefined()
    await tick()
    await say(a, b)
    expect(await unreadFrom(b, a)).toBe(1)
  })

  it('is yours alone: it does not clear the other person\'s count', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    await dms(a); await dms(b); await tick()
    await say(a, b); await say(b, a)
    await tick()
    await app().put(`/conversations/dms/${a.id}/read`).set(auth(b))
    expect(await unreadFrom(b, a)).toBeUndefined()
    expect(await unreadFrom(a, b)).toBe(1)
  })

  it('only ever moves forward: an older request arriving late changes nothing', async () => {
    const a = await register(), b = await register()
    const conv = dmConvId(a.id, b.id)
    const later = new Date(Date.now() + 60_000)
    await markRead(b.id, conv, later)
    await markRead(b.id, conv, new Date(0))
    const mark = await ReadMark.findOne({ user: b.id, conversationId: conv })
    expect(+mark!.readAt).toBe(+later)
  })

  it('makes one marker however often it is called', async () => {
    const a = await register(), b = await register()
    await Promise.all([1, 2, 3, 4].map(() => app().put(`/conversations/dms/${a.id}/read`).set(auth(b))))
    expect(await ReadMark.countDocuments({ user: b.id, conversationId: dmConvId(a.id, b.id) })).toBe(1)
  })

  it('refuses what is not a person: yourself, nonsense, nobody', async () => {
    const b = await register()
    expect((await app().put(`/conversations/dms/${b.id}/read`).set(auth(b))).status).toBe(400)
    expect((await app().put('/conversations/dms/not-an-id/read').set(auth(b))).status).toBe(400)
    expect((await app().put('/conversations/dms/64b7f0c2a1b2c3d4e5f60718/read').set(auth(b))).status).toBe(404)
  })

  it('needs you to be signed in', async () => {
    const a = await register()
    expect((await app().put(`/conversations/dms/${a.id}/read`)).status).toBe(401)
  })
})

describe('the first look makes the baseline once, even when the lists load together', () => {
  it('two lists at the same moment make one baseline', async () => {
    const b = await register()
    const both = await Promise.all([
      app().get('/conversations/dms').set(auth(b)),
      app().get('/conversations/groups').set(auth(b)),
      app().get('/conversations/dms').set(auth(b)),
    ])
    expect(both.map(r => r.status)).toEqual([200, 200, 200])
    expect(await ReadMark.countDocuments({ user: b.id, conversationId: '*' })).toBe(1)
  })
})

describe('group chat unread', () => {
  const makeGroup = async (owner: TestUser, ...others: TestUser[]) => {
    for (const o of others) await befriend(owner, o)
    const res = await app().post('/conversations/groups').set(auth(owner)).send({ memberIds: others.map(o => o.id), name: 'crew' })
    expect(res.status).toBe(201)
    return res.body.group.id as string
  }
  const post = (groupId: string, from: TestUser, content: string, kind: 'group' | 'system' = 'group') =>
    Message.create({ conversationId: groupId, kind, authorId: from.id, authorName: from.username, content })
  const groups = async (u: TestUser) => (await app().get('/conversations/groups').set(auth(u))).body.groups as { id: string; unread?: number }[]
  const unreadIn = async (u: TestUser, id: string) => (await groups(u)).find(g => g.id === id)?.unread

  it('counts what others wrote since you last read, and never a system line or your own words', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await groups(b); await tick()
    await post(g, a, 'one'); await post(g, a, 'two'); await post(g, a, 'x was added', 'system'); await post(g, b, 'mine')
    expect(await unreadIn(b, g)).toBe(2)
  })

  it('clears when marked read, and counts again from the next message', async () => {
    const a = await register(), b = await register()
    const g = await makeGroup(a, b)
    await groups(b); await tick()
    await post(g, a, 'one')
    expect(await unreadIn(b, g)).toBe(1)
    await tick()
    expect((await app().put(`/conversations/groups/${g}/read`).set(auth(b))).status).toBe(200)
    expect(await unreadIn(b, g)).toBeUndefined()
    await tick()
    await post(g, a, 'two')
    expect(await unreadIn(b, g)).toBe(1)
  })

  it('refuses a group you are not in, one that is not there, and nonsense', async () => {
    const a = await register(), b = await register(), outsider = await register()
    const g = await makeGroup(a, b)
    expect((await app().put(`/conversations/groups/${g}/read`).set(auth(outsider))).status).toBe(403)
    expect((await app().put('/conversations/groups/64b7f0c2a1b2c3d4e5f60718/read').set(auth(b))).status).toBe(404)
    expect((await app().put('/conversations/groups/nope/read').set(auth(b))).status).toBe(400)
  })
})
