import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, auth, befriend,
  withSocketServer, connectSocket, nextEvent, type TestUser,
} from './helpers'
import { config } from '../config/env'
import { Conversation } from '../models/Conversation'
import { Message } from '../models/Message'
import { Role } from '../models/Role'
import { Server } from '../models/Server'
import { PERMISSIONS, serializeBits } from '../permissions'
import { resolveMessages } from '../controllers/messagesController'
import { sendPreviews } from '../previews/broadcast'
import * as pictures from '../previews/pictures'
import { onMessageSaved } from '../previews/hook'
import type { ResolveResult } from '../previews/resolve'
import { fetchPublic } from '../previews/safeFetch'
import { createPreviewService, startPreviews } from '../previews/service'

// Nothing here may leave the machine, whatever startPreviews() wires up.
vi.mock('../previews/safeFetch', () => ({
  fetchPublic: vi.fn(async () => ({ ok: false, reason: 'blocked' })),
}))

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

const found = (url: string): ResolveResult => ({
  state: 'found',
  preview: {
    kind: 'page', site: 's', title: url, description: null, author: null, adult: false,
    picture: { key: 'abc', width: 1, height: 1 },
  },
})

const resolve = vi.fn(async (url: string) => found(url))
let service: ReturnType<typeof createPreviewService>

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { onMessageSaved(null); await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await resetDb()
  resolve.mockClear()
  vi.mocked(fetchPublic).mockClear()
  service = createPreviewService({ resolve, send: sendPreviews, ownHosts: [], waitMs: 50 })
  onMessageSaved(service.saved)
})
afterEach(async () => { await service.idle(); vi.restoreAllMocks() })

const LINK = 'https://a.example/x'
const OTHER = 'https://a.example/y'

const online = async (u: TestUser) => {
  const socket = await connectSocket(sockets.url, u.token)
  open.push(socket)
  const events: { messageId: string; previews: any[] }[] = []
  socket.on('message:previews', e => events.push(e))
  return { socket, events }
}

const ack = <T = any>(socket: ClientSocket, event: string, payload: unknown): Promise<T> =>
  new Promise(done => socket.emit(event, payload, done))

/** Jobs are done, and whatever they sent has had time to arrive. */
const settled = async (of: { idle: () => Promise<void> } = service) => {
  await of.idle()
  await new Promise(r => setTimeout(r, 100))
}

const WIRE = { url: LINK, title: LINK, picture: { url: '/messages/previews/abc', width: 1, height: 1 } }

/** Three people: two who talk and one who is no part of it. */
const three = async () => {
  const a = await register(), b = await register(), c = await register()
  await befriend(a, b)
  return { a, b, c }
}

const mkGroup = (owner: TestUser, members: TestUser[]) =>
  Conversation.create({
    type: 'group', owner: owner.id, members: [owner.id, ...members.map(m => m.id)], lastMessageAt: new Date(),
  })

/** A server with a text channel, a plain member and a stranger. */
const mkChannel = async () => {
  const owner = await register(), member = await register(), stranger = await register()
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name: 'PV' })).body
  await Server.updateOne({ _id: server.id }, { $push: { members: member.id } })
  const channel = channels.find((c: any) => c.type === 'text')
  const path = `/servers/${server.id}/channels/${channel.id}/messages`
  return { owner, member, stranger, sid: server.id as string, cid: channel.id as string, path }
}

const denyEmbeds = async (owner: TestUser, sid: string, cid: string) => {
  const everyone = (await app().get(`/servers/${sid}/roles`).set(auth(owner))).body.roles.find((r: any) => r.isEveryone)
  await app().patch(`/servers/${sid}/channels/${cid}`).set(auth(owner)).send({
    overwrites: [{ id: everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.EmbedLinks) }],
  }).expect(200)
}

