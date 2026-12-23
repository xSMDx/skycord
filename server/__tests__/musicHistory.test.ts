import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { Types } from 'mongoose'
import { app, connectDb, disconnectDb, resetDb, register, auth } from './helpers'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Role } from '../models/Role'
import { MusicHistory } from '../models/MusicHistory'
import { recordPlayed } from '../utils/musicHistory'
import { PERMISSIONS } from '../permissions'
import type { Track } from '../sockets/musicState'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)

const adder = new Types.ObjectId().toString()
const lib = (n: number): Track => ({
  kind: 'library', trackId: `t${n}`, title: `Song ${n}`, artist: 'Band', durationSec: 100 + n, cover: null,
  entryId: `e${n}`, addedBy: adder, addedAt: 0, pinned: false,
})
const link = (url: string): Track => ({
  kind: 'link', url, entryId: 'L', addedBy: adder, addedAt: 0, pinned: false,
})

const catalog = (id: string, durationSec: number | null = 200): Track => ({
  kind: 'catalog', id, title: `Song ${id}`, artist: 'Ebi', durationSec, hasCover: true,
  data: 'https://cdn.example.test/raw?k=opaque-token',
  entryId: `e-${id}`, addedBy: adder, addedAt: 0, pinned: false,
})

const mk = async () => {
  const owner = await register()
  const sid = (await app().post('/servers').set(auth(owner)).send({ name: 'H' })).body.server.id
  const chan = await Channel.create({ server: sid, name: 'Chill', type: 'voice', position: 0 })
  return { owner, sid: String(sid), chan, room: `voice:${chan._id}` }
}

describe('recordPlayed', () => {
  it('keeps the last 50', async () => {
    const { room, chan } = await mk()
    for (let i = 1; i <= 55; i++) await recordPlayed(room, lib(i))
    const doc = await MusicHistory.findOne({ voiceChannelId: chan._id })
    expect(doc!.entries).toHaveLength(50)
    expect(doc!.entries.map(e => e.title)).toEqual(Array.from({ length: 50 }, (_, i) => `Song ${i + 6}`))
    expect(await MusicHistory.countDocuments()).toBe(1)
  })

  it('keeps an Autoplay song with nobody as its adder, and says so', async () => {
    const { owner, room, chan } = await mk()
    await recordPlayed(room, { ...catalog('m1'), addedBy: null, artistId: 'ARTIST-ID', latinArtist: 'LATIN' })
    const doc = await MusicHistory.findOne({ voiceChannelId: chan._id }).lean()
    expect(doc!.entries[0].addedBy).toBeNull()
    expect(JSON.stringify(doc)).not.toMatch(/ARTIST-ID|LATIN|opaque-token/)
    const r = await app().get(`/music/history/${chan._id}`).set(auth(owner)).expect(200)
    expect(r.body.entries).toHaveLength(1)
    expect(r.body.entries[0]).toMatchObject({ ref: 'm1', addedBy: null })
  })

  it('does not record DM or group calls', async () => {
    await recordPlayed(`dm:${adder}_${new Types.ObjectId()}`, lib(1))
    await recordPlayed(`group:${new Types.ObjectId()}`, lib(1))
    await recordPlayed('voice:nope', lib(1))
    await recordPlayed(`voice:${new Types.ObjectId()}`, lib(1))
    expect(await MusicHistory.countDocuments()).toBe(0)
  })

  it('a link is recorded without its URL', async () => {
    const { room, chan, sid } = await mk()
    await recordPlayed(room, link('https://secret.example.com/a.mp3?token=abc'))
    const doc = await MusicHistory.findOne({ voiceChannelId: chan._id })
    expect(String(doc!.serverId)).toBe(sid)
    expect(doc!.entries[0]).toMatchObject({ kind: 'link', ref: null, title: null, artist: null, durationSec: null })
    expect(JSON.stringify(doc!.toObject())).not.toContain('secret.example.com')
  })
})

