import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  app, connectDb, disconnectDb, resetDb, register, auth, type TestUser,
  withSocketServer, connectSocket, nextEvent,
} from './helpers'
import http from 'http'
import { Types } from 'mongoose'
import request from 'supertest'
import { createApp } from '../app'
import { Server } from '../models/Server'
import { Role } from '../models/Role'
import { PERMISSIONS, serializeBits, parseBits, ALL_PERMISSIONS } from '../permissions'

/**
 * Roles, and the first authorisation in this codebase that is not "are you the
 * owner". The happy paths matter least here — what matters is that none of the
 * escalation routes work, because every one of them ends with someone owning a
 * server they were only supposed to moderate.
 */

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'RS' })).body.server

const joinAsMember = async (sid: string, uid: string) =>
  Server.updateOne({ _id: sid }, { $push: { members: uid } })

const listRoles = (u: TestUser, sid: string) =>
  app().get(`/servers/${sid}/roles`).set(auth(u))

const mkRole = (u: TestUser, sid: string, body: Record<string, unknown> = {}) =>
  app().post(`/servers/${sid}/roles`).set(auth(u)).send(body)

const setRoles = (u: TestUser, sid: string, uid: string, roles: string[]) =>
  app().put(`/servers/${sid}/members/${uid}/roles`).set(auth(u)).send({ roles })

/** Give `uid` a role carrying exactly `bits`, at `position`. */
const grant = async (sid: string, uid: string, bits: bigint, position = 5) => {
  const role = await Role.create({
    server: sid, name: 'granted', position, permissions: serializeBits(bits),
  })
  await Server.updateOne(
    { _id: sid },
    { $push: { memberRoles: { user: uid, roles: [role._id] } } },
  )
  return role
}

describe('GET /servers/:sid/roles', () => {
  it('creates @everyone on demand, so servers older than roles still work', async () => {
    const u = await register()
    const server = await mkServer(u)
    const res = await listRoles(u, server.id)
    expect(res.status).toBe(200)
    expect(res.body.roles).toHaveLength(1)
    expect(res.body.roles[0]).toMatchObject({ name: '@everyone', isEveryone: true, position: 0 })
  })

  it('gives @everyone the documented default set, not nothing', async () => {
    // A default of zero looks like a broken server to everyone but the owner.
    const u = await register()
    const server = await mkServer(u)
    const { body } = await listRoles(u, server.id)
    const bits = parseBits(body.roles[0].permissions)
    expect((bits & PERMISSIONS.SendMessages) > 0n).toBe(true)
    expect((bits & PERMISSIONS.ViewChannels) > 0n).toBe(true)
    expect((bits & PERMISSIONS.Administrator) > 0n).toBe(false)
  })

  it('refuses a stranger', async () => {
    const owner = await register()
    const other = await register()
    const server = await mkServer(owner)
    expect((await listRoles(other, server.id)).status).toBe(403)
  })
})

describe('creating roles', () => {
  it('lets the owner create one', async () => {
    const u = await register()
    const server = await mkServer(u)
    const res = await mkRole(u, server.id, { name: 'Mod' })
    expect(res.status).toBe(201)
    expect(res.body.role).toMatchObject({ name: 'Mod', isEveryone: false })
    expect(res.body.role.position).toBeGreaterThan(0)
  })

  it('refuses a member without Manage Roles', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    expect((await mkRole(member, server.id, { name: 'Nope' })).status).toBe(403)
  })

  it('refuses to grant a permission the creator does not hold', async () => {
    // The whole game: ManageRoles must not be one hop from Administrator.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles)

    const res = await mkRole(mod, server.id, {
      name: 'Sneaky',
      permissions: serializeBits(PERMISSIONS.Administrator),
    })
    expect(res.status).toBe(403)
  })

  it('will not create a role above the creator', async () => {
    // Creating a role you could not then edit is a trap, and creating one
    // ABOVE you is escalation with extra steps.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    const modRole = await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 5)

    const res = await mkRole(mod, server.id, { name: 'Below' })
    expect(res.status).toBe(201)
    // Below the creator's role as it stands now: making room moves that role
    // up, so its old number is not the bar.
    const theirs = (await Role.findById(modRole._id))!.position
    expect(res.body.role.position).toBeLessThan(theirs)
  })
})

