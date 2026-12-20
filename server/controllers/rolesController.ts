import { Request, Response, NextFunction } from 'express'
import { Types } from 'mongoose'
import { Role, MAX_ROLES, MAX_ROLE_NAME } from '../models/Role'
import { Server } from '../models/Server'
import { loadServer, emitToServer } from './serversController'
import {
  ALL_PERMISSIONS, parseBits, serializeBits, has, canManageRole,
} from '../permissions'
import { refreshChannelAccess } from '../sockets/visibility'
import { wellFormed } from '../utils/wellFormed'
import { loadAccess, ensureEveryone, type ServerAccess } from '../utils/access'
import { withServerLock } from './channelsController'

/**
 * Roles: the first thing in this codebase to authorise on something other than
 * "are you the owner".
 *
 * Every write here goes through actorContext(), which resolves the caller's
 * effective permissions and highest position from the permission model rather
 * than comparing ids. The owner short-circuit lives in resolve(); the rule that
 * an administrator still cannot reach the owner lives in canActOnMember(). This
 * file adds the two guards those cannot express on their own:
 *
 *   1. You cannot touch a role at or above your own highest. Equal does NOT
 *      pass — two peers must not be able to unmake each other, and a tie
 *      settled by whoever clicks first is not an authorisation model.
 *   2. You cannot grant a permission you do not hold. Without this, ManageRoles
 *      is a single hop to Administrator: make a role with every bit, assign it
 *      to yourself. The owner is exempt because they already hold everything.
 */

const shapeRole = (r: any) => ({
  id:          r._id.toString(),
  name:        r.name,
  // Checked again on the way out: rows written before colours were checked
  // can still hold any text, and every app binds this into CSS.
  color:       readColour(r.color) || null,
  position:    r.position,
  permissions: r.permissions,
  hoist:       r.hoist,
  mentionable: r.mentionable,
  isEveryone:  r.isEveryone,
})

/**
 * What the caller may do in this server: utils/access's loadAccess, the same
 * resolution every other controller uses. This file used to carry its own copy
 * — and its own @everyone creator, without the duplicate-key recovery, so the
 * first requests to reach a server older than roles together 409'd.
 *
 * `highestPosition` is -1 for a member with no roles beyond @everyone, NOT 0:
 * @everyone sits at position 0, and a strict `>` comparison must not let a
 * member with nothing manage the role every member holds.
 */
type Actor = Pick<ServerAccess, 'isOwner' | 'highestPosition'> & { bits: bigint }
const actorContext = async (server: any, userId: string): Promise<Actor> => {
  const a = await loadAccess(server, userId)
  return { isOwner: a.isOwner, bits: a.base, highestPosition: a.highestPosition }
}

/**
 * A role colour: `#rrggbb`, stored lower-case, or null for none.
 *
 * Checked because it is bound straight into CSS. Any string used to be stored,
 * and `url(https://…)` as a role's colour makes every app that draws the role
 * fetch that address — a tracking pixel with the whole server's IPs on it.
 * Returns undefined when absent, false when unacceptable.
 */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i
const readColour = (raw: unknown): string | null | undefined | false => {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== 'string' || !HEX_COLOUR.test(raw)) return false
  return raw.toLowerCase()
}
const BAD_COLOUR = 'A role colour is a hex value like #3498db'

/**
 * Every role's position, to every member, after positions moved — and a
 * refetch for each member whose rank moved with them, so their own app stops
 * judging what they may edit by the rank they used to have.
 */
export const announcePositions = async (server: any, movedRoleIds: string[]) => {
  const sid = server._id.toString()
  const roles = await Role.find({ server: server._id }).select('_id position').lean()
  emitToServer(server, 'roles:reordered', {
    serverId: sid,
    positions: Object.fromEntries(roles.map(r => [r._id.toString(), r.position])),
  })
  if (!movedRoleIds.length) return
  const moved = new Set(movedRoleIds)
  const fresh = await Server.findById(server._id).select('memberRoles').lean()
  const affected = (fresh?.memberRoles ?? [])
    .filter((e: any) => (e.roles ?? []).some((r: any) => moved.has(r.toString())))
    .map((e: any) => e.user.toString())
  if (affected.length) await refreshChannelAccess(server._id, { only: affected })
}