describe('every way of sending', () => {
  type Ids = { a: TestUser; b: TestUser; group: string; sa: ClientSocket }
  it.each<[string, (x: Ids) => Promise<unknown>]>([
    ['dm:send', x => ack(x.sa, 'dm:send', { partnerId: x.b.id, content: LINK, authorName: 'n' })],
    ['dm:reply', x => ack(x.sa, 'dm:reply', { partnerId: x.b.id, content: LINK, replyToIds: [], authorName: 'n' })],
    ['group:send', x => ack(x.sa, 'group:send', { groupId: x.group, content: LINK, authorName: 'n' })],
    ['REST DM send', async x => app().post(`/messages/dm/${x.b.id}`).set(auth(x.a)).send({ content: LINK }).expect(201)],
    ['REST group send', async x => app().post(`/conversations/groups/${x.group}/messages`).set(auth(x.a)).send({ content: LINK }).expect(201)],
  ])('%s', async (_, send) => {
    const { a, b, c } = await three()
    const group = (await mkGroup(a, [b]))._id.toString()
    const [pa, pb, pc] = [await online(a), await online(b), await online(c)]
    await send({ a, b, group, sa: pa.socket })
    await settled()
    const msg = (await Message.findOne({ content: LINK }))!
    for (const p of [pa, pb]) {
      expect(p.events).toHaveLength(1)
      expect(p.events[0]).toMatchObject({ messageId: msg._id.toString(), previews: [WIRE] })
    }
    expect(pc.events).toEqual([])
  })

  it('REST channel send', async () => {
    const { owner, member, stranger, path } = await mkChannel()
    const [po, pm, ps] = [await online(owner), await online(member), await online(stranger)]
    const sent = await app().post(path).set(auth(member)).send({ content: LINK }).expect(201)
    await settled()
    for (const p of [po, pm]) {
      expect(p.events).toEqual([{ messageId: sent.body.message._id, previews: [expect.objectContaining(WIRE)] }])
    }
    expect(ps.events).toEqual([])
  })

  it.each(['socket', 'REST'])('an edit by %s', async how => {
    const { a, b } = await three()
    const [pa, pb] = [await online(a), await online(b)]
    const res = await ack(pa.socket, 'dm:send', { partnerId: b.id, content: 'words', authorName: 'n' })
    expect(res.ok).toBe(true)
    const id = (await Message.findOne({ content: 'words' }))!._id.toString()
    if (how === 'socket') await ack(pa.socket, 'message:edit', { messageId: id, content: LINK })
    else await app().patch(`/messages/${id}`).set(auth(a)).send({ content: LINK }).expect(200)
    await settled()
    for (const p of [pa, pb]) expect(p.events).toMatchObject([{ messageId: id, previews: [WIRE] }])
  })

  it('answers the sender before the link is resolved', async () => {
    const { a, b } = await three()
    const pa = await online(a)
    let answer!: (r: ResolveResult) => void
    resolve.mockImplementationOnce(() => new Promise<ResolveResult>(r => { answer = r }))
    const res = await ack(pa.socket, 'dm:send', { partnerId: b.id, content: LINK, authorName: 'n' })
    expect(res.ok).toBe(true)
    await vi.waitFor(() => expect(resolve).toHaveBeenCalled())
    expect(pa.events).toEqual([])
    const arrived = nextEvent(pa.socket, 'message:previews')
    answer(found(LINK))
    await arrived
  })

  it('pin and react start nothing', async () => {
    const { a, b } = await three()
    const pa = await online(a)
    await ack(pa.socket, 'dm:send', { partnerId: b.id, content: LINK, authorName: 'n' })
    await settled()
    const id = (await Message.findOne({ content: LINK }))!._id.toString()
    const saved = vi.fn()
    onMessageSaved(saved)
    expect((await ack(pa.socket, 'message:pin', { messageId: id, pinned: true })).ok).toBe(true)
    expect((await ack(pa.socket, 'message:react', { messageId: id, emoji: '\u{1F44D}' })).ok).toBe(true)
    expect(saved).not.toHaveBeenCalled()
  })
})