describe('editing roles', () => {
  it('refuses to edit a role above the actor', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 5)
    const high = await Role.create({ server: server.id, name: 'Admins', position: 9 })

    const res = await app().patch(`/servers/${server.id}/roles/${high._id}`)
      .set(auth(mod)).send({ name: 'mine now' })
    expect(res.status).toBe(403)
  })

  it('refuses a role at the SAME position', async () => {
    // Equal must not pass, or two peers unmake each other and the tie goes to
    // whoever clicked first.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 5)
    const peer = await Role.create({ server: server.id, name: 'Peer', position: 5 })

    const res = await app().patch(`/servers/${server.id}/roles/${peer._id}`)
      .set(auth(mod)).send({ name: 'peer down' })
    expect(res.status).toBe(403)
  })

  it('refuses to add a permission the actor lacks', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 9)
    const low = await Role.create({ server: server.id, name: 'Low', position: 1 })

    const res = await app().patch(`/servers/${server.id}/roles/${low._id}`)
      .set(auth(mod)).send({ permissions: serializeBits(PERMISSIONS.BanMembers) })
    expect(res.status).toBe(403)
  })

  it('will not rename or recolour @everyone', async () => {
    const u = await register()
    const server = await mkServer(u)
    const { body } = await listRoles(u, server.id)
    const everyone = body.roles[0].id
    expect((await app().patch(`/servers/${server.id}/roles/${everyone}`)
      .set(auth(u)).send({ name: 'nope' })).status).toBe(400)
    expect((await app().patch(`/servers/${server.id}/roles/${everyone}`)
      .set(auth(u)).send({ color: '#fff' })).status).toBe(400)
  })

  it('lets the owner grant anything, including Administrator', async () => {
    const u = await register()
    const server = await mkServer(u)
    const { body } = await mkRole(u, server.id, { name: 'Admin' })
    const res = await app().patch(`/servers/${server.id}/roles/${body.role.id}`)
      .set(auth(u)).send({ permissions: serializeBits(ALL_PERMISSIONS) })
    expect(res.status).toBe(200)
    expect(parseBits(res.body.role.permissions)).toBe(ALL_PERMISSIONS)
  })
})

describe('deleting roles', () => {
  it('will not delete @everyone', async () => {
    const u = await register()
    const server = await mkServer(u)
    const { body } = await listRoles(u, server.id)
    const res = await app().delete(`/servers/${server.id}/roles/${body.roles[0].id}`).set(auth(u))
    expect(res.status).toBe(400)
  })

  it('takes the role off every member who held it', async () => {
    // A dangling id resolves to nothing today and to whatever reuses it later.
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const { body } = await mkRole(owner, server.id, { name: 'Temp' })
    await setRoles(owner, server.id, member.id, [body.role.id])

    let doc = await Server.findById(server.id)
    expect(doc!.memberRoles[0].roles.map(String)).toEqual([body.role.id])

    await app().delete(`/servers/${server.id}/roles/${body.role.id}`).set(auth(owner))
    doc = await Server.findById(server.id)
    expect(doc!.memberRoles[0].roles).toHaveLength(0)
  })
})

describe('assigning roles to members', () => {
  it('sets and replaces a member’s roles', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const a = (await mkRole(owner, server.id, { name: 'A' })).body.role
    const b = (await mkRole(owner, server.id, { name: 'B' })).body.role

    expect((await setRoles(owner, server.id, member.id, [a.id])).status).toBe(200)
    let doc = await Server.findById(server.id)
    expect(doc!.memberRoles[0].roles.map(String)).toEqual([a.id])

    // PUT is the whole set — sending only B must drop A, not add to it.
    await setRoles(owner, server.id, member.id, [b.id])
    doc = await Server.findById(server.id)
    expect(doc!.memberRoles[0].roles.map(String)).toEqual([b.id])
  })

  it('refuses to assign @everyone', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const { body } = await listRoles(owner, server.id)
    expect((await setRoles(owner, server.id, member.id, [body.roles[0].id])).status).toBe(400)
  })

  it('refuses to hand out a role above the actor', async () => {
    const owner = await register()
    const mod = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await joinAsMember(server.id, member.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 5)
    const high = await Role.create({ server: server.id, name: 'High', position: 9 })

    expect((await setRoles(mod, server.id, member.id, [String(high._id)])).status).toBe(403)
  })

  it('refuses to touch a member who outranks the actor', async () => {
    const owner = await register()
    const mod = await register()
    const boss = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await joinAsMember(server.id, boss.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 5)
    await grant(server.id, boss.id, PERMISSIONS.KickMembers, 9)

    expect((await setRoles(mod, server.id, boss.id, [])).status).toBe(403)
  })

  it('will not let an administrator change the owner’s roles', async () => {
    // The explicit rule. An admin holds every bit, so only an ownership check
    // stops this — exactly what canActOnMember guards elsewhere.
    const owner = await register()
    const admin = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, admin.id)
    await grant(server.id, admin.id, PERMISSIONS.Administrator, 9)

    expect((await setRoles(admin, server.id, owner.id, [])).status).toBe(403)
  })

  it('refuses a member who is not in the server', async () => {
    const owner = await register()
    const stranger = await register()
    const server = await mkServer(owner)
    expect((await setRoles(owner, server.id, stranger.id, [])).status).toBe(404)
  })
})

