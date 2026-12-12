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
  color:       r.color,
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
    const roles = await Role.find({ server: server._id }).sort({ position: -1 })
    res.json({ roles: roles.map(shapeRole) })
  } catch (e) { next(e) }
}

export const createRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const actor = await actorContext(server, req.user!.sub)
    if (!actor.isOwner && !has(actor.bits, 'ManageRoles')) {
      res.status(403).json({ message: 'You need Manage Roles to do that' }); return
    }

    const count = await Role.countDocuments({ server: server._id })
    if (count >= MAX_ROLES) {
      res.status(409).json({ message: `A server can have at most ${MAX_ROLES} roles` }); return
    }

    /*
     * A new role goes directly BELOW its creator's highest — never at it (equal
     * does not pass, so they could not edit what they had just made) and never
     * above (privilege escalation with extra steps). Someone whose roles stop
     * at @everyone has nowhere below them to put one.
     */
    if (!actor.isOwner && actor.highestPosition < 1) {
      res.status(403).json({ message: 'A new role goes below your own, and you hold none' }); return
    }

    const name = wellFormed(String(req.body.name ?? '').trim()) || 'new role'
    if (name.length > MAX_ROLE_NAME) { res.status(400).json({ message: 'That name is too long' }); return }
    const color = readColour(req.body.color)
    if (color === false) { res.status(400).json({ message: BAD_COLOUR }); return }

    // A new role starts from @everyone's set — never from nothing, which is a
    // role that cannot see a channel or speak, and never what anyone meant.
    const everyone = await ensureEveryone(server._id)
    const wanted = (req.body.permissions !== undefined
      ? parseBits(req.body.permissions)
      : parseBits(everyone.permissions)) & ALL_PERMISSIONS
    if (!grantable(actor, wanted)) {
      res.status(403).json({ message: 'You cannot grant a permission you do not have' }); return
    }

    /*
     * The owner's go on top. Anyone else's takes their own highest position,
     * and every role from there up moves one higher to make room — so the
     * order of everything already there is kept, and no two roles share a
     * rank. Picking a free number below instead put the new role ON an
     * existing one whenever the gap was taken.
     */
    let position: number
    let moved: string[] = []
    if (actor.isOwner) {
      const top = await Role.findOne({ server: server._id }).sort({ position: -1 })
      position = Math.max(1, (top?.position ?? 0) + 1)
    } else {
      position = actor.highestPosition
      const above = await Role.find({ server: server._id, isEveryone: { $ne: true }, position: { $gte: position } })
        .select('_id').lean()
      moved = above.map(r => r._id.toString())
      if (moved.length) {
        await Role.updateMany(
          { _id: { $in: above.map(r => r._id) }, server: server._id },
          { $inc: { position: 1 } },
        )
      }
    }

    const role = await Role.create({
      server:      server._id,
      name,
      color:       color ?? null,
      position,
      permissions: serializeBits(wanted),
      hoist:       !!req.body.hoist,
      mentionable: !!req.body.mentionable,
    })

    emitToServer(server, 'role:created', { serverId: server._id.toString(), role: shapeRole(role) })
    if (moved.length) await announcePositions(server, moved)
    res.status(201).json({ role: shapeRole(role) })
  } catch (e) { next(e) }
}

export const updateRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const { rid } = req.params
    if (!Types.ObjectId.isValid(rid)) { res.status(404).json({ message: 'Role not found' }); return }
    const role = await Role.findOne({ _id: rid, server: server._id })
    if (!role) { res.status(404).json({ message: 'Role not found' }); return }

    const actor = await actorContext(server, req.user!.sub)
    if (!canManageRole(
      { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
      role.position,
    )) {
      res.status(403).json({ message: 'That role is above yours' }); return
    }

    if (req.body.name !== undefined) {
      // @everyone is the floor everything else sits on; renaming it would make
      // every mention and every permission table read as something it is not.
      if (role.isEveryone) { res.status(400).json({ message: '@everyone cannot be renamed' }); return }
      const name = wellFormed(String(req.body.name).trim())
      if (!name || name.length > MAX_ROLE_NAME) { res.status(400).json({ message: 'Give the role a name' }); return }
      role.name = name
    }
    if (req.body.color !== undefined) {
      if (role.isEveryone) { res.status(400).json({ message: '@everyone cannot have a colour' }); return }
      const color = readColour(req.body.color)
      if (color === false) { res.status(400).json({ message: BAD_COLOUR }); return }
      role.color = color ?? null
    }
    if (req.body.permissions !== undefined) {
      const wanted = parseBits(req.body.permissions)
      if (!grantable(actor, wanted)) {
        res.status(403).json({ message: 'You cannot grant a permission you do not have' }); return
      }
      // Nor take away what you could not give: without this, a moderator could
      // strip a permission from a role, leaving it unrecoverable by them.
      const removed = parseBits(role.permissions) & ~wanted
      if (!grantable(actor, removed)) {
        res.status(403).json({ message: 'You cannot remove a permission you do not have' }); return
      }
      role.permissions = serializeBits(wanted & ALL_PERMISSIONS)
    }
    if (req.body.hoist !== undefined)       role.hoist = !!req.body.hoist
    if (req.body.mentionable !== undefined) role.mentionable = !!req.body.mentionable

    await role.save()
    emitToServer(server, 'role:updated', { serverId: server._id.toString(), role: shapeRole(role) })
    // A role's bits reach every channel through resolution — View Channels
    // most of all — so who sees what may just have changed.
    if (req.body.permissions !== undefined) await refreshChannelAccess(server._id)
    res.json({ role: shapeRole(role) })
  } catch (e) { next(e) }
}