/** Refuse anything the actor is not itself holding. Owners hold everything. */
const grantable = (actor: Actor, wanted: bigint): boolean =>
  actor.isOwner || (wanted & ~actor.bits) === 0n

export const listRoles = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    await ensureEveryone(server._id)
    const roles = await Role.find({ server: server._id }).sort({ position: -1, _id: 1 })
    res.json({ roles: roles.map(shapeRole) })
  } catch (e) { next(e) }
}

/**
 * Everything that reads ranks and then moves them runs under the server's lock
 * (channelsController's, so channel and role writes queue together), reading
 * inside it. Two moderators creating at once each read the same ranks and each
 * shifted them by one, leaving two roles on one rank; the role count could
 * overshoot MAX_ROLES the same way. Per-process, as that lock documents.
 */
type Refusal = { refuse: [number, string] }
const refuse = (status: number, message: string): Refusal => ({ refuse: [status, message] })

export const createRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return

    const name = wellFormed(String(req.body.name ?? '').trim()) || 'new role'
    if (name.length > MAX_ROLE_NAME) { res.status(400).json({ message: 'That name is too long' }); return }
    const color = readColour(req.body.color)
    if (color === false) { res.status(400).json({ message: BAD_COLOUR }); return }

    const result = await withServerLock(server._id.toString(), async () => {
      const current = await Server.findById(server._id)
      if (!current) return refuse(404, 'Server not found')
      const actor = await actorContext(current, req.user!.sub)
      if (!actor.isOwner && !has(actor.bits, 'ManageRoles')) {
        return refuse(403, 'You need Manage Roles to do that')
      }

      const count = await Role.countDocuments({ server: server._id })
      if (count >= MAX_ROLES) return refuse(409, `A server can have at most ${MAX_ROLES} roles`)

      /*
       * A new role goes directly BELOW its creator's highest — never at it
       * (equal does not pass, so they could not edit what they had just made)
       * and never above (privilege escalation with extra steps). Someone whose
       * roles stop at @everyone has nowhere below them to put one.
       */
      if (!actor.isOwner && actor.highestPosition < 1) {
        return refuse(403, 'A new role goes below your own, and you hold none')
      }

      // A new role starts from @everyone's set — never from nothing, which is
      // a role that cannot see a channel or speak, and never what anyone meant.
      const everyone = await ensureEveryone(server._id)
      const wanted = (req.body.permissions !== undefined
        ? parseBits(req.body.permissions)
        : parseBits(everyone.permissions)) & ALL_PERMISSIONS
      if (!grantable(actor, wanted)) return refuse(403, 'You cannot grant a permission you do not have')

      /*
       * The owner's go on top. Anyone else's takes their own highest position,
       * and every role from there up moves one higher to make room — so the
       * order of everything already there is kept, and no two roles share a
       * rank. Picking a free number below instead put the new role ON an
       * existing one whenever the gap was taken.
       */
      let position: number
      let moved: Types.ObjectId[] = []
      if (actor.isOwner) {
        const top = await Role.findOne({ server: server._id }).sort({ position: -1 })
        position = Math.max(1, (top?.position ?? 0) + 1)
      } else {
        position = actor.highestPosition
        moved = (await Role.find({ server: server._id, isEveryone: { $ne: true }, position: { $gte: position } })
          .select('_id').lean()).map(r => r._id)
        if (moved.length) {
          await Role.updateMany({ _id: { $in: moved }, server: server._id }, { $inc: { position: 1 } })
        }
      }

      try {
        const role = await Role.create({
          server:      server._id,
          name,
          color:       color ?? null,
          position,
          permissions: serializeBits(wanted),
          hoist:       !!req.body.hoist,
          mentionable: !!req.body.mentionable,
        })
        return { role, moved: moved.map(String) }
      } catch (e) {
        // Room was made for a role that never arrived: close it again, or
        // every role above sits one rank higher than anyone was told.
        if (moved.length) {
          await Role.updateMany({ _id: { $in: moved }, server: server._id }, { $inc: { position: -1 } })
        }
        throw e
      }
    })
    if ('refuse' in result) { res.status(result.refuse[0]).json({ message: result.refuse[1] }); return }

    const shaped = shapeRole(result.role)
    emitToServer(server, 'role:created', { serverId: server._id.toString(), role: shaped })
    // The role exists from here on; a failure telling people about the ranks
    // it moved must not turn its creation into a 500.
    if (result.moved.length) {
      try { await announcePositions(server, result.moved) }
      catch (e) { console.error('[createRole] announcing positions', e) }
    }
    res.status(201).json({ role: shaped })
  } catch (e) { next(e) }
}

