import { Types } from 'mongoose'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { Server } from '../models/Server'
import { loadAccess, channelBits } from './access'
import { parseOverwrites, has } from '../permissions'

/**
 * Whether this member holds Manage music in a voice room's channel. Only
 * server voice channels have roles; DM and group calls always answer false.
 * Unknown channels and people outside the server answer false too.
 */
export const hasManageMusic = async (room: string, userId: string): Promise<boolean> => {
  if (!room.startsWith('voice:')) return false
  const channelId = room.slice('voice:'.length)
  if (!Types.ObjectId.isValid(channelId)) return false
  const channel = await Channel.findById(channelId)
  if (!channel) return false
  const server = await Server.findById(channel.server)
  if (!server || !server.members.some(m => m.toString() === userId)) return false
  const access = await loadAccess(server, userId)
  const category = channel.category ? await Category.findById(channel.category) : null
  const bits = channelBits(
    access,
    parseOverwrites(category?.overwrites),
    parseOverwrites(channel.overwrites),
  )
  return has(bits, 'ManageMusic')
}
