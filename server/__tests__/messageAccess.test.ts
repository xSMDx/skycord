import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import {
  app, connectDb, disconnectDb, resetDb, register, befriend, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Message } from '../models/Message'
import { Role } from '../models/Role'
import { PERMISSIONS, serializeBits } from '../permissions'

/**
 * One rule for acting on a message, over the socket and over HTTP: you must
 * still be able to open the conversation it is in. Having written it is not
 * enough on its own.
 */

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => { await connectDb(); sockets = await withSocketServer() })
afterAll(async () => { await sockets.close(); await disconnectDb() })
beforeEach(async () => { open.splice(0).forEach(s => s.disconnect()); await resetDb() })

const connect = async (u: TestUser) => {
  const s = await connectSocket(sockets.url, u.token)
  open.push(s)
  return s
}
const ack = (socket: ClientSocket, event: string, payload: unknown): Promise<{ ok: boolean; error?: string }> =>
  new Promise(resolve => socket.emit(event, payload, resolve))

/** A server with one plain member who has posted one message, and the owner another. */
const seed = async () => {
  const owner = await register()
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name: 'MA' })).body
  const text = channels.find((c: any) => c.type === 'text')
  const member = await register()
  await Server.updateOne({ _id: server.id }, { $push: { members: member.id } })
  const post = async (u: TestUser, content: string): Promise<string> =>
    (await app().post(`/servers/${server.id}/channels/${text.id}/messages`)
      .set(auth(u)).send({ content })).body.message._id
  return { owner, member, server, text, mine: await post(member, 'mine'), theirs: await post(owner, 'theirs') }
}
type Seed = Awaited<ReturnType<typeof seed>>

/** Deny `bits` to @everyone on the text channel. */
const denyOnText = async ({ owner, server, text }: Seed, bits: bigint) => {
  const everyone = (await app().get(`/servers/${server.id}/roles`).set(auth(owner))).body.roles
    .find((r: any) => r.isEveryone)
  const res = await app().patch(`/servers/${server.id}/channels/${text.id}`).set(auth(owner)).send({
    overwrites: [{ id: everyone.id, type: 'role', allow: '0', deny: serializeBits(bits) }],
  })
  expect(res.status).toBe(200)
}

const giveManageMessages = async ({ server, member }: Seed) => {
  const role = await Role.create({
    server: server.id, name: 'mod', position: 5,
    permissions: serializeBits(PERMISSIONS.ManageMessages),
  })
  await Server.updateOne(
    { _id: server.id }, { $push: { memberRoles: { user: member.id, roles: [role._id] } } },
  )
}

const stored = (id: string) => Message.findById(id).lean()

const socketEdit = (s: ClientSocket, id: string) => ack(s, 'message:edit', { messageId: id, content: 'changed' })
const socketDelete = (s: ClientSocket, id: string) => ack(s, 'message:delete', { messageId: id })
const restEdit = (u: TestUser, id: string) => app().patch(`/messages/${id}`).set(auth(u)).send({ content: 'changed' })
const restDelete = (u: TestUser, id: string) => app().delete(`/messages/${id}`).set(auth(u))

describe('a channel the person can no longer see', () => {
  const hidden = async () => {
    const s = await seed()
    await denyOnText(s, PERMISSIONS.ViewChannels)
    return s
  }

  it('their own message cannot be edited, over either path', async () => {
    const s = await hidden()
    const sock = await connect(s.member)
    expect((await socketEdit(sock, s.mine)).ok).toBe(false)
    expect((await restEdit(s.member, s.mine)).status).toBe(403)
    expect((await stored(s.mine))!.content).toBe('mine')
  })

  it('their own message cannot be deleted, over either path', async () => {
    const s = await hidden()
    const sock = await connect(s.member)
    expect((await socketDelete(sock, s.mine)).ok).toBe(false)
    expect((await restDelete(s.member, s.mine)).status).toBe(403)
    expect(await stored(s.mine)).not.toBeNull()
  })

  it('a message cannot be reacted to', async () => {
    const s = await hidden()
    const sock = await connect(s.member)
    expect((await ack(sock, 'message:react', { messageId: s.theirs, emoji: '👍' })).ok).toBe(false)
    expect((await stored(s.theirs))!.reactions).toHaveLength(0)
  })

  it('Manage Messages pins and deletes nothing there', async () => {
    const s = await hidden()
    await giveManageMessages(s)
    const sock = await connect(s.member)
    expect((await ack(sock, 'message:pin', { messageId: s.theirs, pinned: true })).ok).toBe(false)
    expect((await socketDelete(sock, s.theirs)).ok).toBe(false)
    expect((await stored(s.theirs))!.pinned).toBeFalsy()
  })
})

