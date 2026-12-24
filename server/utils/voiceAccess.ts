import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { Server } from '../models/Server'
import { loadMemberAccess, channelBits, has } from './access'
import { parseOverwrites } from '../permissions'
import { restrictionOf, NO_RESTRICTION, type VoicePermits, type VoiceRestriction } from './voiceModeration'

/**
 * Who may be in a voice channel, and what they may do there.
 *
 * One answer for joining, for a permission change while a call is running and
 * for the roster sweep, so the three cannot disagree about the same person.
 */

export interface VoiceAccess {
  view: boolean
  connect: boolean
  /** Holds Move Members here. A channel can take it away from a role. */
  move: boolean
  permits: VoicePermits
  restriction: VoiceRestriction
}

/**
 * The rule for being in a voice channel: you can see it, and you may connect or
 * a moderator put you there. `movedIn` never gets anyone past View.
 */
export const mayStayInVoice = (a: { view: boolean; connect: boolean }, movedIn = false): boolean =>
  a.view && (a.connect || movedIn)

const NOBODY: VoiceAccess = {
  view: false, connect: false, move: false,
  permits: { speak: false, video: false }, restriction: NO_RESTRICTION,
}

export interface RoomAccess {
  /** The server the channel belongs to; null when there is no such voice channel. */
  serverId: string | null
  of: (userId: string) => VoiceAccess
}

/**
 * Loaded once for a channel and answered per person from memory: a sweep asks
 * about everyone in the room.
 *
 * Null means the question could not be answered. Callers must not remove
 * anybody on it: a database that is briefly away is not a lost permission.
 */
export const loadRoomAccess = async (channelId: string): Promise<RoomAccess | null> => {
  try {
    const nothing: RoomAccess = { serverId: null, of: () => NOBODY }
    const channel = await Channel.findById(channelId).select('server type category overwrites').lean()
    if (!channel || channel.type !== 'voice') return nothing
    const server = await Server.findById(channel.server)
    if (!server) return nothing
    const category = channel.category
      ? await Category.findById(channel.category).select('overwrites').lean()
      : null
    const accessOf = await loadMemberAccess(server)
    const members = new Set(server.members.map(m => m.toString()))
    const outer = parseOverwrites(category?.overwrites)
    const inner = parseOverwrites(channel.overwrites)

    return {
      serverId: server._id.toString(),
      of: userId => {
        if (!members.has(userId)) return NOBODY
        const bits = channelBits(accessOf(userId), outer, inner)
        return {
          view: has(bits, 'ViewChannels'),
          connect: has(bits, 'Connect'),
          move: has(bits, 'MoveMembers'),
          permits: { speak: has(bits, 'Speak'), video: has(bits, 'Video') },
          restriction: restrictionOf(server, userId),
        }
      },
    }
  } catch (err) {
    console.error('[voice] could not work out who may be in a channel', err)
    return null
  }
}