describe('Embed Links', () => {
  it('a member without it gets no preview in the channel, and still does in a DM', async () => {
    const { owner, member, sid, cid, path } = await mkChannel()
    await denyEmbeds(owner, sid, cid)
    const plain = (await app().post(path).set(auth(member)).send({ content: LINK }).expect(201)).body.message
    await service.idle()
    expect((await Message.findById(plain._id))!.previews).toHaveLength(0)
    expect(resolve).not.toHaveBeenCalled()

    await befriend(owner, member)
    const dm = (await app().post(`/messages/dm/${owner.id}`).set(auth(member)).send({ content: LINK }).expect(201)).body.message
    await service.idle()
    expect((await Message.findById(dm._id))!.previews).toHaveLength(1)
  })
})

describe('history', () => {
  const check = (body: any, list: 'messages' | 'results') => {
    const m = body[list].find((x: any) => x.content.includes(LINK))
    expect(m.previews).toMatchObject([WIRE])
    const plain = body[list].find((x: any) => !x.content.includes(LINK))
    if (plain) expect(plain.previews).toEqual([])
    expect(JSON.stringify(body)).not.toContain('previewsRemoved')
    expect(JSON.stringify(body)).not.toContain('"key"')
  }

  /** A message with two links, one removed, and a message without any. */
  const fill = async (author: TestUser, path: string) => {
    const sent = (await app().post(path).set(auth(author)).send({ content: `${LINK} ${OTHER}` }).expect(201)).body.message
    await app().post(path).set(auth(author)).send({ content: 'nothing here' }).expect(201)
    await service.idle()
    const m = (await Message.findById(sent._id))!
    await app().delete(`/messages/${sent._id}/previews/${m.previews[1].id}`).set(auth(author)).expect(200)
  }

  it('of a DM, and its search', async () => {
    const { a, b } = await three()
    await fill(a, `/messages/dm/${b.id}`)
    check((await app().get(`/messages/dm/${a.id}`).set(auth(b))).body, 'messages')
    check((await app().get(`/messages/dm/${a.id}/search?q=example`).set(auth(b)).expect(200)).body, 'results')
  })

  it('of a group', async () => {
    const { a, b } = await three()
    const path = `/conversations/groups/${(await mkGroup(a, [b]))._id}/messages`
    await fill(a, path)
    check((await app().get(path).set(auth(b))).body, 'messages')
  })

  it('of a channel', async () => {
    const { owner, member, path } = await mkChannel()
    await fill(member, path)
    check((await app().get(path).set(auth(owner))).body, 'messages')
  })

  it('an edit answered over REST carries no storage key', async () => {
    const { a, b } = await three()
    await fill(a, `/messages/dm/${b.id}`)
    const id = (await Message.findOne({ content: `${LINK} ${OTHER}` }))!._id
    const res = await app().patch(`/messages/${id}`).set(auth(a)).send({ content: `still ${LINK}` }).expect(200)
    expect(res.body.message.previews).toMatchObject([WIRE])
    expect(res.body.message).not.toHaveProperty('previewsRemoved')
    expect(JSON.stringify(res.body)).not.toContain('"key"')
  })
})

/** A channel message with its card. */
const posted = async () => {
  const c = await mkChannel()
  const msg = (await app().post(c.path).set(auth(c.member)).send({ content: LINK }).expect(201)).body.message
  await service.idle()
  const previewId = (await Message.findById(msg._id))!.previews[0].id
  return { ...c, id: msg._id as string, previewId, url: `/messages/${msg._id}/previews/${previewId}` }
}
const left = async (id: string) => (await Message.findById(id))!.previews.length

describe('a message from before link previews', () => {
  it('is told apart from one that has none', async () => {
    const author = '656565656565656565656565'
    const make = () => Message.create({ kind: 'dm', conversationId: 'old_gifs', authorId: author, authorName: 'a', content: 'https://a.example/x.gif' })
    const [old, fresh] = [await make(), await make()]
    await Message.collection.updateOne({ _id: old._id }, { $unset: { previews: '' } })
    const list = await Message.find({ _id: { $in: [old._id, fresh._id] } }).sort({ _id: 1 }).lean()
    expect((await resolveMessages(list, 'old_gifs')).map((m: any) => m.previews)).toEqual([null, []])
  })
})