describe('the side-car stays in step with membership', () => {
  it('drops a leaver’s role assignments in the same write', async () => {
    // The one real weakness of storing roles beside members rather than in
    // them: orphaned rows that silently hand the roles back on rejoin.
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const { body } = await mkRole(owner, server.id, { name: 'Mod' })
    await setRoles(owner, server.id, member.id, [body.role.id])

    let doc = await Server.findById(server.id)
    expect(doc!.memberRoles).toHaveLength(1)

    const res = await app().delete(`/servers/${server.id}/members/${member.id}`).set(auth(owner))
    expect(res.status).toBe(200)

    doc = await Server.findById(server.id)
    expect(doc!.members.map(String)).not.toContain(member.id)
    expect(doc!.memberRoles).toHaveLength(0)
  })
})

/*
 * ── Fixes, 2026-12-09 ──────────────────────────────────────────────────────
 * Each of these failed against v0.23.1.
 */

describe('role colour', () => {
  it('accepts a six-digit hex colour and stores it lower-case', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const res = await mkRole(owner, server.id, { name: 'c', color: '#3498DB' })
    expect(res.status).toBe(201)
    expect(res.body.role.color).toBe('#3498db')
  })

  it.each([
    ['a CSS url, which every viewer would fetch', 'url(https://example.invalid/p.png)'],
    ['a named colour with a declaration tacked on', 'red; background: url(x)'],
    ['three digits', '#abc'],
    ['an object', { $gt: '' }],
    ['a number', 123],
  ])('refuses %s on create', async (_what, color) => {
    const owner = await register()
    const server = await mkServer(owner)
    const res = await mkRole(owner, server.id, { name: 'c', color })
    expect(res.status).toBe(400)
    expect(await Role.countDocuments({ server: server.id, name: 'c' })).toBe(0)
  })

  it('refuses a bad colour on update and keeps the old one', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const role = (await mkRole(owner, server.id, { name: 'c', color: '#3498db' })).body.role
    const res = await app().patch(`/servers/${server.id}/roles/${role.id}`)
      .set(auth(owner)).send({ color: 'url(https://example.invalid/p.png)' })
    expect(res.status).toBe(400)
    expect((await Role.findById(role.id))!.color).toBe('#3498db')
  })

  it('still clears the colour with null', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const role = (await mkRole(owner, server.id, { name: 'c', color: '#3498db' })).body.role
    const res = await app().patch(`/servers/${server.id}/roles/${role.id}`)
      .set(auth(owner)).send({ color: null })
    expect(res.status).toBe(200)
    expect(res.body.role.color).toBeNull()
  })
})