describe('a private music db song in the history', () => {
  it('is recorded by its id, name and length, and never its opaque data', async () => {
    const { owner, room, chan } = await mk()
    await recordPlayed(room, catalog('m1'))
    await recordPlayed(room, catalog('m2', null))

    const doc = await MusicHistory.findOne({ voiceChannelId: chan._id })
    // The model knows the kind: a document holding one is a valid document.
    await doc!.validate()
    const stored = JSON.stringify(doc!.toObject())
    expect(stored).not.toContain('"data"')
    expect(stored).not.toContain('opaque-token')
    expect(stored).not.toContain('cdn.example.test')

    const res = await app().get(`/music/history/${chan._id}`).set(auth(owner))
    expect(res.status).toBe(200)
    const when = expect.stringMatching(/^\d{4}-\d\d-\d\dT/)
    expect(res.body.entries).toEqual([
      { kind: 'catalog', ref: 'm2', title: 'Song m2', artist: 'Ebi', durationSec: null, addedBy: adder, playedAt: when, cover: null, coverPath: null },
      { kind: 'catalog', ref: 'm1', title: 'Song m1', artist: 'Ebi', durationSec: 200, addedBy: adder, playedAt: when, cover: null, coverPath: null },
    ])
  })
})

describe('GET /music/history/:voiceChannelId', () => {
  it('returns newest first', async () => {
    const { owner, room, chan } = await mk()
    for (let i = 1; i <= 3; i++) await recordPlayed(room, lib(i))
    const res = await app().get(`/music/history/${chan._id}`).set(auth(owner))
    expect(res.status).toBe(200)
    expect(res.body.entries.map((e: { title: string }) => e.title)).toEqual(['Song 3', 'Song 2', 'Song 1'])
    expect(res.body.entries[0]).toEqual({
      kind: 'library', ref: 't3', title: 'Song 3', artist: 'Band', durationSec: 103,
      addedBy: adder, playedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), cover: null, coverPath: null,
    })
  })

  it('a visible channel with no history answers an empty list', async () => {
    const { owner, chan } = await mk()
    const res = await app().get(`/music/history/${chan._id}`).set(auth(owner))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ entries: [] })
  })

  it('a member who cannot see the voice channel gets 404, same as no such channel', async () => {
    const { owner, sid } = await mk()
    const member = await register()
    const stranger = await register()
    await Server.updateOne({ _id: sid }, { $push: { members: member.id } })
    await app().get(`/servers/${sid}/roles`).set(auth(owner))
    const everyone = await Role.findOne({ server: sid, isEveryone: true })
    const hidden = await Channel.create({
      server: sid, name: 'Secret', type: 'voice', position: 1,
      overwrites: [{ id: everyone!._id, type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }],
    })
    await recordPlayed(`voice:${hidden._id}`, lib(1))

    const denied = await app().get(`/music/history/${hidden._id}`).set(auth(member))
    const nowhere = await app().get(`/music/history/${new Types.ObjectId()}`).set(auth(member))
    const outsider = await app().get(`/music/history/${hidden._id}`).set(auth(stranger))
    const badId = await app().get('/music/history/nope').set(auth(member))
    expect(denied.status).toBe(404)
    for (const r of [nowhere, outsider, badId]) {
      expect(r.status).toBe(404)
      expect(r.body).toEqual(denied.body)
    }
    expect((await app().get(`/music/history/${hidden._id}`).set(auth(owner))).status).toBe(200)
  })
})

describe('history is deleted with its channel or server', () => {
  it('deleting a voice channel removes its history', async () => {
    const { owner, sid, chan, room } = await mk()
    const keep = await Channel.create({ server: sid, name: 'Keep', type: 'voice', position: 1 })
    await recordPlayed(room, lib(1))
    await recordPlayed(`voice:${keep._id}`, lib(2))
    const res = await app().delete(`/servers/${sid}/channels/${chan._id}`).set(auth(owner))
    expect(res.status).toBe(200)
    expect(await MusicHistory.countDocuments({ voiceChannelId: chan._id })).toBe(0)
    expect(await MusicHistory.countDocuments({ voiceChannelId: keep._id })).toBe(1)
  })

  it("deleting a server removes every voice channel's history and no other server's", async () => {
    const a = await mk()
    const a2 = await Channel.create({ server: a.sid, name: 'Two', type: 'voice', position: 1 })
    const b = await mk()
    await recordPlayed(a.room, lib(1))
    await recordPlayed(`voice:${a2._id}`, lib(2))
    await recordPlayed(b.room, lib(3))
    const res = await app().delete(`/servers/${a.sid}`).set(auth(a.owner))
    expect(res.status).toBe(200)
    expect(await MusicHistory.countDocuments({ voiceChannelId: { $in: [a.chan._id, a2._id] } })).toBe(0)
    expect(await MusicHistory.countDocuments({ voiceChannelId: b.chan._id })).toBe(1)
  })
})
