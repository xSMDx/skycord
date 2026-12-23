import type { Types } from 'mongoose'
import { ServerNotice, type IServerNotice, type ServerNoticeKind } from '../models/ServerNotice'
import { User } from '../models/User'
import { getIO } from '../sockets/chatSocket'
import { wellFormed } from '../utils/wellFormed'

/** The longest reason a kick or a ban takes. */
export const MAX_REASON = 512

/**
 * The optional reason in a kick or ban body: trimmed text, null for none, or
 * an error to answer with. Trimmed after wellFormed, which keeps length, so
 * what is measured is exactly what is stored and shown.
 */
export const readReason = (raw: unknown): { reason: string | null } | { error: string } => {
  if (raw === undefined || raw === null) return { reason: null }
  if (typeof raw !== 'string') return { error: 'The reason must be text' }
  const r = wellFormed(raw).trim()
  if (r.length > MAX_REASON) return { error: `The reason can be at most ${MAX_REASON} characters` }
  return { reason: r || null }
}

interface NoticeServer { _id: Types.ObjectId; name: string; icon?: string | null; iconCrop?: unknown }

/** Client shape. `icon` is passed in, since a notice does not store it. */
export const shapeNotice = (
  n: Pick<IServerNotice, '_id' | 'server' | 'serverName' | 'kind' | 'byName' | 'reason' | 'readAt' | 'createdAt'>,
  icon: { icon?: string | null; iconCrop?: unknown } | null,
) => ({
  id:             n._id.toString(),
  serverId:       n.server.toString(),
  serverName:     n.serverName,
  serverIcon:     icon?.icon ?? null,
  serverIconCrop: icon?.iconCrop ?? null,
  kind:           n.kind,
  byName:         n.byName,
  reason:         n.reason ?? null,
  createdAt:      n.createdAt.toISOString(),
  read:           !!n.readAt,
})

/**
 * Tell one person something as the server: stored, so it is there when their
 * app was closed, and pushed to their own devices when it is open. Only to
 * `user:<them>`, never to the server's members: who was banned, by whom and
 * why is nobody else's to receive.
 *
 * Never throws. The kick, ban or unban has already happened by now, and must
 * not be reported as failed because the message about it was.
 */
export const tellFromServer = async (
  server: NoticeServer, userId: string,
  what: { kind: ServerNoticeKind; byId: string; reason?: string | null },
): Promise<void> => {
  try {
    const by = await User.findById(what.byId).select('displayName username').lean()
    const notice = await ServerNotice.create({
      user: userId, server: server._id, serverName: server.name, kind: what.kind,
      byName: by?.displayName || by?.username || '', reason: what.reason ?? null,
    })
    getIO()?.to(`user:${userId}`).emit('server:notice', shapeNotice(notice, server))
  } catch (err) {
    console.error('[servers] telling a member what happened failed', err)
  }
}

/**
 * Whether the last thing this server told them is that they are banned, so
 * that lifting it is news to them. Someone banned while not a member was told
 * nothing, and must not hear about it now: otherwise anyone with a server
 * could message any stranger, by banning and unbanning them.
 */
export const wasToldOfBan = async (serverId: Types.ObjectId, userId: string): Promise<boolean> => {
  const last = await ServerNotice.findOne({ user: userId, server: serverId })
    .sort({ createdAt: -1, _id: -1 }).select('kind').lean()
  return last?.kind === 'ban'
}
