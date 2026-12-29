/**
 * The text channels one person may read, across every server they belong to.
 *
 * One rule, shared by everything that tells a client what was said in a
 * channel, so a channel hidden in one place cannot show up in another. It takes
 * View Channels, so a channel hidden from someone (or shown only as a locked
 * stub) never appears, and Read Message History, because a summary of what was
 * said is history.
 */
import { Types } from 'mongoose'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { loadAccess, categoryOverwriteMap, channelBits, has } from './access'
import { parseOverwrites } from '../permissions'

export interface ReadableChannel { id: string; serverId: string; categoryId: string | null }

/** Text channels in the caller's servers where they hold View Channels and Read Message History. */
export const readableTextChannels = async (userId: string): Promise<ReadableChannel[]> => {
  const servers = await Server.find({ members: new Types.ObjectId(userId) })
    .select('_id owner memberRoles').lean()
  if (!servers.length) return []

  // loadAccess once per server, the channel's bits once per channel.
  const serverIds = servers.map(s => s._id)
  const [channels, categories, accesses] = await Promise.all([
    Channel.find({ server: { $in: serverIds }, type: 'text' }).select('_id server category overwrites').lean(),
    Category.find({ server: { $in: serverIds } }).select('_id overwrites').lean(),
    Promise.all(servers.map(s => loadAccess(s, userId))),
  ])
  const accessOf = new Map(servers.map((s, i) => [s._id.toString(), accesses[i]]))
  const categoryOverwrites = await categoryOverwriteMap(categories)

  const found: ReadableChannel[] = []
  for (const c of channels) {
    const serverId = c.server.toString()
    const categoryId = c.category ? c.category.toString() : null
    const bits = channelBits(
      accessOf.get(serverId)!,
      categoryOverwrites.get(categoryId ?? '') ?? [],
      parseOverwrites(c.overwrites),
    )
    if (!has(bits, 'ViewChannels') || !has(bits, 'ReadMessageHistory')) continue
    found.push({ id: c._id.toString(), serverId, categoryId })
  }
  return found
}