describe('DELETE /messages/:messageId/previews/:previewId', () => {
  it('lets the author remove it, and tells everyone', async () => {
    const { owner, member, url, id } = await posted()
    const po = await online(owner)
    const told = nextEvent(po.socket, 'message:previews')
    const res = await app().delete(url).set(auth(member)).expect(200)
    expect(res.body).toEqual({ ok: true })
    expect(await told).toEqual({ messageId: id, previews: [] })
    expect(await left(id)).toBe(0)
    await app().delete(url).set(auth(member)).expect(404)
  })

  it('lets a moderator', async () => {
    const { sid, url, id } = await posted()
    const mod = await register()
    const role = await Role.create({
      server: sid, name: 'mods', position: 5, permissions: serializeBits(PERMISSIONS.ManageMessages),
    })
    await Server.updateOne({ _id: sid }, { $push: { members: mod.id, memberRoles: { user: mod.id, roles: [role._id] } } })
    await app().delete(url).set(auth(mod)).expect(200)
    expect(await left(id)).toBe(0)
  })

  it('refuses a plain member, a stranger and someone signed out', async () => {
    const { sid, stranger, url, id } = await posted()
    const other = await register()
    await Server.updateOne({ _id: sid }, { $push: { members: other.id } })
    await app().delete(url).set(auth(other)).expect(403)
    await app().delete(url).set(auth(stranger)).expect(404)
    await app().delete(url).expect(401)
    expect(await left(id)).toBe(1)
  })

  it.each<[string, (x: Awaited<ReturnType<typeof posted>>) => Promise<unknown>]>([
    ['left the server', x => Server.updateOne({ _id: x.sid }, { $pull: { members: x.member.id } }).exec()],
    ['lost View Channels', x => app().patch(`/servers/${x.sid}/channels/${x.cid}`).set(auth(x.owner)).send({
      overwrites: [{ id: x.member.id, type: 'member', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) }],
    }).expect(200)],
  ])('answers 404 to an author who has %s', async (_, lose) => {
    const x = await posted()
    await lose(x)
    await app().delete(x.url).set(auth(x.member)).expect(404)
    expect(await left(x.id)).toBe(1)
  })

  it('answers 404 to an author removed from the group', async () => {
    const { a, b } = await three()
    const group = await mkGroup(b, [a])
    const msg = (await app().post(`/conversations/groups/${group._id}/messages`).set(auth(a)).send({ content: LINK })).body.message
    await service.idle()
    const url = `/messages/${msg._id}/previews/${(await Message.findById(msg._id))!.previews[0].id}`
    await Conversation.updateOne({ _id: group._id }, { $pull: { members: a.id } })
    await app().delete(url).set(auth(a)).expect(404)
    expect(await left(msg._id)).toBe(1)
  })

  it('in a group only the author may', async () => {
    const { a, b, c } = await three()
    const group = await mkGroup(b, [a])
    const msg = (await app().post(`/conversations/groups/${group._id}/messages`).set(auth(a)).send({ content: LINK })).body.message
    await service.idle()
    const url = `/messages/${msg._id}/previews/${(await Message.findById(msg._id))!.previews[0].id}`
    await app().delete(url).set(auth(b)).expect(403)
    await app().delete(url).set(auth(c)).expect(404)
    await app().delete(url).set(auth(a)).expect(200)
  })

  it('answers 404 for what does not exist', async () => {
    const { member, id } = await posted()
    for (const url of [
      `/messages/${id}/previews/nope`, '/messages/not-an-id/previews/x', '/messages/000000000000000000000000/previews/x',
    ]) await app().delete(url).set(auth(member)).expect(404)
  })
})

