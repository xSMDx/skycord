import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket as ClientSocket } from 'socket.io-client'
import { TrackSource, TrackType } from 'livekit-server-sdk'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
  withSocketServer, connectSocket, type TestUser,
} from './helpers'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { PERMISSIONS, serializeBits } from '../permissions'
import {
  voiceRoomOfUser, cancelAllCallEnds, setRosterProbe, sweepCallRosters,
} from '../sockets/chatSocket'

/**
 * Access rules hold for as long as a call is running, not only when it starts:
 * whoever may no longer be in a voice channel is told and removed, and whoever
 * stays publishes only what their roles now allow.
 *
 * The media server is faked: every admin call is recorded, and `tracks` is what
 * it answers for a participant.
 */
const lk = vi.hoisted(() => ({
  remove: vi.fn(async (_room: string, _identity: string) => undefined),
  update: vi.fn(async (_room: string, _identity: string, _options: any) => undefined),
  mute: vi.fn(async (_room: string, _identity: string, _sid: string, _muted: boolean) => undefined),
  tracks: [] as { sid: string; type: number; source: number }[],
  /** What the media server says one participant, or the room, may publish now. */
  permission: undefined as object | undefined,
  participants: [] as { identity: string; permission?: object }[],
}))
vi.mock('livekit-server-sdk', async (orig) => ({
  ...(await orig<typeof import('livekit-server-sdk')>()),
  RoomServiceClient: class {
    removeParticipant = lk.remove
    updateParticipant = lk.update
    mutePublishedTrack = lk.mute
    getParticipant = async () => ({ tracks: lk.tracks, permission: lk.permission })
    listParticipants = async () => lk.participants
  },
}))

// The tests sweep by hand, so nothing sweeps behind their backs.
process.env.CALL_ROSTER_SWEEP_MS = '0'

/** Who the faked roster lists, per room. Absent: an empty room. */
const roster = new Map<string, string[] | null>()

let sockets: { url: string; close: () => Promise<void> }
const open: ClientSocket[] = []

beforeAll(async () => {
  await connectDb()
  sockets = await withSocketServer()
  setRosterProbe(async room => (roster.has(room) ? roster.get(room)! : []))
})
afterAll(async () => { setRosterProbe(null); await sockets.close(); await disconnectDb() })
beforeEach(async () => {
  open.splice(0).forEach(s => s.disconnect())
  await new Promise(r => setTimeout(r, 50))
  cancelAllCallEnds()
  lk.remove.mockClear(); lk.update.mockClear(); lk.mute.mockClear()
  lk.tracks = []
  lk.permission = undefined
  lk.participants = []
  roster.clear()
  await resetDb()
})

/** Waits for `check` rather than a fixed time: enforcement runs after the reply. */
const eventually = async (check: () => void, ms = 3000) => {
  const until = Date.now() + ms
  for (;;) {
    try { check(); return } catch (err) {
      if (Date.now() > until) throw err
      await new Promise(r => setTimeout(r, 30))
    }
  }
}
const settle = (ms = 400) => new Promise(r => setTimeout(r, ms))

const mkRole = async (owner: TestUser, sid: string, name: string, bits = 0n) =>
  (await app().post(`/servers/${sid}/roles`).set(auth(owner))
    .send({ name, permissions: serializeBits(bits) })).body.role
const setRoles = (owner: TestUser, sid: string, uid: string, roleIds: string[]) =>
  app().put(`/servers/${sid}/members/${uid}/roles`).set(auth(owner)).send({ roles: roleIds })
const everyoneRole = async (owner: TestUser, sid: string) =>
  (await app().get(`/servers/${sid}/roles`).set(auth(owner))).body.roles.find((r: any) => r.isEveryone)
const patchChannel = (owner: TestUser, sid: string, cid: string, body: object) =>
  app().patch(`/servers/${sid}/channels/${cid}`).set(auth(owner)).send(body)

