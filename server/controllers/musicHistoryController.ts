/**
 * What has played in a server voice channel's music: the last 50 songs,
 * readable by anyone who can see that channel. A link shows no title and no
 * address, only that something played and who added it.
 */
import type { Request, Response, NextFunction } from 'express'
import { MusicHistory } from '../models/MusicHistory'
import { hasChannelPermission } from '../utils/musicAccess'

export interface HistoryEntry {
  kind:        'library' | 'link'
  ref:         string | null
  title:       string | null
  artist:      string | null
  durationSec: number | null
  addedBy:     string
  /** ISO 8601. */
  playedAt:    string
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
    const entries: HistoryEntry[] = (doc?.entries ?? []).map(e => ({
      kind: e.kind,
      ref: e.ref,
      title: e.title,
      artist: e.artist,
      durationSec: e.durationSec,
      addedBy: String(e.addedBy),
      playedAt: e.playedAt.toISOString(),
    })).reverse()
    res.json({ entries })
  } catch (err) { next(err) }
}