/**
 * Put every role except @everyone in the order given, highest first.
 *
 * The body is the whole list, not one move: the client drags in its own copy,
 * and a list that no longer matches the roles stored (one made or deleted
 * meanwhile) is refused rather than guessed at. Positions are then renumbered
 * n…1 above @everyone, which also mends two roles sharing a rank.
 *
 * Someone who is not the owner may only reorder what is below their own
 * highest role: the roles at or above it must stay exactly where they are, at
 * the head of the list. That is the same rule as editing a role, applied to a
 * move — otherwise lifting a role over your own is escalation.
 */
export const reorderRoles = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const loaded = await loadServer(req, res); if (!loaded) return
    const wanted: unknown = req.body?.order
    if (!Array.isArray(wanted) || !wanted.every(id => typeof id === 'string')) {
      res.status(400).json({ message: 'Send the roles as a list of ids' }); return
    }
    const ids = wanted as string[]
    if (new Set(ids).size !== ids.length) { res.status(400).json({ message: 'A role appears twice' }); return }

    const result = await withServerLock(loaded._id.toString(), async () => {
      const server = await Server.findById(loaded._id)
      if (!server) return refuse(404, 'Server not found')
      const actor = await actorContext(server, req.user!.sub)
      const current = await Role.find({ server: server._id, isEveryone: { $ne: true } }).sort({ position: -1, _id: 1 })

      const known = new Set(current.map(r => r._id.toString()))
      if (ids.length !== current.length || ids.some(id => !known.has(id))) {
        return refuse(409, 'That list is out of date — reopen the server and try again')
      }

      if (!actor.isOwner) {
        if (!has(actor.bits, 'ManageRoles')) return refuse(403, 'You need Manage Roles to do that')
        const k = current.filter(r => r.position >= actor.highestPosition).length
        if (ids.slice(0, k).some((id, i) => id !== current[i]._id.toString())) {
          return refuse(403, 'You can only move roles below your own')
        }
      }

      const n = ids.length
      const byId = new Map(current.map(r => [r._id.toString(), r]))
      const changes = ids.flatMap((id, i) => {
        const role = byId.get(id)!
        return role.position === n - i ? [] : [{ role, position: n - i }]
      })
      if (changes.length) {
        await Role.bulkWrite(changes.map(c => ({
          updateOne: { filter: { _id: c.role._id, server: server._id }, update: { $set: { position: c.position } } },
        })))
      }
      return { server, moved: changes.map(c => c.role._id.toString()) }
    })
    if ('refuse' in result) { res.status(result.refuse[0]).json({ message: result.refuse[1] }); return }

    if (result.moved.length) {
      try { await announcePositions(result.server, result.moved) }
      catch (e) { console.error('[reorderRoles] announcing positions', e) }
    }
    const roles = await Role.find({ server: result.server._id }).sort({ position: -1, _id: 1 })
    res.json({ roles: roles.map(shapeRole) })
  } catch (e) { next(e) }
}

