import { Types } from 'mongoose'
import { Channel } from '../models/Channel'
import { Server } from '../models/Server'
import { DEFAULT_MUSIC_SETTINGS, type MusicSettings } from '../sockets/musicRules'

/**
 * Per-server music rules, read by the music state machine.
 *
 * The state machine asks for a room's settings synchronously, in the middle of
 * deciding who may do what, so they cannot be fetched at that point. A room
 * loads its settings once when it opens (`loadMusicSettings`), the value stays
 * cached with no expiry, and the one place settings change (the server PATCH)
 * writes the new value into every cached room of that server
 * (`applyMusicSettings`). A time-based refresh would let a saved setting lapse
 * back to a stale read in the middle of a call.
 */

const ROOM_VOICE = 'voice:'

/** room -> settings. */
const byRoom = new Map<string, MusicSettings>()
/** serverId -> rooms of that server currently cached. */
const roomsByServer = new Map<string, Set<string>>()

/** Stored settings (any field may be missing) over the defaults. */
export const mergeMusicSettings = (stored?: Partial<MusicSettings> | null): MusicSettings => {
  const out: MusicSettings = { ...DEFAULT_MUSIC_SETTINGS }
  if (!stored) return out
  if (typeof stored.autoplay === 'boolean') out.autoplay = stored.autoplay
  if (typeof stored.takeTurns === 'boolean') out.takeTurns = stored.takeTurns
  if (typeof stored.perPerson === 'number') out.perPerson = stored.perPerson
  if (stored.control === 'listeners' || stored.control === 'call') out.control = stored.control
  if (typeof stored.voteSkip === 'boolean') out.voteSkip = stored.voteSkip
  return out
}

export type ParsedMusicSettings =
  | { ok: true; value: MusicSettings }
  | { ok: false; reason: string }

/**
 * Validate a partial update and merge it into `current`. Unknown keys are
 * ignored; a known key with the wrong type is refused with plain text the
 * client can show as-is.
 */
export const parseMusicSettings = (
  raw: unknown,
  current: MusicSettings,
  caps: { queuePerChannel: number },
): ParsedMusicSettings => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Those music settings are not valid.' }
  }
  const body = raw as Record<string, unknown>
  const value: MusicSettings = { ...current }

  for (const key of ['autoplay', 'takeTurns', 'voteSkip'] as const) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'boolean') return { ok: false, reason: 'Those music settings are not valid.' }
    value[key] = body[key] as boolean
  }
  if (body.control !== undefined) {
    if (body.control !== 'listeners' && body.control !== 'call') {
      return { ok: false, reason: 'Choose who can change a channel.' }
    }
    value.control = body.control
  }
  if (body.perPerson !== undefined) {
    const n = body.perPerson
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 50) {
      return { ok: false, reason: 'Songs per person must be between 1 and 50.' }
    }
    value.perPerson = Math.min(n, caps.queuePerChannel)
  }
  return { ok: true, value }
}

const remember = (serverId: string, room: string, value: MusicSettings) => {
  byRoom.set(room, value)
  let set = roomsByServer.get(serverId)
  if (!set) roomsByServer.set(serverId, set = new Set())
  set.add(room)
}

/**
 * The room's settings, read from its server once and cached until the room is
 * dropped. DM and group calls have no server, so they get the defaults. A
 * channel that cannot be found also gets the defaults, uncached.
 */
export const loadMusicSettings = async (room: string): Promise<MusicSettings> => {
  const cached = byRoom.get(room)
  if (cached) return cached
  if (!room.startsWith(ROOM_VOICE)) return { ...DEFAULT_MUSIC_SETTINGS }
  const channelId = room.slice(ROOM_VOICE.length)
  if (!Types.ObjectId.isValid(channelId)) return { ...DEFAULT_MUSIC_SETTINGS }
  const channel = await Channel.findById(channelId).select('server').lean()
  if (!channel) return { ...DEFAULT_MUSIC_SETTINGS }
  const server = await Server.findById(channel.server).select('music').lean()
  const value = mergeMusicSettings(server?.music)
  remember(channel.server.toString(), room, value)
  return value
}

/** The cached settings, synchronously. Defaults for a room never loaded. */
export const peekMusicSettings = (room: string): MusicSettings =>
  byRoom.get(room) ?? { ...DEFAULT_MUSIC_SETTINGS }

/** Write new settings into every cached room of a server; returns those rooms. */
export const applyMusicSettings = (serverId: string, value: MusicSettings): string[] => {
  const rooms = [...(roomsByServer.get(serverId) ?? [])]
  for (const room of rooms) byRoom.set(room, { ...value })
  return rooms
}

/** Forget a room's settings when its music channel closes. */
export const dropMusicSettings = (room: string): void => {
  byRoom.delete(room)
  for (const [serverId, set] of roomsByServer) {
    if (set.delete(room) && set.size === 0) roomsByServer.delete(serverId)
  }
}
