import type { Types } from 'mongoose'
import { ServerBan } from '../models/ServerBan'

/**
 * Whether `userId` is banned from `serverId`. A single indexed read on the
 * unique (server, user) index. Kept apart from the controllers so the two
 * join paths and the invite preview can share it without importing each other.
 */
export const isBanned = async (serverId: string | Types.ObjectId, userId: string): Promise<boolean> =>
  !!(await ServerBan.exists({ server: serverId, user: userId }))
