import { Channel } from '../models/Channel'
import { getIO, liveVoiceRooms, dropFromCall, voiceRoomOfUser } from './chatSocket'
import { recordMove, awaitSwitch, wasMovedInto, arrived } from '../utils/movedIn'
import { loadRoomAccess, mayStayInVoice } from '../utils/voiceAccess'
import { voiceForRoom } from '../utils/callRoster'
import {
  applyLiveRestriction, evictFromVoice, publishGrantFor, grantMatches, listLive, type PublishGrant,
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
 * Send somebody to another voice channel. Their app does the moving, joining
 * the new one the ordinary way; one that has not left the old channel by the
 * time it is given is taken out of it.
 */
export const sendToVoice = (serverId: string, userId: string, from: string, to: string): void => {
  recordMove(userId, to)
  getIO()?.to(`user:${userId}`)
    .emit('voice:moved', { serverId, userId, fromChannelId: from, toChannelId: to })
  const room = `voice:${from}`
  awaitSwitch(userId, from, () => {
    if (voiceRoomOfUser(userId) !== room) return
    void mediaServerOf(room)
      .then(voice => removeFromVoice(serverId, room, userId, voice))
      .catch(err => console.error('[voice] could not take somebody out of the channel they left', err))
  })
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
 * The sweep's half, for one voice room. `present` holds the user ids the media
 * server lists there.
 *
 * Whoever may not be there is removed, and taken out of `present`: they came
 * back on a token they still held, or lost access while the media server could
 * not be told. Whoever stays is brought back to what they may publish if it
 * differs: a permission taken away while they were still connecting, an older
 * token, or two changes that reached the media server in the wrong order.
 */
export const checkVoiceRoom = async (room: string, present: Set<string>): Promise<void> => {
  const access = await loadRoomAccess(room.slice(6))
  if (!access || !present.size) return
  const voice = await mediaServerOf(room)
  const channelId = room.slice(6)
  for (const userId of [...present]) {
    const movedIn = wasMovedInto(userId, channelId)
    if (mayStayInVoice(access.of(userId), movedIn)) {
      // Listed here, so they are in it: the wait for them to arrive is over.
      if (movedIn) arrived(userId, channelId)
      continue
    }
    present.delete(userId)
    void removeFromVoice(access.serverId ?? '', room, userId, voice)
      .catch(err => console.error('[voice] media server', err))
  }
  if (!voice || !present.size) return
  for (const p of await listLive(voice, room)) {
    if (!present.has(p.identity)) continue
    const a = access.of(p.identity)
    const grant = publishGrantFor(a.permits, a.restriction)
    if (!grantMatches(p.permission, grant)) await applyGrant(voice, room, p.identity, grant)
  }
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
        if (!mayStayInVoice(a, wasMovedInto(userId, room.slice(6)))) {
          media.push(removeFromVoice(serverId, room, userId, voice))
        }
        else if (voice) media.push(applyGrant(voice, room, userId, publishGrantFor(a.permits, a.restriction)))
      }
    }
  } catch (err) {
    console.error('[voice] could not check running calls again', err)
  }
  void Promise.all(media).catch(err => console.error('[voice] media server', err))
}