/** A server, its voice channel, and a member seated in it over a real socket. */
const seed = async () => {
  const owner = await register()
  const { server, channels } = (await app().post('/servers').set(auth(owner)).send({ name: 'CA' })).body
  const voice = channels.find((c: any) => c.type === 'voice')
  const member = await register()
  await Server.updateOne({ _id: server.id }, { $push: { members: member.id } })
  const everyone = await everyoneRole(owner, server.id)
  return { owner, member, server, voice, everyone, room: `voice:${voice.id}` }
}
type Seed = Awaited<ReturnType<typeof seed>>

const join = async (u: TestUser, voiceId: string) => {
  const sock = await connectSocket(sockets.url, u.token)
  open.push(sock)
  const told: any[] = []
  sock.on('voice:disconnected', p => told.push(p))
  sock.emit('call:join', { conversationId: voiceId, kind: 'channel' })
  await eventually(() => expect(voiceRoomOfUser(u.id)).toBe(`voice:${voiceId}`))
  return { sock, told }
}

const removed = (s: Seed, told: any[]) => eventually(() => {
  expect(lk.remove).toHaveBeenCalledWith(s.room, s.member.id)
  expect(voiceRoomOfUser(s.member.id)).toBeNull()
  expect(told).toContainEqual({ serverId: s.server.id, userId: s.member.id, channelId: s.voice.id })
})

/** Overwrites that hide the channel from everyone but holders of `roleId`. */
const onlyFor = (s: Seed, roleId: string) => [
  { id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) },
  { id: roleId, type: 'role', allow: serializeBits(PERMISSIONS.ViewChannels), deny: '0' },
]

describe('losing access to a voice channel removes you from the call', () => {
  it('when the role that let you in is taken away', async () => {
    const s = await seed()
    const staff = await mkRole(s.owner, s.server.id, 'staff')
    await setRoles(s.owner, s.server.id, s.member.id, [staff.id])
    await patchChannel(s.owner, s.server.id, s.voice.id, { overwrites: onlyFor(s, staff.id) })
    const { told } = await join(s.member, s.voice.id)

    expect((await setRoles(s.owner, s.server.id, s.member.id, [])).status).toBe(200)
    await removed(s, told)
  })

  it('when a role loses the permission', async () => {
    const s = await seed()
    const { told } = await join(s.member, s.voice.id)

    const res = await app().patch(`/servers/${s.server.id}/roles/${s.everyone.id}`).set(auth(s.owner))
      .send({ permissions: serializeBits(PERMISSIONS.ViewChannels) })
    expect(res.status).toBe(200)
    await removed(s, told)
  })

  it('when the role is deleted', async () => {
    const s = await seed()
    const staff = await mkRole(s.owner, s.server.id, 'staff')
    await setRoles(s.owner, s.server.id, s.member.id, [staff.id])
    await patchChannel(s.owner, s.server.id, s.voice.id, { overwrites: onlyFor(s, staff.id) })
    const { told } = await join(s.member, s.voice.id)

    expect((await app().delete(`/servers/${s.server.id}/roles/${staff.id}`).set(auth(s.owner))).status).toBe(200)
    await removed(s, told)
  })

  it('when the channel is changed to deny Connect', async () => {
    const s = await seed()
    const { told } = await join(s.member, s.voice.id)

    await patchChannel(s.owner, s.server.id, s.voice.id, {
      overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.Connect) }],
    })
    await removed(s, told)
  })

  it('when its category is made private', async () => {
    const s = await seed()
    const cat = (await app().post(`/servers/${s.server.id}/categories`).set(auth(s.owner)).send({ name: 'c' })).body.category
    await patchChannel(s.owner, s.server.id, s.voice.id, { category: cat.id })
    const { told } = await join(s.member, s.voice.id)

    const res = await app().patch(`/servers/${s.server.id}/categories/${cat.id}`).set(auth(s.owner)).send({
      overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) }],
    })
    expect(res.status).toBe(200)
    await removed(s, told)
  })

  it('when the channel is moved into a private category', async () => {
    const s = await seed()
    const cat = (await app().post(`/servers/${s.server.id}/categories`).set(auth(s.owner)).send({ name: 'c' })).body.category
    await app().patch(`/servers/${s.server.id}/categories/${cat.id}`).set(auth(s.owner)).send({
      overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.ViewChannels) }],
    })
    const { told } = await join(s.member, s.voice.id)

    expect((await patchChannel(s.owner, s.server.id, s.voice.id, { category: cat.id })).status).toBe(200)
    await removed(s, told)
  })
})

