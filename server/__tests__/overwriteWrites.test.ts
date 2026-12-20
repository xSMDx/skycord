import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { app, connectDb, disconnectDb, resetDb, register, auth, type TestUser } from './helpers'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { Role } from '../models/Role'
import { PERMISSIONS, ALL_PERMISSIONS } from '../permissions'
import { withServerLock } from '../controllers/channelsController'

/**
 * Writing overwrites.
 *
 * The read side is covered by channelAccess.test.ts; this is the door someone
 * walks through to lock a channel, and therefore the door someone would walk
 * through to unlock one they should not be able to. Most of these are refusals.
 */

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)

const mkServer = async (u: TestUser) =>
  (await app().post('/servers').set(auth(u)).send({ name: 'S' })).body.server

const joinAsMember = (sid: string, uid: string) =>
  Server.updateOne({ _id: sid }, { $push: { members: uid } })

const detail = (u: TestUser, sid: string) => app().get(`/servers/${sid}`).set(auth(u))

const everyoneId = async (u: TestUser, sid: string) => {
  await app().get(`/servers/${sid}/roles`).set(auth(u))
  return (await Role.findOne({ server: sid, isEveryone: true }))!._id.toString()
}

const patchChannel = (u: TestUser, sid: string, cid: string, body: unknown) =>
  app().patch(`/servers/${sid}/channels/${cid}`).set(auth(u)).send(body)

/** Give `uid` a role with `bits` at `position`, and return its id. */
const grant = async (sid: string, uid: string, bits: bigint, position = 5) => {
  const role = await Role.create({
    server: sid, name: 'granted', position, permissions: bits.toString(),
  })
  await Server.updateOne({ _id: sid }, {
    $push: { memberRoles: { user: uid, roles: [role._id] } },
  })
  return role
}

const LOCK = PERMISSIONS.ViewChannels | PERMISSIONS.Connect

describe('the owner locking a channel', () => {
  it('stores the overwrite and reads it back on the wire', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)

    const res = await patchChannel(owner, server.id, text.id, {
      overwrites: [{ id: everyone, type: 'role', allow: '0', deny: LOCK.toString() }],
    })
    expect(res.status).toBe(200)

    const back = (await detail(owner, server.id)).body.channels.find((c: any) => c.id === text.id)
    expect(back.overwrites).toHaveLength(1)
    expect(back.overwrites[0]).toMatchObject({ id: everyone, type: 'role', deny: LOCK.toString() })
  })

  it('accepts a permissions-only edit, with no name in the body', async () => {
    // The Permissions tab sends only what it owns; requiring a name would make
    // saving permissions also a rename.
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    expect((await patchChannel(owner, server.id, text.id, { overwrites: [] })).status).toBe(200)
  })

  it('stores hideWhenDenied', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    await patchChannel(owner, server.id, text.id, { hideWhenDenied: false })
    expect((await Channel.findById(text.id))!.hideWhenDenied).toBe(false)
  })
})