export const deleteRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const { rid } = req.params
    if (!Types.ObjectId.isValid(rid)) { res.status(404).json({ message: 'Role not found' }); return }
    const role = await Role.findOne({ _id: rid, server: server._id })
    if (!role) { res.status(404).json({ message: 'Role not found' }); return }
    if (role.isEveryone) { res.status(400).json({ message: '@everyone cannot be deleted' }); return }

    const actor = await actorContext(server, req.user!.sub)
    if (!canManageRole(
      { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
      role.position,
    )) {
      res.status(403).json({ message: 'That role is above yours' }); return
    }

    await role.deleteOne()
    // Take it off everyone who held it, in the same breath. A dangling role id
    // in memberRoles would resolve to nothing today and to whatever reuses that
    // id tomorrow.
    await Server.updateOne(
      { _id: server._id },
      { $pull: { 'memberRoles.$[].roles': role._id } },
    )

    emitToServer(server, 'role:deleted', { serverId: server._id.toString(), roleId: rid })

    /*
     * Everyone who held it may have a new rank, and every app gates moderation
     * rows on rank. Said the way an assignment says it — `member:roles` with
     * the rank included — read back fresh, so it describes what is stored.
     */
    const fresh = await Server.findById(server._id).select('memberRoles').lean()
    const holders = (fresh?.memberRoles ?? []).filter((e: any) =>
      (server.memberRoles ?? []).some((old: any) =>
        old.user.toString() === e.user.toString()
        && (old.roles ?? []).some((r: any) => r.toString() === rid)))
    if (holders.length) {
      const remaining = await Role.find({
        server: server._id,
        _id: { $in: holders.flatMap((e: any) => e.roles ?? []) },
      }).select('_id position').lean()
      const positionOf = new Map(remaining.map(r => [r._id.toString(), r.position]))
      for (const e of holders as any[]) {
        const ids = (e.roles ?? []).map((r: any) => r.toString()).filter((id: string) => positionOf.has(id))
        emitToServer(server, 'member:roles', {
          serverId: server._id.toString(),
          userId: e.user.toString(),
          roles: ids,
          highestPosition: ids.length ? Math.max(...ids.map((id: string) => positionOf.get(id)!)) : -1,
        })
      }
    }
    // Whatever it granted, and any overwrite naming it, stopped applying.
    await refreshChannelAccess(server._id)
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
    const server = await loadServer(req, res); if (!server) return
    const { uid } = req.params
    if (!Types.ObjectId.isValid(uid)) { res.status(404).json({ message: 'Member not found' }); return }
    if (!server.members.some((m: any) => m.toString() === uid)) {
      res.status(404).json({ message: 'Member not found' }); return
    }

    const actor = await actorContext(server, req.user!.sub)
    if (!actor.isOwner && !has(actor.bits, 'ManageRoles')) {
      res.status(403).json({ message: 'You need Manage Roles to do that' }); return
    }

    // The owner's roles are theirs alone. An administrator holds every bit, so
    // only an explicit ownership check stops this.
    if (server.owner.toString() === uid && !actor.isOwner) {
      res.status(403).json({ message: 'You cannot change the owner’s roles' }); return
    }

    const wanted: string[] = Array.isArray(req.body.roles) ? req.body.roles.map(String) : []
    const valid = wanted.filter(id => Types.ObjectId.isValid(id))
    const roles = await Role.find({ _id: { $in: valid }, server: server._id })
    if (roles.length !== valid.length) { res.status(400).json({ message: 'Unknown role' }); return }
    // @everyone is held implicitly by every member; storing it would be a fact
    // that can go stale, and removing it would be meaningless.
    if (roles.some(r => r.isEveryone)) {
      res.status(400).json({ message: '@everyone is not assignable' }); return
    }

    const target = await actorContext(server, uid)
    if (!actor.isOwner && target.highestPosition >= actor.highestPosition) {
      res.status(403).json({ message: 'That member outranks you' }); return
    }
    for (const r of roles) {
      if (!canManageRole(
        { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.bits },
        r.position,
      )) {
        res.status(403).json({ message: `“${r.name}” is above your highest role` }); return
      }
    }

    const ids = roles.map(r => r._id)
    if (!await writeMemberRoles(server._id, uid, ids)) {
      res.status(404).json({ message: 'Member not found' }); return
    }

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
      roles: ids.map(i => i.toString()),
      highestPosition,
    })
    // Only this member's view can have moved. The refetch this triggers is also
    // how their own client learns its new permissions — `member:roles` carries
    // role ids and a rank, not the bits those roles resolve to.
    await refreshChannelAccess(server._id, { only: [uid] })
    res.json({ ok: true, roles: ids.map(i => i.toString()), highestPosition })
  } catch (e) { next(e) }
}