describe('the people a change does not touch stay where they are', () => {
  const lockOut = (s: Seed) => patchChannel(s.owner, s.server.id, s.voice.id, {
    overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.Connect) }],
  })

  it('the owner and an administrator', async () => {
    const s = await seed()
    const admin = await mkRole(s.owner, s.server.id, 'admin', PERMISSIONS.Administrator)
    await setRoles(s.owner, s.server.id, s.member.id, [admin.id])
    await join(s.owner, s.voice.id)
    await join(s.member, s.voice.id)

    await lockOut(s)
    await settle()
    expect(lk.remove).not.toHaveBeenCalled()
    expect(voiceRoomOfUser(s.owner.id)).toBe(s.room)
    expect(voiceRoomOfUser(s.member.id)).toBe(s.room)
  })

  it('somebody in another server’s call', async () => {
    const s = await seed()
    const other = await seed()
    await join(other.member, other.voice.id)

    await lockOut(s)
    await settle()
    expect(lk.remove).not.toHaveBeenCalled()
    expect(lk.update).not.toHaveBeenCalled()
    expect(voiceRoomOfUser(other.member.id)).toBe(other.room)
  })
})

describe('Speak and Video apply to the running call', () => {
  const deny = (s: Seed, bits: bigint) => patchChannel(s.owner, s.server.id, s.voice.id, {
    overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(bits) }],
  })
  const tracks = () => [
    { sid: 'mic', type: TrackType.AUDIO, source: TrackSource.MICROPHONE },
    { sid: 'share-audio', type: TrackType.AUDIO, source: TrackSource.SCREEN_SHARE_AUDIO },
    { sid: 'cam', type: TrackType.VIDEO, source: TrackSource.CAMERA },
  ]
  const lastGrant = () => lk.update.mock.calls.at(-1)![2].permission

  it('losing Speak silences the microphone and leaves screen-share audio', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)
    lk.tracks = tracks()

    await deny(s, PERMISSIONS.Speak)
    await eventually(() => expect(lk.update).toHaveBeenCalled())
    expect(lastGrant().canPublishSources).not.toContain(TrackSource.MICROPHONE)
    expect(lastGrant().canPublishSources).toContain(TrackSource.SCREEN_SHARE_AUDIO)
    expect(lk.mute.mock.calls.map(c => c[2])).toEqual(['mic'])
    expect(lk.remove).not.toHaveBeenCalled()
  })

  it('losing Video leaves only the microphone', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)

    await deny(s, PERMISSIONS.Video)
    await eventually(() => expect(lk.update).toHaveBeenCalled())
    expect(lastGrant().canPublishSources).toEqual([TrackSource.MICROPHONE])
  })

  it('a server mute already imposed survives an unrelated change', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)
    await app().patch(`/servers/${s.server.id}/members/${s.member.id}/voice`).set(auth(s.owner)).send({ mute: true })
    lk.update.mockClear()

    await deny(s, PERMISSIONS.Video)
    await eventually(() => expect(lk.update).toHaveBeenCalled())
    expect(lastGrant().canPublish).toBe(false)
  })
})

describe('a channel or a server that is deleted takes its call with it', () => {
  it('deleting the voice channel removes the people in it', async () => {
    const s = await seed()
    const { told } = await join(s.member, s.voice.id)

    expect((await app().delete(`/servers/${s.server.id}/channels/${s.voice.id}`).set(auth(s.owner))).status).toBe(200)
    await removed(s, told)
  })

  it('deleting the server removes them too', async () => {
    const s = await seed()
    const { told } = await join(s.member, s.voice.id)

    expect((await app().delete(`/servers/${s.server.id}`).set(auth(s.owner))).status).toBe(200)
    await removed(s, told)
  })
})