describe('where a new role lands', () => {
  it('lets a moderator edit the role they just made, however low their own', async () => {
    // Their only role sits at 1, the lowest a role can. The new one used to
    // land on 1 as well — equal, so they could not touch what they had made.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 1)

    const made = await mkRole(mod, server.id, { name: 'helpers', permissions: '0' })
    expect(made.status).toBe(201)
    const res = await app().patch(`/servers/${server.id}/roles/${made.body.role.id}`)
      .set(auth(mod)).send({ name: 'Helpers' })
    expect(res.status).toBe(200)
  })

  it('puts it directly below the creator, with no two roles sharing a rank', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    const low  = await Role.create({ server: server.id, name: 'low',  position: 1 })
    const mid  = await Role.create({ server: server.id, name: 'mid',  position: 2 })
    const modRole = await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 3)
    const top  = await Role.create({ server: server.id, name: 'top',  position: 4 })

    const made = (await mkRole(mod, server.id, { name: 'new', permissions: '0' })).body.role
    const at = async (id: unknown) => (await Role.findById(id))!.position

    const ranks = [await at(low._id), await at(mid._id), await at(made.id), await at(modRole._id), await at(top._id)]
    expect(new Set(ranks).size).toBe(5)
    // Order kept, and the new role slotted in between mid and the mod's own.
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks)
  })

  it('refuses a creator who holds no role to put a new one under', async () => {
    // Manage Roles granted through @everyone: nothing they create could ever
    // sit below them, so it would be a role they cannot edit.
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    await listRoles(owner, server.id)
    await Role.updateOne({ server: server.id, isEveryone: true },
      { $set: { permissions: serializeBits(PERMISSIONS.ManageRoles | PERMISSIONS.ViewChannels) } })

    const res = await mkRole(member, server.id, { name: 'x', permissions: '0' })
    expect(res.status).toBe(403)
  })
})

describe('creating a role with bits this server does not know', () => {
  it('masks them off, as an update already does', async () => {
    // A bit nobody resolves today is one a later release may give a meaning.
    const owner = await register()
    const server = await mkServer(owner)
    const unknown = 1n << 40n
    const res = await mkRole(owner, server.id, {
      name: 'x', permissions: serializeBits(unknown | PERMISSIONS.SendMessages),
    })
    expect(res.status).toBe(201)
    expect(parseBits(res.body.role.permissions)).toBe(PERMISSIONS.SendMessages)
  })
})

describe('a server older than roles', () => {
  it('answers several first requests at once without a 500', async () => {
    // Two requests both finding no @everyone both try to make one; the unique
    // index refuses the second, which must re-read rather than fail.
    const owner = await register()
    const server = await mkServer(owner)
    await Role.deleteMany({ server: server.id })
    const results = await Promise.all(Array.from({ length: 5 }, () => listRoles(owner, server.id)))
    expect(results.map(r => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(await Role.countDocuments({ server: server.id, isEveryone: true })).toBe(1)
  })
})

describe('assigning roles to someone who is leaving', () => {
  it('writes nothing for a member who left after the request was checked', async () => {
    // The request read the server while they were still in it; they left
    // before the write. The write used to push a fresh entry regardless — an
    // orphan that hands the roles back if that account ever rejoins.
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const role = (await mkRole(owner, server.id, { name: 'r' })).body.role

    const stale = await Server.findById(server.id)
    await Server.updateOne({ _id: server.id }, { $pull: { members: member.id } })
    const spy = vi.spyOn(Server, 'findById').mockResolvedValueOnce(stale as never)
    try {
      const res = await setRoles(owner, server.id, member.id, [role.id])
      expect(res.status).toBe(404)
    } finally { spy.mockRestore() }

    const doc = await Server.findById(server.id).lean()
    expect((doc!.memberRoles ?? []).some((e: any) => e.user.toString() === member.id)).toBe(false)
  })

  it('never stores two entries for one member when two first assignments meet', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const a = (await mkRole(owner, server.id, { name: 'a' })).body.role
    const b = (await mkRole(owner, server.id, { name: 'b' })).body.role

    await Promise.all([
      setRoles(owner, server.id, member.id, [a.id]),
      setRoles(owner, server.id, member.id, [b.id]),
    ])
    const doc = await Server.findById(server.id).lean()
    const entries = (doc!.memberRoles ?? []).filter((e: any) => e.user.toString() === member.id)
    expect(entries).toHaveLength(1)
  })
})

/*
 * ── Review follow-ups, 2026-12-12 ──────────────────────────────────────────
 */

describe('colours stored before they were checked', () => {
  it('go out as no colour, never as the stored text', async () => {
    // Only writes were checked. A row written before that still holds
    // whatever it was given, and every app binds it into CSS.
    const owner = await register()
    const server = await mkServer(owner)
    await Role.create({ server: server.id, name: 'Old', position: 1, color: 'url(https://example.com/x.png)' })
    const res = await listRoles(owner, server.id)
    expect(res.body.roles.find((r: any) => r.name === 'Old').color).toBeNull()
  })
})

describe('two moderators creating roles at once', () => {
  it('never leaves two roles on one rank', async () => {
    const owner = await register()
    const a = await register()
    const b = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, a.id)
    await joinAsMember(server.id, b.id)
    const mods = await Role.create({
      server: server.id, name: 'Mods', position: 5, permissions: serializeBits(PERMISSIONS.ManageRoles),
    })
    await Server.updateOne({ _id: server.id }, { $push: { memberRoles: { $each: [
      { user: a.id, roles: [mods._id] }, { user: b.id, roles: [mods._id] },
    ] } } })

    // One listening server, so the two requests really overlap (see
    // categories.test.ts on why two app() calls tend to serialise).
    const httpServer = http.createServer(createApp())
    await new Promise<void>(resolve => httpServer.listen(0, resolve))
    try {
      const made = await Promise.all([a, b, a, b].map((u, i) =>
        request(httpServer).post(`/servers/${server.id}/roles`).set(auth(u)).send({ name: `r${i}` })))
      expect(made.map(r => r.status)).toEqual([201, 201, 201, 201])
    } finally {
      await new Promise<void>(resolve => httpServer.close(() => resolve()))
    }
    const positions = (await Role.find({ server: server.id, isEveryone: { $ne: true } }).lean()).map(r => r.position)
    expect(new Set(positions).size).toBe(positions.length)
    // And Mods is still above everything its holders made.
    const fresh = await Role.find({ server: server.id }).lean()
    const modsNow = fresh.find(r => r.name === 'Mods')!.position
    for (const r of fresh.filter(r => r.name.startsWith('r'))) expect(r.position).toBeLessThan(modsNow)
  })
})