export const updateRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const loaded = await loadServer(req, res); if (!loaded) return
    const { rid } = req.params
    if (!Types.ObjectId.isValid(rid)) { res.status(404).json({ message: 'Role not found' }); return }

    // Read, authorised, saved and announced inside the lock, like deleteRole:
    // a debounced PATCH that raced a reorder used to emit role:updated with the
    // position it read before the reorder, and every client re-sorted the role
    // back to where it was.
    const result = await withServerLock(loaded._id.toString(), async () => {
      const server = await Server.findById(loaded._id)
      if (!server) return refuse(404, 'Server not found')
      const role = await Role.findOne({ _id: rid, server: server._id })
      if (!role) return refuse(404, 'Role not found')

      const actor = await actorContext(server, req.user!.sub)
      if (!canManageRole(
        { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
        role.position,
      )) {
        return refuse(403, 'That role is above yours')
      }

      if (req.body.name !== undefined) {
        // @everyone is the floor everything else sits on; renaming it would make
        // every mention and every permission table read as something it is not.
        if (role.isEveryone) return refuse(400, '@everyone cannot be renamed')
        const name = wellFormed(String(req.body.name).trim())
        if (!name || name.length > MAX_ROLE_NAME) return refuse(400, 'Give the role a name')
        role.name = name
      }
      if (req.body.color !== undefined) {
        if (role.isEveryone) return refuse(400, '@everyone cannot have a colour')
        const color = readColour(req.body.color)
        if (color === false) return refuse(400, BAD_COLOUR)
        role.color = color ?? null
      }
      if (req.body.permissions !== undefined) {
        const wanted = parseBits(req.body.permissions)
        if (!grantable(actor, wanted)) {
          return refuse(403, 'You cannot grant a permission you do not have')
        }
        // Nor take away what you could not give: without this, a moderator could
        // strip a permission from a role, leaving it unrecoverable by them.
        const removed = parseBits(role.permissions) & ~wanted
        if (!grantable(actor, removed)) {
          return refuse(403, 'You cannot remove a permission you do not have')
        }
        role.permissions = serializeBits(wanted & ALL_PERMISSIONS)
      }
      if (req.body.hoist !== undefined)       role.hoist = !!req.body.hoist
      if (req.body.mentionable !== undefined) role.mentionable = !!req.body.mentionable

      await role.save()
      emitToServer(server, 'role:updated', { serverId: server._id.toString(), role: shapeRole(role) })
      return { server, role }
    })
    if ('refuse' in result) { res.status(result.refuse[0]).json({ message: result.refuse[1] }); return }

    // A role's bits reach every channel through resolution — View Channels
    // most of all — so who sees what may just have changed.
    if (req.body.permissions !== undefined) await refreshChannelAccess(result.server._id)
    res.json({ role: shapeRole(result.role) })
  } catch (e) { next(e) }
}

