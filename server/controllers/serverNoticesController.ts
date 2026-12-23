import type { Request, Response, NextFunction } from 'express'
import { Types } from 'mongoose'
import { Server } from '../models/Server'
import { ServerNotice } from '../models/ServerNotice'
import { shapeNotice } from '../services/serverNotices'

/** The newest this many are answered. A person gets a handful in a lifetime. */
const LIST_MAX = 100

/**
 * GET /users/me/server-notices — what servers have told YOU, newest first.
 *
 * Only the newest of each server carries the icon. An icon can be over a
 * megabyte, and the conversation shows one.
 */
export const listServerNotices = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const list = await ServerNotice.find({ user: req.user!.sub })
      .sort({ createdAt: -1, _id: -1 }).limit(LIST_MAX).lean()
    const ids = [...new Set(list.map(n => n.server.toString()))]
    const servers = await Server.find({ _id: { $in: ids } }).select('icon iconCrop').lean()
    const icons = new Map(servers.map(s => [s._id.toString(), s]))
    res.json({
      notices: list.map(n => {
        const sid = n.server.toString()
        const icon = icons.get(sid) ?? null
        icons.delete(sid)
        return shapeNotice(n, icon)
      }),
    })
  } catch (err) { next(err) }
}

/** PUT /users/me/server-notices/:sid/read — you have seen what that server told you. Idempotent. */
export const markServerNoticesRead = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sid } = req.params
    if (Types.ObjectId.isValid(sid)) {
      await ServerNotice.updateMany({ user: req.user!.sub, server: sid, readAt: null }, { $set: { readAt: new Date() } })
    }
    res.json({ ok: true })
  } catch (err) { next(err) }
}
