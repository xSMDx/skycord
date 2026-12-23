import { Types } from 'mongoose'
import { Channel } from '../models/Channel'
import { MusicHistory, type IHistoryEntry } from '../models/MusicHistory'
import type { Track } from '../sockets/musicState'

/** How many songs a channel remembers. */
export const HISTORY_LIMIT = 50

/**
 * Record a song that just started. Only server voice channels keep history:
 * DM and group calls, unknown channels and malformed rooms record nothing.
 *
 * It never throws, because it runs beside the state machine and must not be
 * able to break playback. The filter is the unique `voiceChannelId` alone, so
 * two plays racing to create the document cannot make two: MongoDB retries an
 * upsert that loses on that key.
 */
export const recordPlayed = async (room: string, t: Track): Promise<void> => {
  try {
    if (!room.startsWith('voice:')) return
    const channelId = room.slice('voice:'.length)
    if (!Types.ObjectId.isValid(channelId)) return
    const channel = await Channel.findById(channelId).select('server')
    if (!channel) return
    // Every field is named: a catalog song's `data` must never reach a
    // document. A link's address is never stored either; its entry only says
    // that it played.
    // Nobody added what Autoplay chose; new ObjectId(null) would make somebody up.
    const addedBy = t.addedBy === null ? null : new Types.ObjectId(t.addedBy)
    const entry: IHistoryEntry = t.kind === 'library'
      ? {
          kind: 'library', ref: t.trackId, title: t.title, artist: t.artist, durationSec: t.durationSec,
          addedBy, playedAt: new Date(),
        }
      : t.kind === 'catalog'
      ? {
          kind: 'catalog', ref: t.id, title: t.title, artist: t.artist, durationSec: t.durationSec,
          addedBy, playedAt: new Date(),
        }
      : {
          kind: 'link', ref: null, title: null, artist: null, durationSec: null,
          addedBy, playedAt: new Date(),
        }
    await MusicHistory.updateOne(
      { voiceChannelId: channel._id },
      {
        $setOnInsert: { serverId: channel.server },
        $push: { entries: { $each: [entry], $slice: -HISTORY_LIMIT } },
      },
      { upsert: true },
    )
  } catch (err) {
    console.error('[music] recording history failed', err instanceof Error ? err.message : err)
  }
}