export const deleteRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const { rid } = req.params
    if (!Types.ObjectId.isValid(rid)) { res.status(404).json({ message: 'Role not found' }); return }

    const result = await withServerLock(server._id.toString(), async () => {
      const role = await Role.findOne({ _id: rid, server: server._id })
      if (!role) return refuse(404, 'Role not found')
      if (role.isEveryone) return refuse(400, '@everyone cannot be deleted')

      const current = await Server.findById(server._id)
      if (!current) return refuse(404, 'Server not found')
      const actor = await actorContext(current, req.user!.sub)
      if (!canManageRole(
        { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
        role.position,
      )) {
        return refuse(403, 'That role is above yours')
      }

      // Who holds it, read inside the lock just before the pull — a holder
      // assigned after the request began is a holder too.
      const holderIds = (current.memberRoles ?? [])
        .filter((e: any) => (e.roles ?? []).some((r: any) => r.toString() === rid))
        .map((e: any) => e.user.toString())

      await role.deleteOne()
      // Take it off everyone who held it, in the same breath. A dangling role
      // id in memberRoles would resolve to nothing today and to whatever
      // reuses that id tomorrow.
      await Server.updateOne(
        { _id: server._id },
        { $pull: { 'memberRoles.$[].roles': role._id } },
      )
      return { holderIds }
    })
    if ('refuse' in result) { res.status(result.refuse[0]).json({ message: result.refuse[1] }); return }

    /*
     * Everyone who held it may have a new rank, and every app gates moderation
     * rows on rank. Sent once, in the deletion itself — each holder's
     * remaining roles and rank, read back fresh so it describes what is
     * stored. One `member:roles` per holder was holders × members emits.
     */
    const holders: { userId: string; roles: string[]; highestPosition: number }[] = []
    if (result.holderIds.length) {
      const wanted = new Set(result.holderIds)
      const fresh = await Server.findById(server._id).select('memberRoles').lean()
      const entries = (fresh?.memberRoles ?? []).filter((e: any) => wanted.has(e.user.toString()))
      const remaining = await Role.find({
        server: server._id,
        _id: { $in: entries.flatMap((e: any) => e.roles ?? []) },
      }).select('_id position').lean()
      const positionOf = new Map(remaining.map(r => [r._id.toString(), r.position]))
      for (const e of entries as any[]) {
        const ids = (e.roles ?? []).map((r: any) => r.toString()).filter((id: string) => positionOf.has(id))
        holders.push({
          userId: e.user.toString(),
          roles: ids,
          highestPosition: ids.length ? Math.max(...ids.map((id: string) => positionOf.get(id)!)) : -1,
        })
      }
    }
    emitToServer(server, 'role:deleted', { serverId: server._id.toString(), roleId: rid, holders })

    // Whatever it granted, and any overwrite naming it, stopped applying —
    // for the people who held it, and only them.
    if (result.holderIds.length) await refreshChannelAccess(server._id, { only: result.holderIds })
    res.json({ ok: true })
  } catch (e) { next(e) }
}

/**
 * Store one member's role set, atomically, and only while they are a member.
 *
 * The membership check above reads a document that can already be stale, and
 * the write used to trust it: a member who left in between got a fresh entry
 * pushed anyway — an orphan that hands the roles back if that account ever
 * rejoins, the exact thing removeMember pulls all three arrays at once to
 * prevent. And two first assignments meeting each pushed one, leaving the
 * member with two entries that different readers resolve differently.
 *
 * So every write carries `members: uid` in its filter, and the push only
 * lands while no entry exists. Without transactions this is the whole
 * guarantee: each step is one atomic document update.
 *
 *   1. Replace the entry if there is one.
 *   2. Otherwise add one — only if there still is none.
 *   3. If that lost a race to another first assignment, replace again.
 *
 * False when they are no longer a member.
 */
const writeMemberRoles = async (
  serverId: Types.ObjectId, uid: string, ids: Types.ObjectId[],
): Promise<boolean> => {
  const user = new Types.ObjectId(uid)
  const replace = () => Server.updateOne(
    { _id: serverId, members: user, 'memberRoles.user': user },
    { $set: { 'memberRoles.$[e].roles': ids } },
    { arrayFilters: [{ 'e.user': user }] },
  )
  if ((await replace()).matchedCount) return true
  const added = await Server.updateOne(
    { _id: serverId, members: user, 'memberRoles.user': { $ne: user } },
    { $push: { memberRoles: { user, roles: ids } } },
  )
  if (added.matchedCount) return true
  return (await replace()).matchedCount > 0
}

/**
 * Give or take a role from one member.
 *
 * Two separate checks, and both matter: the ROLE must be below the actor
 * (canManageRole), and so must the TARGET's highest role. Without the second, a
 * moderator could not edit an admin's roles directly but could hand an admin a
 * junk role — or, worse, be handed one themselves by a peer.
 */