describe('the roster sweep removes whoever should not be in a voice room', () => {
  /** Somebody else is seated, so the sweep has a reason to look at the room. */
  const occupied = async () => {
    const s = await seed()
    await join(s.owner, s.voice.id)
    return s
  }
  const sweep = async (s: Seed, ids: string[]) => {
    lk.remove.mockClear()
    roster.set(s.room, [s.owner.id, ...ids])
    await sweepCallRosters()
  }
  const lockOut = (s: Seed) => patchChannel(s.owner, s.server.id, s.voice.id, {
    overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.Connect) }],
  })

  it('somebody who reconnected on a token they still held', async () => {
    const s = await occupied()
    await lockOut(s)
    await sweep(s, [s.member.id])
    expect(lk.remove).toHaveBeenCalledWith(s.room, s.member.id)
    expect(voiceRoomOfUser(s.member.id)).toBeNull()
  })

  it('somebody who is no longer in the server', async () => {
    const s = await occupied()
    await app().delete(`/servers/${s.server.id}/members/${s.member.id}`).set(auth(s.owner))
    await sweep(s, [s.member.id])
    expect(lk.remove).toHaveBeenCalledWith(s.room, s.member.id)
  })

  it('leaves alone the music service and people who may be there', async () => {
    const s = await occupied()
    await sweep(s, [s.member.id, 'svc:music'])
    expect(lk.remove).not.toHaveBeenCalled()
    expect(voiceRoomOfUser(s.member.id)).toBe(s.room)
  })

  it('removes nobody when it cannot work out who may be there', async () => {
    const s = await occupied()
    const broken = vi.spyOn(Channel, 'findById').mockImplementation(() => { throw new Error('database away') })
    try { await sweep(s, [s.member.id]) } finally { broken.mockRestore() }
    expect(lk.remove).not.toHaveBeenCalled()
    expect(voiceRoomOfUser(s.owner.id)).toBe(s.room)
  })
})

describe('the voice token', () => {
  it('lasts ten minutes: the media server never forgets one', async () => {
    const s = await seed()
    const res = await app().post('/voice/token').set(auth(s.member))
      .send({ conversationId: s.voice.id, kind: 'channel' })
    expect(res.status).toBe(200)
    const claims = JSON.parse(Buffer.from(res.body.token.split('.')[1], 'base64url').toString())
    expect(claims.exp - claims.nbf).toBe(600)
  })
})

/** A live permission that lets everything through. */
const WIDE_OPEN = { canPublish: true, canSubscribe: true, canPublishSources: [] as number[] }

describe('what somebody may publish is corrected, and only when it differs', () => {
  const denySpeak = (s: Seed) => patchChannel(s.owner, s.server.id, s.voice.id, {
    overwrites: [{ id: s.everyone.id, type: 'role', allow: '0', deny: serializeBits(PERMISSIONS.Speak) }],
  })
  const listed = (s: Seed, permission: object) => {
    roster.set(s.room, [s.member.id])
    lk.participants = [{ identity: s.member.id, permission }]
  }

  // Lost Speak while still connecting, or came back on an older token.
  it('the sweep narrows somebody publishing more than they may', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)
    await denySpeak(s)
    await eventually(() => expect(lk.update).toHaveBeenCalled())
    lk.update.mockClear()

    listed(s, WIDE_OPEN)
    lk.permission = WIDE_OPEN
    await sweepCallRosters()
    expect(lk.update).toHaveBeenCalledTimes(1)
    expect(lk.update.mock.calls[0][2].permission.canPublishSources).not.toContain(TrackSource.MICROPHONE)
  })

  it('the sweep leaves a permission that already matches alone', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)
    listed(s, WIDE_OPEN)
    await sweepCallRosters()
    expect(lk.update).not.toHaveBeenCalled()
    expect(lk.mute).not.toHaveBeenCalled()
  })

  it('a change that alters nothing for them touches nobody', async () => {
    const s = await seed()
    await join(s.member, s.voice.id)
    lk.permission = WIDE_OPEN

    const res = await app().post(`/servers/${s.server.id}/channels`).set(auth(s.owner))
      .send({ name: 'more', type: 'text' })
    expect(res.status).toBe(201)
    await settle()
    expect(lk.update).not.toHaveBeenCalled()
    expect(lk.remove).not.toHaveBeenCalled()
  })
})
