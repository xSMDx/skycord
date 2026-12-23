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

/**
 * Everyone out of these voice channels, for a channel or a server about to be
 * deleted. Call it BEFORE the delete: the channel is what says which media
 * server its room is on.
 */
export const emptyVoiceChannels = async (serverId: string, channelIds: string[]): Promise<void> => {
  const media: Promise<unknown>[] = []
  try {
    const going = new Set(channelIds.map(id => `voice:${id}`))
    for (const { room, userIds } of liveVoiceRooms()) {
      if (!going.has(room)) continue
      const voice = await mediaServerOf(room)
      for (const userId of userIds) media.push(removeFromVoice(serverId, room, userId, voice))
    }
  } catch (err) {
    console.error('[voice] could not end the calls of a deleted channel', err)
  }
  void Promise.all(media).catch(err => console.error('[voice] media server', err))
}

/**
 * The sweep's half. Whoever the media server lists in a voice room but who may
 * not be there is removed: they reconnected with a token they still held, or
 * lost access while the media server could not be told. `present` holds user
 * ids only, and the ones removed are taken out of it.
 */
export const evictIntruders = async (room: string, present: Set<string>): Promise<void> => {
  const access = await loadRoomAccess(room.slice(6))
  if (!access) return
  const out = [...present].filter(userId => !mayStayInVoice(access.of(userId)))
  if (!out.length) return
  const voice = await mediaServerOf(room)
  for (const userId of out) {
    present.delete(userId)
    void removeFromVoice(access.serverId ?? '', room, userId, voice)
      .catch(err => console.error('[voice] media server', err))
  }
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
