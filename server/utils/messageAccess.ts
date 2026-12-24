import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { Conversation } from '../models/Conversation'
import { Server } from '../models/Server'
import { loadAccess, channelBits } from './access'
import { parseOverwrites, has as hasPerm, type PermissionName } from '../permissions'

/**
 * What somebody may do with a message, from the conversation it is in.
 *
 * One rule for every path that acts on a message by its id, socket or HTTP:
 * you must still be able to open the conversation. A message id stays valid
 * after the access to it has gone, and having written a message is not access.
 */
export interface MessageAccess {
  /** Server member with View Channels, group member, or DM participant. */
  open: boolean
  /** Channel permissions; null for a DM or a group, which have no roles. */
  bits: bigint | null
}

const CLOSED: MessageAccess = { open: false, bits: null }

/**
 * Read fresh every time: a permission read from a stale cache is a permission
 * that keeps working after it was taken away.
 */
export const messageAccessFor = async (
  msg: { conversationId: string; kind: string }, userId: string,
): Promise<MessageAccess> => {
  if (msg.kind === 'group') {
    const group = await Conversation.findById(msg.conversationId).select('members').lean()
    return { open: !!group && group.members.some(m => m.toString() === userId), bits: null }
  }
  if (msg.kind === 'channel') {
    // A channel has no member list of its own: it follows the server's, and
    // then its own and its category's overwrites.
    const channel = await Channel.findById(msg.conversationId)
      .select('server category overwrites').lean()
    if (!channel) return CLOSED
    const server = await Server.findById(channel.server).select('owner members memberRoles').lean()
    if (!server || !server.members.some(m => m.toString() === userId)) return CLOSED
    const category = channel.category
      ? await Category.findById(channel.category).select('overwrites').lean()
      : null
    const bits = channelBits(
      await loadAccess(server, userId),
      parseOverwrites(category?.overwrites),
      parseOverwrites(channel.overwrites),
    )
    return { open: hasPerm(bits, 'ViewChannels'), bits }
  }
  // DM/system: the conversationId is the two participant ids joined.
  return { open: msg.conversationId.split('_').includes(userId), bits: null }
}

/**
 * A channel permission, for a handler that may also be serving a DM or a
 * group. Nobody administers those, so nothing there is denied on these grounds.
 */
export const allowsInChannel = (bits: bigint | null, perm: PermissionName): boolean =>
  bits === null || hasPerm(bits, perm)
