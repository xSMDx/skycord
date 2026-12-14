import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import {
  app, connectDb, disconnectDb, resetDb, register, auth,
} from './helpers'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Role } from '../models/Role'
import { PERMISSIONS, ALL_PERMISSIONS, has, serializeBits } from '../permissions'
import { DEFAULT_MUSIC_SETTINGS } from '../sockets/musicRules'
import {
  parseMusicSettings, loadMusicSettings, peekMusicSettings, applyMusicSettings, dropMusicSettings,
} from '../utils/musicSettings'
import { hasManageMusic } from '../utils/musicAccess'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)
afterEach(() => { vi.useRealTimers() })

const caps = { queuePerChannel: 25 }
const D = DEFAULT_MUSIC_SETTINGS

describe('parseMusicSettings', () => {
  it('defaults when a server has no music settings', async () => {
    const owner = await register()
    const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'M' })).body.server.id
    const res = await app().get(`/servers/${sid}`).set(auth(owner))
    expect(res.body.server.music).toEqual(D)
  })

  it('merges a partial update', () => {
    const r = parseMusicSettings({ perPerson: 5 }, D, caps)
    expect(r).toEqual({ ok: true, value: { ...D, perPerson: 5 } })
  })

  it('refuses out-of-range songs per person', () => {
    for (const bad of [0, 51, 2.5, '7']) {
      expect(parseMusicSettings({ perPerson: bad }, D, caps))
        .toEqual({ ok: false, reason: 'Songs per person must be between 1 and 50.' })
    }
    const r = parseMusicSettings({ perPerson: 40 }, D, caps)
    expect(r).toMatchObject({ ok: true, value: { perPerson: 25 } })
  })

  it('refuses an unknown control value', () => {
    expect(parseMusicSettings({ control: 'everyone' }, D, caps))
      .toEqual({ ok: false, reason: 'Choose who can change a channel.' })
  })

  it('refuses non-objects and non-boolean flags, ignores unknown keys', () => {
    expect(parseMusicSettings('x', D, caps)).toEqual({ ok: false, reason: 'Those music settings are not valid.' })
    expect(parseMusicSettings([], D, caps)).toMatchObject({ ok: false })
    expect(parseMusicSettings({ voteSkip: 'yes' }, D, caps)).toMatchObject({ ok: false })
    expect(parseMusicSettings({ bogus: 1 }, D, caps)).toEqual({ ok: true, value: D })
  })
})

describe('PATCH /servers/:sid with music', () => {
  it('needs Manage Server', async () => {
    const owner = await register()
    const member = await register()
    const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'M' })).body.server.id
    await Server.updateOne({ _id: sid }, { $push: { members: member.id } })

    const denied = await app().patch(`/servers/${sid}`).set(auth(member)).send({ music: { perPerson: 5 } })
    expect(denied.status).toBe(403)

    const ok = await app().patch(`/servers/${sid}`).set(auth(owner)).send({ music: { perPerson: 5 } })
    expect(ok.status).toBe(200)
    expect(ok.body.server.music.perPerson).toBe(5)
    expect(ok.body.server.music.control).toBe('listeners')

    const bad = await app().patch(`/servers/${sid}`).set(auth(owner)).send({ music: { perPerson: 0 } })
    expect(bad.status).toBe(400)
    expect(bad.body.message).toBe('Songs per person must be between 1 and 50.')
    expect((await Server.findById(sid))!.music!.perPerson).toBe(5)
  })
})

describe('Manage music permission', () => {
  it('is bit 31 and Administrator implies it', () => {
    expect(PERMISSIONS.ManageMusic).toBe(1n << 31n)
    expect(has(ALL_PERMISSIONS, 'ManageMusic')).toBe(true)
  })

  it('hasManageMusic follows roles in a voice room and is false elsewhere', async () => {
    const owner = await register()
    const member = await register()
    const stranger = await register()
    const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'M' })).body.server.id
    await Server.updateOne({ _id: sid }, { $push: { members: member.id } })
    const chan = await Channel.create({ server: sid, name: 'Chill', type: 'voice', position: 0 })
    const room = `voice:${chan._id}`

    expect(await hasManageMusic(room, owner.id)).toBe(true)
    expect(await hasManageMusic(room, member.id)).toBe(false)
    expect(await hasManageMusic(room, stranger.id)).toBe(false)

    const role = await Role.create({
      server: sid, name: 'DJ', position: 5, permissions: serializeBits(PERMISSIONS.ManageMusic),
    })
    await Server.updateOne({ _id: sid }, { $push: { memberRoles: { user: member.id, roles: [role._id] } } })
    expect(await hasManageMusic(room, member.id)).toBe(true)

    expect(await hasManageMusic(`voice:${'0'.repeat(24)}`, owner.id)).toBe(false)
    expect(await hasManageMusic('voice:nope', owner.id)).toBe(false)
  })

  it('hasManageMusic is false in DM and group calls', async () => {
    const u = await register()
    expect(await hasManageMusic(`group:${'a'.repeat(24)}`, u.id)).toBe(false)
    expect(await hasManageMusic(`dm:${u.id}_${'b'.repeat(24)}`, u.id)).toBe(false)
  })
})

describe('music settings cache', () => {
  const mk = async (music?: object) => {
    const owner = await register()
    const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'M' })).body.server.id
    if (music) await Server.updateOne({ _id: sid }, { $set: { music } })
    const chan = await Channel.create({ server: sid, name: 'Chill', type: 'voice', position: 0 })
    return { sid: String(sid), room: `voice:${chan._id}` }
  }

  it('a saved setting still applies long after it was loaded', async () => {
    const { room } = await mk({ control: 'call' })
    vi.useFakeTimers()
    expect((await loadMusicSettings(room)).control).toBe('call')
    vi.advanceTimersByTime(10 * 60_000)
    expect(peekMusicSettings(room).control).toBe('call')
    dropMusicSettings(room)
  })

  it('returns defaults for unloaded, unknown and DM rooms', async () => {
    expect(peekMusicSettings('voice:never')).toEqual(D)
    expect(await loadMusicSettings(`voice:${'0'.repeat(24)}`)).toEqual(D)
    expect(await loadMusicSettings('group:abc')).toEqual(D)
  })

  it('applying settings updates every cached room of that server and no other', async () => {
    const a = await mk({ perPerson: 3 })
    const b = await mk({ perPerson: 4 })
    const a2 = await Channel.create({ server: a.sid, name: 'Two', type: 'voice', position: 1 })
    const a2room = `voice:${a2._id}`
    await loadMusicSettings(a.room); await loadMusicSettings(a2room); await loadMusicSettings(b.room)

    const rooms = applyMusicSettings(a.sid, { ...D, perPerson: 9 })
    expect(rooms.sort()).toEqual([a.room, a2room].sort())
    expect(peekMusicSettings(a.room).perPerson).toBe(9)
    expect(peekMusicSettings(a2room).perPerson).toBe(9)
    expect(peekMusicSettings(b.room).perPerson).toBe(4)

    dropMusicSettings(a.room)
    expect(peekMusicSettings(a.room)).toEqual(D)
    expect(applyMusicSettings(a.sid, D)).toEqual([a2room])
  })
})