describe('refusals', () => {
  it('needs Manage Roles, not merely Manage Channels', async () => {
    // Tidying the channel list is not the same power as deciding who can see
    // #incidents, and the reference separates them too.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ViewChannels | PERMISSIONS.ManageChannels)

    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)

    // Manage Channels alone gets a rename through...
    expect((await patchChannel(mod, server.id, text.id, { name: 'renamed' })).status).toBe(200)
    // ...but not a permission edit.
    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ id: everyone, type: 'role', allow: '0', deny: LOCK.toString() }],
    })
    expect(res.status).toBe(403)
    expect(res.body.message).toMatch(/manage roles/i)
  })

  it('refuses to grant a permission the actor does not hold', async () => {
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ViewChannels | PERMISSIONS.ManageRoles)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)

    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ id: everyone, type: 'role', allow: PERMISSIONS.BanMembers.toString(), deny: '0' }],
    })
    expect(res.status).toBe(403)
  })

  it('refuses to DENY a permission the actor does not hold', async () => {
    // Both directions. Being able to strip a permission you lack from a role
    // above you is escalation wearing a different hat.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ViewChannels | PERMISSIONS.ManageRoles)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)

    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.BanMembers.toString() }],
    })
    expect(res.status).toBe(403)
  })

  it('refuses an overwrite aimed at a role above the actor', async () => {
    // Otherwise the hierarchy holds when editing a role directly and vanishes
    // the moment you edit it through a channel.
    const owner = await register()
    const mod = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, mod.id)
    await grant(server.id, mod.id, PERMISSIONS.ViewChannels | PERMISSIONS.ManageRoles, 5)
    const boss = await Role.create({ server: server.id, name: 'Boss', position: 9 })
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')

    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }],
    })
    expect(res.status).toBe(403)
    expect(res.body.message).toMatch(/above your highest role/i)
  })

  it('refuses a permission both allowed and denied', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)
    const res = await patchChannel(owner, server.id, text.id, {
      overwrites: [{
        id: everyone, type: 'role',
        allow: PERMISSIONS.ViewChannels.toString(),
        deny:  PERMISSIONS.ViewChannels.toString(),
      }],
    })
    expect(res.status).toBe(400)
  })

  it('refuses two entries for the same target', async () => {
    // They would resolve by accumulation, making "the row for @everyone" a lie.
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)
    const res = await patchChannel(owner, server.id, text.id, {
      overwrites: [
        { id: everyone, type: 'role', allow: '0', deny: '0' },
        { id: everyone, type: 'role', allow: '0', deny: '0' },
      ],
    })
    expect(res.status).toBe(400)
  })

  it('refuses a role from another server', async () => {
    const owner = await register()
    const a = await mkServer(owner)
    const b = await mkServer(owner)
    const foreign = await Role.create({ server: b.id, name: 'Elsewhere', position: 1 })
    const text = (await detail(owner, a.id)).body.channels.find((c: any) => c.type === 'text')

    const res = await patchChannel(owner, a.id, text.id, {
      overwrites: [{ id: foreign._id.toString(), type: 'role', allow: '0', deny: '0' }],
    })
    expect(res.status).toBe(400)
  })

  it('refuses a member overwrite for somebody not in the server', async () => {
    const owner = await register()
    const stranger = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const res = await patchChannel(owner, server.id, text.id, {
      overwrites: [{ id: stranger.id, type: 'member', allow: '0', deny: '0' }],
    })
    expect(res.status).toBe(400)
  })

  it('masks off bits this server cannot resolve', async () => {
    // A client one release ahead must not persist a flag nothing here honours.
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)
    const future = (ALL_PERMISSIONS | (1n << 62n)).toString()

    await patchChannel(owner, server.id, text.id, {
      overwrites: [{ id: everyone, type: 'role', allow: future, deny: '0' }],
    })
    const stored = (await Channel.findById(text.id))!.overwrites[0]
    expect(BigInt(stored.allow)).toBe(ALL_PERMISSIONS)
  })
})