describe('a read-only channel', () => {
  it('takes no edits, and still lets people remove their own words', async () => {
    const s = await seed()
    await denyOnText(s, PERMISSIONS.SendMessages)
    const sock = await connect(s.member)

    expect((await socketEdit(sock, s.mine)).ok).toBe(false)
    expect((await restEdit(s.member, s.mine)).status).toBe(403)
    expect((await stored(s.mine))!.content).toBe('mine')

    expect((await socketDelete(sock, s.mine)).ok).toBe(true)
    expect(await stored(s.mine)).toBeNull()
  })
})

describe('somebody no longer in the server', () => {
  it('cannot edit or delete what they left behind', async () => {
    const s = await seed()
    const sock = await connect(s.member)
    expect((await app().delete(`/servers/${s.server.id}/members/${s.member.id}`).set(auth(s.owner))).status).toBe(200)

    expect((await socketEdit(sock, s.mine)).ok).toBe(false)
    expect((await socketDelete(sock, s.mine)).ok).toBe(false)
    expect((await restEdit(s.member, s.mine)).status).toBe(403)
    expect((await restDelete(s.member, s.mine)).status).toBe(403)
    expect((await stored(s.mine))!.content).toBe('mine')
  })
})

describe('somebody who left a group', () => {
  it('cannot edit or delete what they left behind', async () => {
    const a = await register(), b = await register(), c = await register()
    await befriend(a, b); await befriend(a, c)
    const group = (await app().post('/conversations/groups').set(auth(a)).send({ memberIds: [b.id, c.id] })).body
    const groupId = group.conversation?.id ?? group.group?.id ?? group.id
    const sent = (await app().post(`/conversations/groups/${groupId}/messages`)
      .set(auth(b)).send({ content: 'mine' })).body.message
    expect((await app().post(`/conversations/groups/${groupId}/leave`).set(auth(b))).status).toBe(200)

    const sock = await connect(b)
    expect((await socketEdit(sock, sent._id)).ok).toBe(false)
    expect((await socketDelete(sock, sent._id)).ok).toBe(false)
    expect((await restEdit(b, sent._id)).status).toBe(403)
    expect((await restDelete(b, sent._id)).status).toBe(403)
    expect((await stored(sent._id))!.content).toBe('mine')
  })
})

describe('with access, nothing changes', () => {
  it('a member edits, reacts and deletes as before', async () => {
    const s = await seed()
    const sock = await connect(s.member)
    expect((await socketEdit(sock, s.mine)).ok).toBe(true)
    expect((await restEdit(s.member, s.mine)).status).toBe(200)
    expect((await ack(sock, 'message:react', { messageId: s.theirs, emoji: '👍' })).ok).toBe(true)
    expect((await restDelete(s.member, s.mine)).status).toBe(200)
  })

  it('the author of a direct message still edits and deletes it', async () => {
    const a = await register(), b = await register()
    await befriend(a, b)
    const sent = (await app().post(`/messages/dm/${b.id}`).set(auth(a)).send({ content: 'hi' })).body.message
    expect((await restEdit(a, sent._id)).status).toBe(200)
    expect((await restDelete(a, sent._id)).status).toBe(200)
  })
})