describe('a role deleted while it is being given', () => {
  it('is not left on the member', async () => {
    // setMemberRoles reads the roles, then writes. A delete between the two
    // used to leave the member holding an id that resolves to nothing today
    // and to whatever reuses it tomorrow. Simulated here by deleting the role
    // the moment the assignment has read it — the way deleteRole does it,
    // the document first and then the pull.
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const doomed = (await mkRole(owner, server.id, { name: 'Doomed' })).body.role

    const realFind = Role.find.bind(Role)
    const spy = vi.spyOn(Role, 'find').mockImplementation(((filter: any, ...rest: any[]) => {
      const q = (realFind as any)(filter, ...rest)
      const ids = filter?._id?.$in
      if (!Array.isArray(ids) || !ids.map(String).includes(doomed.id)) return q
      spy.mockImplementation(realFind as any)
      return q.then(async (rows: any) => {
        await Role.deleteOne({ _id: doomed.id })
        await Server.updateOne({ _id: server.id }, { $pull: { 'memberRoles.$[].roles': new Types.ObjectId(doomed.id) } })
        return rows
      })
    }) as any)
    try {
      await setRoles(owner, server.id, member.id, [doomed.id])
    } finally { spy.mockRestore() }

    const entry = (await Server.findById(server.id).lean())!.memberRoles
      .find((e: any) => e.user.toString() === member.id)
    expect((entry?.roles ?? []).map(String)).not.toContain(doomed.id)
  })
})

