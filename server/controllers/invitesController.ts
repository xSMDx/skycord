import { Types } from 'mongoose'
import type { Request, Response, NextFunction } from 'express'
import { Server, MAX_SERVER_MEMBERS } from '../models/Server'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { ServerInvite } from '../models/ServerInvite'
import { User } from '../models/User'
import { generateInviteCode } from '../utils/inviteCode'
import {
  loadServer, requireOwner, shapeServer, shapeChannel, shapeCategory, emitToServer,
  serverDetailFor, enterChannelRooms, undoJoinIfBanned, BANNED_MESSAGE,
} from './serversController'
import * as bans from '../utils/bans'
import { effectiveStatus } from '../state/presence'
import { getIO } from '../sockets/chatSocket'
import { requirePerm } from '../utils/access'
import { loadRoomAccess } from '../utils/voiceAccess'
import { markRead, serverBaseline } from '../utils/unread'

const DAY = 24 * 60 * 60 * 1000
const expiryFor = (v: unknown): Date | null =>
  v === 'never' ? null : v === '7d' ? new Date(Date.now() + 7 * DAY) : new Date(Date.now() + DAY)

/**
 * Turn a `channel` from a request body into something storable.
 *
 * Mirrors `resolveCategory` in channelsController: an id that names a channel
 * of a DIFFERENT server is refused rather than quietly stored, because an
 * invite carrying a foreign channel would hand the joiner a destination they
 * cannot see inside a server they did not ask about.
 *
 * Voice only. A text channel is somewhere you read, not somewhere you can be,
 * so "land in it" has no meaning and the caller almost certainly made a
 * mistake worth hearing about.
 *
 * Returns `undefined` when the value is unusable, which the caller turns into
 * a 400 — distinct from `null`, which is a legitimate "no destination".
 */
const resolveInviteChannel = async (
  raw: unknown, serverId: string, userId: string,
): Promise<Types.ObjectId | null | undefined> => {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !Types.ObjectId.isValid(raw)) return undefined
  // A voice channel of this server that the person can see. One they cannot
  // is answered as if it did not exist: the invite carries its name.
  const room = await loadRoomAccess(raw)
  if (!room || room.serverId !== serverId || !room.of(userId).view) return undefined
  return new Types.ObjectId(raw)
}

/**
 * The invite's destination, resolved for a reader.
 *
 * Null when there was never one AND when the channel has since been deleted:
 * an invite outlives the rooms inside it, and a dangling id must degrade to a
 * plain server invite rather than to an error. Callers rely on that — the
 * join path keeps its primary promise (the server) either way.
 */
const inviteChannel = async (id: unknown): Promise<{ id: string; name: string } | null> => {
  if (!id) return null
  const ch = await Channel.findById(id as any).select('name').lean()
  return ch ? { id: (ch as any)._id.toString(), name: (ch as any).name } : null
}

const shapeInvite = (i: any, inviter?: any, channel: { id: string; name: string } | null = null) => ({
  code:      i.code,
  uses:      i.uses,
  expiresAt: i.expiresAt ?? null,
  createdAt: i.createdAt,
  inviter:   inviter ? { id: inviter._id.toString(), username: inviter.username } : null,
  channel,
})

export const createInvite = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'CreateInvite', res)) return

    // base64url of 6 bytes; retry on the vanishingly rare collision.
    let code = generateInviteCode()
    for (let i = 0; i < 5 && await ServerInvite.exists({ code }); i++) code = generateInviteCode()

    const channel = await resolveInviteChannel(req.body.channel, server._id.toString(), req.user!.sub)
    if (channel === undefined) {
      res.status(400).json({ message: 'That voice channel is not part of this server' }); return
    }

    const invite = await ServerInvite.create({
      code, server: server._id, createdBy: req.user!.sub, expiresAt: expiryFor(req.body.expiry), channel,
    })
    res.status(201).json({
      invite: shapeInvite(invite, { _id: req.user!.sub, username: req.user!.username },
                          await inviteChannel(channel)),
    })
  } catch (err) { next(err) }
}

export const listInvites = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'ManageServer', res)) return

    const invites = await ServerInvite.find({ server: server._id }).sort({ createdAt: -1 }).lean()
    const users = await User.find({ _id: { $in: invites.map(i => i.createdBy) } })
      .select('username').lean()
    const byId = new Map(users.map((u: any) => [u._id.toString(), u]))
    res.json({ invites: invites.map(i => shapeInvite(i, byId.get(i.createdBy.toString()))) })
  } catch (err) { next(err) }
}

export const revokeInvite = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'ManageServer', res)) return
    await ServerInvite.deleteOne({ server: server._id, code: req.params.code })
    res.json({ ok: true })
  } catch (err) { next(err) }
}

/**
 * What a join screen needs, and nothing more. Deliberately omits the member
 * list and the channel list: the caller is not a member yet, and a preview
 * that leaked either would make an invite code a directory of who is inside.
 */
export const previewInvite = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const invite = await ServerInvite.findOne({ code: req.params.code })
    if (!invite) { res.status(404).json({ message: 'That invite does not exist' }); return }
    if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ message: 'This invite has expired' }); return
    }
    const server = await Server.findById(invite.server)
    if (!server) { res.status(404).json({ message: 'That server no longer exists' }); return }

    const userId = req.user!.sub
    res.json({
      server: {
        id:          server._id.toString(),
        name:        server.name,
        icon:        server.icon ?? null,
        iconCrop:    server.iconCrop ?? null,
        bannerColor: server.bannerColor ?? null,
        description: server.description ?? null,
        memberCount: server.members.length,
      },
      alreadyMember: server.members.some(m => m.toString() === userId),
      full:          server.members.length >= MAX_SERVER_MEMBERS,
      // The join card swaps its button for "You are banned from this server".
      banned:        await bans.isBanned(server._id, userId),
      // Null once the channel has been deleted — the card must not promise a
      // room that is gone.
      channel:       await inviteChannel((invite as any).channel),
    })
  } catch (err) { next(err) }
}

