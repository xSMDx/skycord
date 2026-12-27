/**
 * Messages saved before link previews existed have no `previews` field. The app
 * is told so with `null`, and then shows a lone GIF link as it always did. That
 * answer has to hold on every way of reading, and survive a pin or a reaction.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import { app, auth, befriend, connectDb, connectSocket, disconnectDb, register, resetDb, withSocketServer } from './helpers'
import type { TestUser } from './helpers'
import { Conversation } from '../models/Conversation'
import { Message } from '../models/Message'

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(resetDb)
afterEach(() => { open.splice(0).forEach(s => s.disconnect()) })

const GIF = 'https://pics.example/old.gif'

const make = async () => {
  const a = await register(), b = await register()
  await befriend(a, b)
  const group = (await Conversation.create({ type: 'group', owner: a.id, members: [a.id, b.id], lastMessageAt: new Date() }))._id.toString()
  const { server, channels } = (await app().post('/servers').set(auth(a)).send({ name: 'Old' })).body
  const cid = channels.find((c: any) => c.type === 'text').id as string
  return { a, b, group, sid: server.id as string, cid }
}
type Made = Awaited<ReturnType<typeof make>>

const places: [string, (x: Made) => { send: string; read: string; search: string }][] = [
  ['a direct chat', x => ({ send: `/messages/dm/${x.b.id}`, read: `/messages/dm/${x.b.id}`, search: `/messages/dm/${x.b.id}/search` })],
  ['a group', x => {
    const at = `/conversations/groups/${x.group}`
    return { send: `${at}/messages`, read: `${at}/messages`, search: `${at}/search` }
  }],
  ['a channel', x => {
    const at = `/servers/${x.sid}/channels/${x.cid}/messages`
    return { send: at, read: at, search: `/servers/${x.sid}/search` }
  }],
]

const post = async (u: TestUser, path: string, content: string) =>
  (await app().post(path).set(auth(u)).send({ content }).expect(201)).body.message._id as string

const asOld = (id: string) => Message.collection.updateOne({ _id: new (Message.base.Types.ObjectId)(id) }, { $unset: { previews: '' } })

const readOne = async (u: TestUser, path: string, id: string) =>
  (await app().get(path).set(auth(u)).expect(200)).body.messages.find((m: any) => m._id === id)

describe.each(places)('in %s', (_, at) => {
  it('history tells a new message from an old one', async () => {
    const x = await make(), p = at(x)
    const fresh = await post(x.a, p.send, GIF), old = await post(x.a, p.send, GIF)
    await asOld(old)
    expect((await readOne(x.a, p.read, fresh)).previews).toEqual([])
    expect((await readOne(x.a, p.read, old)).previews).toBeNull()
  })

  it('search does too', async () => {
    const x = await make(), p = at(x)
    const fresh = await post(x.a, p.send, `wombat ${GIF}`), old = await post(x.a, p.send, `wombat ${GIF}`)
    await asOld(old)
    const { results } = (await app().get(`${p.search}?q=wombat`).set(auth(x.a)).expect(200)).body
    const by = (id: string) => results.find((m: any) => m._id === id)
    expect(by(fresh).previews).toEqual([])
    expect(by(old).previews).toBeNull()
  })

  it.each<[string, (id: string) => object]>([
    ['message:pin', id => ({ messageId: id, pinned: true })],
    ['message:react', id => ({ messageId: id, emoji: '👍' })],
  ])('%s leaves an old message old', async (event, payload) => {
    const x = await make(), p = at(x)
    const old = await post(x.a, p.send, GIF)
    await asOld(old)
    const socket = await connectSocket(sockets.url, x.a.token); open.push(socket)
    const answer = await new Promise<any>(done => socket.emit(event, payload(old), done))
    expect(answer?.ok ?? answer?.success ?? !answer?.error).toBeTruthy()
    const after = await readOne(x.a, p.read, old)
    expect(event === 'message:pin' ? after.pinned : after.reactions.length).toBeTruthy()
    expect(after.previews).toBeNull()
  })
})
