import type { Request, Response, NextFunction } from 'express'
import { Types } from 'mongoose'
import { ServerBan } from '../models/ServerBan'
import { User } from '../models/User'
import { Channel } from '../models/Channel'
import { Message } from '../models/Message'
import { removeAttachmentsOf } from '../services/attachments'
import { getIO } from '../sockets/chatSocket'
import { loadServer, removeFromServer } from './serversController'
import { loadAccess, requirePerm } from '../utils/access'
import { canActOnMember } from '../permissions'
import { keyedLock } from '../utils/keyedLock'
import { readReason, tellFromServer, wasToldOfBan } from '../services/serverNotices'

/**
 * Bans. A ban is a record in its own collection plus the removal every kick
 * already does; the join paths read the record (see isBanned) so a removed
 * person cannot just walk back in with another invite.
 */

/** The windows the Ban dialog offers, in seconds. Anything else is a bad request. */
const DELETE_WINDOWS = [0, 3600, 21600, 43200, 86400, 259200, 604800]

/** Deleted per round trip; keeps one ban of a prolific poster from one huge `$in`. */
const DELETE_BATCH = 200

/**
 * Delete the target's channel messages in THIS server from the last `seconds`
 * seconds, announcing each so open clients drop it. Returns how many went.
 *
 * Channel messages only: a DM or group message is a conversation between
 * people, not part of the server, and is no business of a server ban. Scoped
 * by the server's own channel ids, never by author alone, so a message the
 * person wrote in another server is untouched.
 *
 * Each message is removed the way the socket `message:delete` handler removes
 * one: the document, then its attachments (the files must not outlive the
 * message), then `message:deleted` to the channel's room. Unlike that handler
 * nobody is excluded from the announcement: the moderator who banned them is
 * looking at the channel too, and gets no ack per message to hide it behind.
 * The banned person's own sockets already left the `chan:` rooms in
 * removeFromServer.
 */
export const deleteRecentChannelMessages = async (
  server: any, userId: string, seconds: number,
): Promise<number> => {
  if (!(seconds > 0)) return 0
  const channels = await Channel.find({ server: server._id }).select('_id').lean()
  if (!channels.length) return 0

  const since = new Date(Date.now() - seconds * 1000)
  const found = await Message.find({
    kind: 'channel',
    conversationId: { $in: channels.map(c => c._id.toString()) },
    authorId: userId,
    createdAt: { $gte: since },
  }).select('_id conversationId').lean()

  const io = getIO()
  for (let i = 0; i < found.length; i += DELETE_BATCH) {
    const batch = found.slice(i, i + DELETE_BATCH)
    await Message.deleteMany({ _id: { $in: batch.map(m => m._id) } })
    await Promise.all(batch.map(m => removeAttachmentsOf(m._id)))
    for (const m of batch) io?.to(`chan:${m.conversationId}`).emit('message:deleted', { messageId: m._id.toString() })
  }
  return found.length
}

/** Client shape for one ban row. */
const shapeBan = (ban: { reason?: string | null; createdAt: Date }, user: any, userId: string) => ({
  user: {
    id:          userId,
    // A deleted account still has a ban row; show a placeholder so the row
    // can be revoked rather than silently vanishing from the list.
    username:    user?.username ?? 'deleted',
    displayName: user?.displayName ?? 'Deleted user',
    avatar:      user?.avatar ?? null,
    avatarCrop:  user?.avatarCrop ?? null,
  },
  reason:    ban.reason ?? null,
  createdAt: ban.createdAt instanceof Date ? ban.createdAt.toISOString() : String(ban.createdAt),
})

/**
 * One ban or unban of a person in a server at a time. A ban is a record and a
 * message about it; lifting it between the two told the person "you can't
 * rejoin unless the ban is lifted" about a ban that no longer existed, with
 * nothing left to ever tell them otherwise. Its own lock, not the server's:
 * ending the person's call waits on a media server, and nobody else's work
 * should wait with it.
 */
const withBanLock = keyedLock()
const banKey = (server: { _id: Types.ObjectId }, target: string): string => `${server._id.toString()}:${target}`