describe('categories', () => {
  it('stores overwrites and applies them to the channels inside', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const everyone = await everyoneId(owner, server.id)

    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    await Channel.updateOne({ _id: text.id }, { $set: { category: cat._id } })

    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`)
      .set(auth(owner)).send({
        overwrites: [{ id: everyone, type: 'role', allow: '0', deny: LOCK.toString() }],
      })
    expect(res.status).toBe(200)

    // Live inheritance: the channel said nothing and is now hidden.
    const seen = (await detail(member, server.id)).body.channels
    expect(seen.map((c: any) => c.id)).not.toContain(text.id)
  })

  it('accepts a permissions-only category edit', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`)
      .set(auth(owner)).send({ overwrites: [] })
    expect(res.status).toBe(200)
  })

  it('still 400s an edit that changes nothing at all', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`)
      .set(auth(owner)).send({})
    expect(res.status).toBe(400)
  })
})

/*
 * ── Fixes, 2026-12-09 ──────────────────────────────────────────────────────
 * A channel's permission list arrives whole and replaces what was stored, so
 * the checks have to be on what CHANGED. Checked entry by entry on the list
 * as sent, a moderator could neither save beside an entry they could not
 * have written, nor be stopped from deleting one by leaving it out.
 */

const setupMod = async (modBits: bigint) => {
  const owner = await register()
  const mod = await register()
  const server = await mkServer(owner)
  await joinAsMember(server.id, mod.id)
  await grant(server.id, mod.id, modBits, 5)
  const boss = await Role.create({ server: server.id, name: 'Boss', position: 9 })
  const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
  const everyone = await everyoneId(owner, server.id)
  return { owner, mod, server, boss, text, everyone }
}

const stored = async (cid: string) =>
  ((await Channel.findById(cid).lean())!.overwrites ?? []).map((o: any) => ({
    id: o.id.toString(), type: o.type, allow: String(o.allow), deny: String(o.deny),
  }))

const MOD_BITS = PERMISSIONS.ViewChannels | PERMISSIONS.ManageRoles | PERMISSIONS.SendMessages

describe('channel permissions are checked as a change', () => {
  it('lets a moderator save beside an entry for a role above them, untouched', async () => {
    const { owner, mod, server, boss, text, everyone } = await setupMod(MOD_BITS)
    const bossEntry = { id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }
    expect((await patchChannel(owner, server.id, text.id, { overwrites: [bossEntry] })).status).toBe(200)

    const mine = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }
    const res = await patchChannel(mod, server.id, text.id, { overwrites: [bossEntry, mine] })
    expect(res.status).toBe(200)
    expect(await stored(text.id)).toEqual(expect.arrayContaining([bossEntry, mine]))
  })

  it('refuses to drop an entry for a role above them by leaving it out', async () => {
    const { owner, mod, server, boss, text, everyone } = await setupMod(MOD_BITS)
    const bossEntry = { id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }
    await patchChannel(owner, server.id, text.id, { overwrites: [bossEntry] })

    const mine = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }
    const res = await patchChannel(mod, server.id, text.id, { overwrites: [mine] })
    expect(res.status).toBe(403)
    expect(await stored(text.id)).toEqual([bossEntry])
  })

  it('lets a moderator keep a bit they do not hold where somebody else set it', async () => {
    const { owner, mod, server, text, everyone } = await setupMod(MOD_BITS)
    const ban = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.BanMembers.toString() }
    await patchChannel(owner, server.id, text.id, { overwrites: [ban] })

    // Same entry, plus a bit they do hold.
    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ ...ban, deny: (PERMISSIONS.BanMembers | PERMISSIONS.SendMessages).toString() }],
    })
    expect(res.status).toBe(200)
  })

  it('refuses to clear a bit they do not hold, by edit or by leaving the entry out', async () => {
    const { owner, mod, server, text, everyone } = await setupMod(MOD_BITS)
    const both = { id: everyone, type: 'role', allow: '0', deny: (PERMISSIONS.BanMembers | PERMISSIONS.SendMessages).toString() }
    await patchChannel(owner, server.id, text.id, { overwrites: [both] })

    const edited = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ ...both, deny: PERMISSIONS.SendMessages.toString() }],
    })
    expect(edited.status).toBe(403)
    const dropped = await patchChannel(mod, server.id, text.id, { overwrites: [] })
    expect(dropped.status).toBe(403)
    expect(await stored(text.id)).toEqual([both])

    // Clearing only the bit they hold is theirs to do.
    const mine = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ ...both, deny: PERMISSIONS.BanMembers.toString() }],
    })
    expect(mine.status).toBe(200)
  })

  it('refuses a member entry aimed at somebody who outranks the actor', async () => {
    // The role check stops a moderator writing an entry for a role above
    // them; aiming the same deny at the person holding it must not get round it.
    const { owner, mod, server, text } = await setupMod(MOD_BITS)
    const senior = await register()
    await joinAsMember(server.id, senior.id)
    await grant(server.id, senior.id, PERMISSIONS.ViewChannels, 7)

    const res = await patchChannel(mod, server.id, text.id, {
      overwrites: [{ id: senior.id, type: 'member', allow: '0', deny: PERMISSIONS.SendMessages.toString() }],
    })
    expect(res.status).toBe(403)
    expect((await patchChannel(owner, server.id, text.id, {
      overwrites: [{ id: senior.id, type: 'member', allow: '0', deny: PERMISSIONS.SendMessages.toString() }],
    })).status).toBe(200)
  })
})

describe('category permissions', () => {
  it('need Manage Roles only, as a channel’s do', async () => {
    // A permissions-only channel edit has never needed Manage Channels; the
    // category equivalent demanded it, so the same moderator could lock a
    // channel but not the category around it.
    const { server, mod, everyone } = await setupMod(MOD_BITS)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`)
      .set(auth(mod)).send({
        overwrites: [{ id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }],
      })
    expect(res.status).toBe(200)
  })

  it('still need Manage Roles — Manage Channels alone is not enough', async () => {
    const { server, mod, everyone } = await setupMod(PERMISSIONS.ViewChannels | PERMISSIONS.ManageChannels)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`)
      .set(auth(mod)).send({
        overwrites: [{ id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }],
      })
    expect(res.status).toBe(403)
    expect(res.body.message).toMatch(/manage roles/i)
  })

  it('are checked as a change too', async () => {
    const { owner, server, mod, boss, everyone } = await setupMod(MOD_BITS)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const bossEntry = { id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }
    await app().patch(`/servers/${server.id}/categories/${cat._id}`).set(auth(owner)).send({ overwrites: [bossEntry] })

    const res = await app().patch(`/servers/${server.id}/categories/${cat._id}`).set(auth(mod)).send({
      overwrites: [{ id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }],
    })
    expect(res.status).toBe(403)
  })
})

describe('entries whose target is gone', () => {
  it('do not stop a channel being saved after the role they name is deleted', async () => {
    // Deleting a role leaves any entry naming it in place, and the settings
    // tab sends every stored entry back. The save used to 400 "Unknown role"
    // for good — the channel's permissions could never be edited again.
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const everyone = await everyoneId(owner, server.id)
    const gone = (await app().post(`/servers/${server.id}/roles`).set(auth(owner)).send({ name: 'gone' })).body.role
    const goneEntry = { id: gone.id, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }
    await patchChannel(owner, server.id, text.id, { overwrites: [goneEntry] })
    await app().delete(`/servers/${server.id}/roles/${gone.id}`).set(auth(owner))

    const mine = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.AddReactions.toString() }
    const res = await patchChannel(owner, server.id, text.id, { overwrites: [goneEntry, mine] })
    expect(res.status).toBe(200)
    expect(await stored(text.id)).toEqual([mine])
  })

  it('do not stop a channel being saved after the member they name leaves', async () => {
    const owner = await register()
    const member = await register()
    const server = await mkServer(owner)
    await joinAsMember(server.id, member.id)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const theirs = { id: member.id, type: 'member', allow: '0', deny: PERMISSIONS.SendMessages.toString() }
    await patchChannel(owner, server.id, text.id, { overwrites: [theirs] })
    await app().delete(`/servers/${server.id}/members/${member.id}`).set(auth(member))

    const res = await patchChannel(owner, server.id, text.id, { overwrites: [theirs] })
    expect(res.status).toBe(200)
    expect(await stored(text.id)).toEqual([])
  })

  it('still refuses a NEW entry for a role that does not exist', async () => {
    const owner = await register()
    const server = await mkServer(owner)
    const text = (await detail(owner, server.id)).body.channels.find((c: any) => c.type === 'text')
    const res = await patchChannel(owner, server.id, text.id, {
      overwrites: [{ id: '64b000000000000000000000', type: 'role', allow: '0', deny: '1' }],
    })
    expect(res.status).toBe(400)
  })
})

/*
 * ── Review follow-up, 2026-12-12 ───────────────────────────────────────────
 * A save is judged against the list stored when it arrived, then replaces the
 * whole list. Somebody else's save landing between the two used to be wiped
 * by it, unjudged — an owner's lock on a channel undone by a moderator who
 * never saw it. The save now refuses when the list it was judged against is
 * no longer the one stored.
 *
 * Forced by holding the server's lock: the moderator's save is judged, then
 * waits; the owner's change lands; the save goes on.
 */
const whileHeld = async (sid: string, send: () => Promise<any>, meanwhile: () => Promise<unknown>) => {
  let release!: () => void
  const held = new Promise<void>(r => { release = r })
  const locked = withServerLock(sid, () => held)
  const pending = send()
  await new Promise(r => setTimeout(r, 400))
  await meanwhile()
  release()
  await locked
  return pending
}

describe('a save judged against a list that has since changed', () => {
  it('is refused on a channel, and the newer list stays', async () => {
    const { mod, server, boss, text, everyone } = await setupMod(MOD_BITS)
    const bossEntry = { id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }
    const mine = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }

    const res = await whileHeld(server.id,
      () => patchChannel(mod, server.id, text.id, { overwrites: [mine] }).then(r => r),
      () => Channel.updateOne({ _id: text.id }, { $set: { overwrites: [{ ...bossEntry, id: boss._id }] } }))

    expect(res.status).toBe(409)
    expect(await stored(text.id)).toEqual([bossEntry])
  })

  it('is refused on a category, and the newer list stays', async () => {
    const { mod, server, boss, everyone } = await setupMod(MOD_BITS)
    const cat = await Category.create({ server: server.id, name: 'Staff' })
    const bossEntry = { id: boss._id.toString(), type: 'role', allow: '0', deny: PERMISSIONS.ViewChannels.toString() }
    const mine = { id: everyone, type: 'role', allow: '0', deny: PERMISSIONS.SendMessages.toString() }

    const res = await whileHeld(server.id,
      () => app().patch(`/servers/${server.id}/categories/${cat._id}`).set(auth(mod)).send({ overwrites: [mine] }).then(r => r),
      () => Category.updateOne({ _id: cat._id }, { $set: { overwrites: [{ ...bossEntry, id: boss._id }] } }))

    expect(res.status).toBe(409)
    const back = (await Category.findById(cat._id).lean())!.overwrites.map((o: any) => o.id.toString())
    expect(back).toEqual([boss._id.toString()])
  })
})