describe('reordering roles', () => {
  const order = (u: TestUser, sid: string, ids: unknown) =>
    app().put(`/servers/${sid}/roles/order`).set(auth(u)).send({ order: ids })

  /** Roles A, B, C created by the owner, so A=1, B=2, C=3. */
  const three = async (owner: TestUser, sid: string) => {
    const ids: string[] = []
    for (const name of ['A', 'B', 'C']) ids.push((await mkRole(owner, sid, { name })).body.role.id)
    return ids
  }
  const stored = async (sid: string) =>
    Object.fromEntries((await Role.find({ server: sid }).lean()).map(r => [r.name, r.position]))

  it('lets the owner put roles in any order, renumbered n…1 above @everyone', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const [a, b, c] = await three(owner, server.id)

    const res = await order(owner, server.id, [a, b, c])
    expect(res.status).toBe(200)
    expect(res.body.roles.map((r: any) => [r.name, r.position])).toEqual([
      ['A', 3], ['B', 2], ['C', 1], ['@everyone', 0],
    ])
    expect(await stored(server.id)).toEqual({ A: 3, B: 2, C: 1, '@everyone': 0 })
  })

  it('refuses a list that is out of date', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const [, b, c] = await three(owner, server.id)

    expect((await order(owner, server.id, [c, b])).status).toBe(409)
    expect((await order(owner, server.id, [c, b, new Types.ObjectId().toString()])).status).toBe(409)
    expect(await stored(server.id)).toEqual({ A: 1, B: 2, C: 3, '@everyone': 0 })
  })

  it('refuses a duplicate', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const [a, b, c] = await three(owner, server.id)
    expect((await order(owner, server.id, [c, c, b, a])).status).toBe(400)
    expect((await order(owner, server.id, 'nope')).status).toBe(400)
  })

  it('needs Manage Roles', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const [a, b, c] = await three(owner, server.id)
    expect((await order(member, server.id, [a, b, c])).status).toBe(403)
    expect(await stored(server.id)).toEqual({ A: 1, B: 2, C: 3, '@everyone': 0 })
  })

  it('lets a moderator reorder only below their own role', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await listRoles(owner, server.id)
    const x = await Role.create({ server: server.id, name: 'X', position: 1 })
    const y = await Role.create({ server: server.id, name: 'Y', position: 2 })
    const modsRole = await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 3)
    await Role.updateOne({ _id: modsRole._id }, { name: 'Mods' })
    const boss = await Role.create({ server: server.id, name: 'Boss', position: 4 })
    const [X, Y, M, B] = [x, y, modsRole, boss].map(r => r._id.toString())
    const before = { X: 1, Y: 2, Mods: 3, Boss: 4, '@everyone': 0 }

    // Swapping two roles below Mods is theirs to do.
    expect((await order(mod, server.id, [B, M, X, Y])).status).toBe(200)
    expect(await stored(server.id)).toEqual({ X: 2, Y: 1, Mods: 3, Boss: 4, '@everyone': 0 })
    await Role.updateOne({ _id: x._id }, { position: 1 })
    await Role.updateOne({ _id: y._id }, { position: 2 })

    // Lifting one above their own role, or touching the ones above, is not.
    expect((await order(mod, server.id, [B, Y, M, X])).status).toBe(403)
    expect(await stored(server.id)).toEqual(before)
    expect((await order(mod, server.id, [M, B, Y, X])).status).toBe(403)
    expect(await stored(server.id)).toEqual(before)
  })

  it('mends duplicate ranks', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    await listRoles(owner, server.id)
    const a = await Role.create({ server: server.id, name: 'A', position: 1 })
    const b = await Role.create({ server: server.id, name: 'B', position: 2 })
    const c = await Role.create({ server: server.id, name: 'C', position: 2 })

    const res = await order(owner, server.id, [c._id.toString(), b._id.toString(), a._id.toString()])
    expect(res.status).toBe(200)
    const positions = (await Role.find({ server: server.id }).lean()).map(r => r.position).sort()
    expect(positions).toEqual([0, 1, 2, 3])
    expect((await Role.findById(c._id))!.position).toBe(3)
  })

  it('agrees with the list on tied ranks, below and at the moderator', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await listRoles(owner, server.id)
    const modsRole = await grant(server.id, mod.id, PERMISSIONS.ManageRoles, 3)
    await Role.create({ server: server.id, name: 'Peer', position: 3 })
    await Role.create({ server: server.id, name: 'X', position: 2 })
    await Role.create({ server: server.id, name: 'Y', position: 2 })

    const ids: string[] = (await listRoles(mod, server.id)).body.roles
      .filter((r: any) => !r.isEveryone).map((r: any) => r.id)
    expect(ids).toHaveLength(4)
    // Swap the two tied roles below the band, the band exactly as listed.
    const res = await order(mod, server.id, [ids[0], ids[1], ids[3], ids[2]])
    expect(res.status).toBe(200)
    expect(res.body.roles.map((r: any) => r.id).slice(0, 2)).toEqual([ids[0], ids[1]])
  })

  it('tells every member', async () => {
    const sockets = await withSocketServer()
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const [a, b, c] = await three(owner, server.id)
    const sock = await connectSocket(sockets.url, member.token)
    try {
      const heard = nextEvent<any>(sock, 'roles:reordered')
      const res = await order(owner, server.id, [a, b, c])
      expect(res.status).toBe(200)
      const evt = await heard
      expect(evt.serverId).toBe(server.id)
      expect(evt.positions).toEqual(Object.fromEntries(res.body.roles.map((r: any) => [r.id, r.position])))
    } finally {
      sock.disconnect()
      await sockets.close()
    }
  })
})