describe('startPreviews', () => {
  const before = config.previews.mode
  const set = (m: typeof before) => { (config.previews as { mode: typeof before }).mode = m }
  afterEach(() => { set(before) })

  it.each(['on', 'known'] as const)('%s: fetches for a new message', async mode => {
    set(mode)
    const started = startPreviews()
    const { a, b } = await three()
    await app().post(`/messages/dm/${b.id}`).set(auth(a)).send({ content: 'https://youtu.be/aaaaaaaaaaa' }).expect(201)
    await started.idle()
    expect(fetchPublic).toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('stores a picture in the name of whoever posted the link', async () => {
    set('on')
    const started = startPreviews()
    const save = vi.spyOn(pictures, 'savePicture').mockResolvedValue({ key: 'abc', width: 1, height: 1 })
    const body = Buffer.from('a picture')
    vi.mocked(fetchPublic).mockResolvedValueOnce(
      { ok: true, url: 'https://a.example/p.png', type: 'image/png', charset: null, length: null, body, complete: true })
    const { a, b } = await three()
    await app().post(`/messages/dm/${b.id}`).set(auth(a)).send({ content: 'https://a.example/p.png' }).expect(201)
    await started.idle()
    expect(save).toHaveBeenCalledWith(body, a.id, expect.any(Function))
  })

  it('a member over their picture share does not leave others a card without one', async () => {
    set('on')
    const storage = config.previews.storageBytes
    config.previews.storageBytes = 10 * 1024 * 1024
    const PIXEL = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const html = Buffer.from('<head><meta property="og:title" content="A page">'
      + '<meta property="og:image" content="https://a.example/p.png"></head>')
    vi.mocked(fetchPublic).mockImplementation(async url => {
      const picture = url.endsWith('.png')
      return {
        ok: true, url, type: picture ? 'image/png' : 'text/html', charset: null, length: null,
        body: picture ? PIXEL : html, complete: true,
      }
    })
    try {
      const started = startPreviews()
      const { a, b } = await three()
      // Two of these are the whole 8 MB share.
      const half = Buffer.concat([PIXEL, Buffer.alloc(4 * 1024 * 1024 - PIXEL.length)])
      for (let i = 0; i < 2; i++) expect(await pictures.savePicture(half, a.id)).not.toBeNull()
      const sendAs = async (from: TestUser, to: TestUser) => {
        const sent = await app().post(`/messages/dm/${to.id}`).set(auth(from)).send({ content: LINK }).expect(201)
        await started.idle()
        return (await Message.findById(sent.body.message._id))!.previews
      }
      expect(await sendAs(a, b)).toMatchObject([{ title: 'A page', picture: null }])
      expect(await sendAs(b, a)).toMatchObject([{ title: 'A page', picture: { width: 1, height: 1 } }])
    } finally {
      config.previews.storageBytes = storage
      vi.mocked(fetchPublic).mockImplementation(async () => ({ ok: false, reason: 'blocked' }))
    }
  })

  const off = () => { set('off'); return startPreviews() }

  it('off: a new message costs no fetch, no database call and no event', async () => {
    const { a, b } = await three()
    const pa = await online(a)
    const started = off()
    const write = vi.spyOn(Message, 'findOneAndUpdate')
    const read = vi.spyOn(Message, 'findById')
    await Message.create({ conversationId: [a.id, b.id].sort().join('_'), kind: 'dm', authorId: a.id, authorName: 'n', content: LINK })
    await settled(started)
    expect(write).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(fetchPublic).not.toHaveBeenCalled()
    expect(pa.events).toEqual([])
  })

  /** A card made while previews were on, then the host switches them off and the author edits. */
  const editWhileOff = async (content: string) => {
    const { owner, member, id, previewId } = await posted()
    const po = await online(owner)
    const started = off()
    await app().patch(`/messages/${id}`).set(auth(member)).send({ content }).expect(200)
    await settled(started)
    expect(fetchPublic).not.toHaveBeenCalled()
    return { msg: (await Message.findById(id))!, previewId, events: po.events, id }
  }

  it('off: an edit that drops the link takes the card with it', async () => {
    const { msg, events, id } = await editWhileOff('words only')
    expect(msg.previews).toHaveLength(0)
    expect(msg.has).toEqual([])
    expect(events).toEqual([{ messageId: id, previews: [] }])
  })

  it('off: an edit that keeps the link keeps the card', async () => {
    const { msg, previewId, events } = await editWhileOff(`still ${LINK}`)
    expect(msg.previews.map(p => p.id)).toEqual([previewId])
    expect(msg.has).toEqual(['link', 'embed'])
    expect(events).toEqual([])
  })

  it('off: an edit that adds a link adds nothing', async () => {
    const { msg, previewId, events } = await editWhileOff(`${LINK} https://youtu.be/aaaaaaaaaaa`)
    expect(msg.previews.map(p => p.id)).toEqual([previewId])
    expect(events).toEqual([])
  })

  it('off: a card can still be removed', async () => {
    const { member, url, id } = await posted()
    off()
    await app().delete(url).set(auth(member)).expect(200)
    expect(await left(id)).toBe(0)
  })
})

describe('a server that cannot reach YouTube', () => {
  const YT = 'https://youtu.be/aaaaaaaaaaa'
  const before = config.previews.mode
  const set = (m: typeof before) => { (config.previews as { mode: typeof before }).mode = m }
  const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetchPublic).mockImplementation(async () => ({ ok: false, reason: 'timeout' }))
  })
  afterEach(() => {
    set(before)
    vi.mocked(fetchPublic).mockImplementation(async () => ({ ok: false, reason: 'blocked' }))
  })

  /** A person whose app answers when it is asked. */
  const poster = async (u: TestUser) => {
    const person = await online(u)
    const asked: unknown[] = []
    person.socket.on('message:previews:ask', (ask: unknown, reply: (a: unknown) => void) => {
      asked.push(ask)
      reply({ links: [{ title: 'Lanternwake', author: 'Copperhill Crew', picture: PIXEL }] })
    })
    return { ...person, asked }
  }

  const carded = {
    url: YT, title: 'Lanternwake', author: 'Copperhill Crew',
    picture: { url: expect.stringMatching(/^\/messages\/previews\/[\w-]+$/), width: 1, height: 1 },
  }

  type Way = {
    who: () => Promise<{ author: TestUser; other: TestUser; send: string; history: string }>
  }
  it.each<[string, Way]>([
    ['a DM', { who: async () => {
      const { a, b } = await three()
      return { author: a, other: b, send: `/messages/dm/${b.id}`, history: `/messages/dm/${a.id}` }
    } }],
    ['a group', { who: async () => {
      const { a, b } = await three()
      const path = `/conversations/groups/${(await mkGroup(a, [b]))._id}/messages`
      return { author: a, other: b, send: path, history: path }
    } }],
    ['a channel', { who: async () => {
      const { owner, member, path } = await mkChannel()
      return { author: member, other: owner, send: path, history: path }
    } }],
  ])('%s: the author’s app is asked and both get the card', async (_, way) => {
    set('on')
    const started = startPreviews()
    const { author, other, send, history } = await way.who()
    const [pa, pb] = [await poster(author), await poster(other)]
    const sent = await app().post(send).set(auth(author)).send({ content: YT }).expect(201)
    await settled(started)
    const id = sent.body.message._id
    expect(pa.asked).toEqual([{ messageId: id, links: [{ videoId: 'aaaaaaaaaaa', listId: null }] }])
    expect(pb.asked).toEqual([])
    for (const p of [pa, pb]) {
      expect(p.events).toEqual([{ messageId: id, previews: [expect.objectContaining(carded)] }])
    }
    const body = (await app().get(history).set(auth(other)).expect(200)).body
    expect(body.messages.find((m: any) => m._id === id).previews).toMatchObject([carded])
  })

  it.each([['off', 0], ['known', 1]] as const)('%s: asked %d times', async (mode, times) => {
    set(mode)
    const started = startPreviews()
    const { a, b } = await three()
    const pa = await poster(a)
    await app().post(`/messages/dm/${b.id}`).set(auth(a)).send({ content: YT }).expect(201)
    await settled(started)
    expect(pa.asked).toHaveLength(times)
    expect((await Message.findOne({ content: YT }))!.previews).toHaveLength(times)
  })
})