/**
 * Join. Expired, revoked and full are three different problems and get three
 * different answers — a single generic failure would leave the user guessing.
 *
 * The membership check-and-add is a single atomic `updateOne`, not a plain
 * document read/push/save. Two concurrent joins (two users racing the cap,
 * or one user double-clicking the same link) would otherwise both read the
 * same pre-write state, both pass their checks, and both write — breaching
 * the cap or duplicating the member id. A transaction isn't available (this
 * Mongo is a standalone instance, no replica set), and a per-process lock
 * like `withServerLock` isn't needed either: the invariant lives entirely
 * inside one document, so a single conditional update closes it completely
 * — and unlike an in-process lock, it still holds if this API ever runs as
 * more than one process.
 */
export const joinViaInvite = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.sub
    const invite = await ServerInvite.findOne({ code: req.params.code })
    if (!invite) { res.status(404).json({ message: 'That invite does not exist' }); return }
    if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ message: 'This invite has expired' }); return
    }

    let server = await Server.findById(invite.server)
    if (!server) { res.status(404).json({ message: 'That server no longer exists' }); return }

    const alreadyBefore = server.members.some(m => m.toString() === userId)
    let joined = false

    if (!alreadyBefore) {
      // BEFORE the atomic update, so a ban is never reported as "full" (the
      // update's filter cannot say why it failed to match).
      if (await bans.isBanned(server._id, userId)) {
        res.status(403).json({ message: BANNED_MESSAGE }); return
      }
      // Matches only if the caller isn't already a member AND the server
      // isn't at the cap (the guard checks that the slot one below the cap
      // doesn't exist, i.e. current length < MAX_SERVER_MEMBERS). One round
      // trip, no window between the check and the write.
      const upd = await Server.updateOne(
        {
          _id: invite.server,
          members: { $ne: userId },
          [`members.${MAX_SERVER_MEMBERS - 1}`]: { $exists: false },
        },
        { $addToSet: { members: userId } }
      )

      if (upd.modifiedCount === 1) {
        // A ban that landed between the check above and this write. Before
        // the use is counted, so an undone join is not an invite use.
        if (await undoJoinIfBanned(server, userId)) {
          res.status(403).json({ message: BANNED_MESSAGE }); return
        }
        joined = true
        // What was said before they came (or while they were gone) is not unread.
        await markRead(userId, serverBaseline(server._id.toString()))
        // Atomic $inc, not read/modify/write: two different users joining
        // concurrently would otherwise both read uses=0 and both write 1,
        // under-counting by one.
        await ServerInvite.updateOne({ _id: invite._id }, { $inc: { uses: 1 } })
        const fresh = await Server.findById(invite.server) ?? server
        server = fresh

        const joiner = await User.findById(userId)
          .select('username displayName avatar avatarCrop status statusUntil').lean()
        if (joiner) {
          emitToServer(fresh, 'server:memberJoined', {
            serverId: fresh._id.toString(),
            member: {
              id:          userId,
              username:    (joiner as any).username,
              displayName: (joiner as any).displayName,
              avatar:      (joiner as any).avatar ?? null,
              avatarCrop:  (joiner as any).avatarCrop ?? null,
              // Computed, never the stored column.
              status:      effectiveStatus((joiner as any).status, userId, (joiner as any).statusUntil),
              isOwner:     false,
            },
          })
        }
      } else {
        // No match: either this user is already a member (lost a race to
        // another request adding them — a double-click) or the server is
        // full. Re-read to tell those apart; only one of them is a 409.
        const fresh = await Server.findById(invite.server)
        if (!fresh) { res.status(404).json({ message: 'That server no longer exists' }); return }
        server = fresh
        const nowMember = server.members.some(m => m.toString() === userId)
        if (!nowMember) {
          res.status(409).json({ message: 'This server is full' }); return
        }
        // Else: someone else's concurrent request already added this same
        // user — fall through to the idempotent 200 below, same as if they
        // had already been a member before this request started.
      }
    }

    // This response is the ONLY detail payload a joining member gets: the
    // client folds it in with the same `receiveDetail` that consumes
    // GET /servers/:sid and caches it, so it is built by the same function.
    // Anything missing here stays missing until a reload — categories once
    // were, and every channel rendered flat; `me` was, and the joiner had no
    // permissions on the client. It also carries only the channels this
    // member may see, where it used to carry every one.
    const { body, viewable } = await serverDetailFor(server, userId)

    // A member who joins while already connected must start RECEIVING this
    // server's channels immediately, not only after a reconnect — their
    // sockets joined rooms once, at connect time, before this membership
    // existed. Only the rooms of channels they may see. Gated on `joined`
    // (true only for a genuine new join here), never for the idempotent
    // "already a member" / lost-the-race branches above, whose sockets are
    // already in the right rooms.
    const refused = joined ? await enterChannelRooms(server, userId, viewable) : null
    if (refused) {
      // Counted above, and the join did not stand.
      await ServerInvite.updateOne({ _id: invite._id }, { $inc: { uses: -1 } })
      res.status(403).json({ message: refused }); return
    }

    res.json({
      ...body,
      joined,
      // Returned for an already-member too: there is no join to perform, but
      // the destination is the whole point of the link.
      channel: await inviteChannel((invite as any).channel),
    })
  } catch (err) { next(err) }
}