/**
 * PUT /servers/:sid/bans/:uid — ban someone, member or not.
 *
 * Authorisation is canActOnMember with BanMembers, the same rule kicking uses:
 * the permission alone is not enough, the moderator must also outrank the
 * target, and the owner is unreachable even to an administrator. Yourself is
 * refused first with a clearer 400 (leaving is the way out of your own server).
 *
 * The record is written BEFORE the removal, so a rejoin racing this request
 * already meets the ban.
 */
export const banMember = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const me = req.user!.sub
    const target = req.params.uid
    if (!Types.ObjectId.isValid(target)) { res.status(400).json({ message: 'That is not a valid user' }); return }
    if (target === me) { res.status(400).json({ message: 'You cannot ban yourself' }); return }

    const { reason: rawReason, deleteMessageSeconds: rawSeconds } = req.body ?? {}
    const given = readReason(rawReason)
    if ('error' in given) { res.status(400).json({ message: given.error }); return }
    const { reason } = given
    const seconds = rawSeconds === undefined || rawSeconds === null ? 0 : rawSeconds
    if (typeof seconds !== 'number' || !DELETE_WINDOWS.includes(seconds)) {
      res.status(400).json({ message: 'Choose one of the listed message-history windows' }); return
    }

    const actor = await loadAccess(server, me)
    const victim = await loadAccess(server, target)
    if (!canActOnMember(
      { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.base },
      { isOwner: victim.isOwner, highestPosition: victim.highestPosition },
      'BanMembers',
    )) {
      res.status(403).json({ message: 'You cannot ban that member' }); return
    }

    const user = await User.findById(target).select('username displayName avatar avatarCrop').lean()
    if (!user) { res.status(404).json({ message: 'That user does not exist' }); return }

    const ban = await withBanLock(banKey(server, target), async () => {
      // $setOnInsert so a second ban keeps the first record — who banned and
      // why stay as first recorded. Two requests racing the upsert can both
      // attempt the insert; the loser hits the unique index, and the ban it
      // wanted exists, so that error is swallowed.
      try {
        await ServerBan.updateOne(
          { server: server._id, user: target },
          { $setOnInsert: { reason, bannedBy: me } },
          { upsert: true },
        )
      } catch (err: any) {
        if (err?.code !== 11000) throw err
      }
      const written = await ServerBan.findOne({ server: server._id, user: target }).lean()
      if (written) await removeFromServer(server, target, { kind: 'ban', byId: me, reason })
      return written
    })
    if (!ban) { res.status(500).json({ message: 'Could not record the ban' }); return }

    // After the ban and the removal, so the person cannot post more while their
    // history is being cleared. If this throws the ban stands and the
    // moderator sees an error; banning again reruns the deletion (the first
    // record is kept).
    await deleteRecentChannelMessages(server, target, seconds)

    res.json({ ban: shapeBan(ban, user, target) })
  } catch (err) { next(err) }
}

/**
 * DELETE /servers/:sid/bans/:uid — lift a ban. Idempotent; does not re-add
 * them. The server tells the person, if it had told them of the ban.
 */
export const unbanMember = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'BanMembers', res)) return
    const target = req.params.uid
    if (Types.ObjectId.isValid(target)) {
      await withBanLock(banKey(server, target), async () => {
        const { deletedCount } = await ServerBan.deleteOne({ server: server._id, user: target })
        // Only the request that really lifted it says so: a second click, or two
        // moderators at once, must not send the message twice.
        if (deletedCount === 1 && await wasToldOfBan(server._id, target)) {
          await tellFromServer(server, target, { kind: 'unban', byId: req.user!.sub })
        }
      })
    }
    res.json({ ok: true })
  } catch (err) { next(err) }
}

/** GET /servers/:sid/bans — everyone banned, newest first. */
export const listBans = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'BanMembers', res)) return

    const bans = await ServerBan.find({ server: server._id }).sort({ createdAt: -1, _id: -1 }).lean()
    const users = await User.find({ _id: { $in: bans.map(b => b.user) } })
      .select('username displayName avatar avatarCrop').lean()
    const byId = new Map(users.map(u => [u._id.toString(), u]))
    res.json({ bans: bans.map(b => shapeBan(b, byId.get(b.user.toString()), b.user.toString())) })
  } catch (err) { next(err) }
}