export const setMemberRoles = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const loaded = await loadServer(req, res); if (!loaded) return
    const { uid } = req.params
    if (!Types.ObjectId.isValid(uid)) { res.status(404).json({ message: 'Member not found' }); return }

    // Under the lock, like every other write that reads ranks first: a role
    // deleted or moved between this read and the write below would otherwise
    // be judged on where it used to be.
    const outcome = await withServerLock(loaded._id.toString(), async () => {
      const server = await Server.findById(loaded._id)
      if (!server) return refuse(404, 'Member not found')
      if (!server.members.some((m: any) => m.toString() === uid)) return refuse(404, 'Member not found')

      const actor = await actorContext(server, req.user!.sub)
      if (!actor.isOwner && !has(actor.bits, 'ManageRoles')) {
        return refuse(403, 'You need Manage Roles to do that')
      }

      // The owner's roles are theirs alone. An administrator holds every bit, so
      // only an explicit ownership check stops this.
      if (server.owner.toString() === uid && !actor.isOwner) {
        return refuse(403, 'You cannot change the owner’s roles')
      }

      const wanted: string[] = Array.isArray(req.body.roles) ? req.body.roles.map(String) : []
      const valid = wanted.filter(id => Types.ObjectId.isValid(id))
      const roles = await Role.find({ _id: { $in: valid }, server: server._id })
      if (roles.length !== valid.length) { return refuse(400, 'Unknown role') }
      // @everyone is held implicitly by every member; storing it would be a fact
      // that can go stale, and removing it would be meaningless.
      if (roles.some(r => r.isEveryone)) {
        return refuse(400, '@everyone is not assignable')
      }

      const target = await actorContext(server, uid)
      if (!actor.isOwner && target.highestPosition >= actor.highestPosition) {
        return refuse(403, 'That member outranks you')
      }
      for (const r of roles) {
        if (!canManageRole(
          { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
          r.position,
        )) {
          return refuse(403, `“${r.name}” is above your highest role`)
        }
      }

      const ids = roles.map(r => r._id)
      if (!await writeMemberRoles(server._id, uid, ids)) return refuse(404, 'Member not found')

      /*
       * A role deleted between the read above and that write would now sit on
       * the member, dangling. deleteRole always removes the role before pulling
       * it from holders, so a role missing here is one whose pull may already
       * have run — take it off now. This holds across processes, where the lock
       * does not reach.
       */
      const still = new Set((await Role.find({ _id: { $in: ids }, server: server._id }).select('_id').lean())
        .map(r => r._id.toString()))
      const gone = ids.filter(id => !still.has(id.toString()))
      if (gone.length) {
        await Server.updateOne(
          { _id: server._id },
          { $pull: { 'memberRoles.$[e].roles': { $in: gone } } },
          { arrayFilters: [{ 'e.user': new Types.ObjectId(uid) }] },
        )
      }
      const kept = roles.filter(r => still.has(r._id.toString()))
      return { server, kept }
    })
    if ('refuse' in outcome) { res.status(outcome.refuse[0]).json({ message: outcome.refuse[1] }); return }
    const { server, kept: roles } = outcome

    /*
     * Their new rank travels with their new roles.
     *
     * Every client gates moderation rows on a member's highest position, and a
     * role change is exactly what moves it. Sending only the ids would leave
     * each client holding a rank that no longer matches the roles beside it —
     * showing a Server Mute row over somebody just promoted above the viewer —
     * until the member list happened to be refetched. -1 for nobody, matching
     * ServerAccess.highestPosition.
     */
    const highestPosition = roles.length ? Math.max(...roles.map(r => r.position)) : -1
    emitToServer(server, 'member:roles', {
      serverId: server._id.toString(),
      userId: uid,
      roles: roles.map(r => r._id.toString()),
      highestPosition,
    })
    // Only this member's view can have moved. The refetch this triggers is also
    // how their own client learns its new permissions — `member:roles` carries
    // role ids and a rank, not the bits those roles resolve to.
    await refreshChannelAccess(server._id, { only: [uid] })
    res.json({ ok: true, roles: roles.map(r => r._id.toString()), highestPosition })
  } catch (e) { next(e) }
}
