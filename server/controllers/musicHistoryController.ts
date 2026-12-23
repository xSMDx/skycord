/**
 * What has played in a server voice channel's music: the last 50 songs,
 * readable by anyone who can see that channel. A link shows no title and no
 * address, only that something played and who added it.
 *
 * Each entry also says where its picture is, when there is one to show: a
 * library song's own small cover, or the path of a private music db song's.
 */
import type { Request, Response, NextFunction } from 'express'
import { isValidObjectId } from 'mongoose'
import { MusicHistory, type IHistoryEntry } from '../models/MusicHistory'
import { Track } from '../models/Track'
import { knownCoverPath } from '../utils/musicSearch'
import { hasChannelPermission } from '../utils/musicAccess'

export interface HistoryEntry {
  kind:        'library' | 'link' | 'catalog'
  ref:         string | null
  title:       string | null
  artist:      string | null
  durationSec: number | null
  /** Null for a song Autoplay chose. */
  addedBy:     string | null
  /** ISO 8601. */
  playedAt:    string
  /** A library song's cover, inline; null otherwise, or once the song is gone. */
  cover:       string | null
  /** A private music db song's cover, only when it is known to have one. */
  coverPath:   string | null
}

/** The covers of the library songs among the entries, by id, in one query. */
const libraryCovers = async (entries: IHistoryEntry[]): Promise<Map<string, string>> => {
  const ids = [...new Set(entries.flatMap(e => (e.kind === 'library' && e.ref && isValidObjectId(e.ref) ? [e.ref] : [])))]
  if (!ids.length) return new Map()
  const tracks = await Track.find({ _id: { $in: ids } }).select('coverWebp').lean()
  return new Map(tracks.flatMap(t => (t.coverWebp ? [[String(t._id), t.coverWebp] as [string, string]] : [])))
}

/**
 * Newest first. 404 for a bad id, an unknown channel, a non-member and a
 * member who cannot see the channel alike, so the answer never says which
 * channels exist.
 */
export const getHistory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = String(req.params.voiceChannelId)
    if (!(await hasChannelPermission(id, req.user!.sub, 'ViewChannels'))) {
      res.status(404).json({ message: 'No such channel.' })
      return
    }
    const doc = await MusicHistory.findOne({ voiceChannelId: id })
    const covers = await libraryCovers(doc?.entries ?? [])
    const entries: HistoryEntry[] = (doc?.entries ?? []).map(e => ({
      kind: e.kind,
      ref: e.ref,
      title: e.title,
      artist: e.artist,
      durationSec: e.durationSec,
      addedBy: e.addedBy ? String(e.addedBy) : null,
      playedAt: e.playedAt.toISOString(),
      cover: (e.kind === 'library' && covers.get(e.ref ?? '')) || null,
      coverPath: e.kind === 'catalog' && e.ref ? knownCoverPath(e.ref) : null,
    })).reverse()
    res.json({ entries })
  } catch (err) { next(err) }
}
