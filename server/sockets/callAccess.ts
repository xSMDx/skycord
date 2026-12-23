import { Channel } from '../models/Channel'
import { getIO, liveVoiceRooms, dropFromCall } from './chatSocket'
import { loadRoomAccess, mayStayInVoice } from '../utils/voiceAccess'
import { voiceForRoom } from '../utils/callRoster'
import {
  applyLiveRestriction, evictFromVoice, publishGrantFor, type PublishGrant,
} from '../utils/voiceModeration'
import type { ResolvedVoice } from '../utils/resolveVoiceServer'

/**
 * Access rules for calls that are already running.
 *
 * A LiveKit token is checked when it is used to connect and never again, so a
 * permission taken away mid-call changes nothing on the media server until this
 * tells it to.
 */

/** The media server a voice room is on, or null when there is none to talk to. */
const mediaServerOf = async (room: string): Promise<ResolvedVoice | null> => {
  const voice = await voiceForRoom(room, undefined)
  return voice === 'no-channel' ? null : voice
}

/**
 * Take somebody out of a voice channel: their app is told first, on their own
 * room only (the channel's name is not everyone's business), so that it leaves
 * on purpose instead of rejoining. Then the seat goes, then the media server.
 */
export const removeFromVoice = (
  serverId: string, room: string, userId: string, voice: ResolvedVoice | null,
): Promise<unknown> => {
  getIO()?.to(`user:${userId}`)
    .emit('voice:disconnected', { serverId, userId, channelId: room.slice(6) })
  dropFromCall(room, userId)
  return voice ? evictFromVoice(voice, room, userId) : Promise.resolve()
}

/** Bring a participant who is staying in line with what they may now publish. */
const applyGrant = async (
  voice: ResolvedVoice, room: string, userId: string, grant: PublishGrant,
): Promise<void> => {
  // 'evicted' is the fallback for a media server that refused the change: they
  // are out of the room, so they are out of the list.
  if (await applyLiveRestriction(voice, room, userId, grant) === 'evicted') dropFromCall(room, userId)
}

/**
 * Check everyone seated in this server's voice channels again (`only` narrows
 * it to some members). Resolves once the people who must go have been told;
 * the media server is dealt with after, so a slow one never holds up the save
 * that brought us here.
 */
export const enforceCallAccess = async (serverId: string, only?: string[]): Promise<void> => {
  const media: Promise<unknown>[] = []
  try {
    const rooms = liveVoiceRooms()
    if (!rooms.length) return
    const mine = new Set((await Channel.find({ server: serverId, type: 'voice' }).select('_id').lean())
      .map(c => `voice:${c._id.toString()}`))
    for (const { room, userIds } of rooms) {
      if (!mine.has(room)) continue
      const targets = only ? userIds.filter(u => only.includes(u)) : userIds
      if (!targets.length) continue
      const access = await loadRoomAccess(room.slice(6))
      if (!access) continue
      const voice = await mediaServerOf(room)
      for (const userId of targets) {
        const a = access.of(userId)
        if (!mayStayInVoice(a)) media.push(removeFromVoice(serverId, room, userId, voice))
        else if (voice) media.push(applyGrant(voice, room, userId, publishGrantFor(a.permits, a.restriction)))
      }
    }
  } catch (err) {
    console.error('[voice] could not check running calls again', err)
  }
  void Promise.all(media).catch(err => console.error('[voice] media server', err))
}
