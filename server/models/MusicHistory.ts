import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * What played in one server voice channel's music, newest last, capped at
 * the last 50 songs. DM and group calls have no document here.
 *
 * A link is recorded without its address: `ref`, `title`, `artist` and
 * `durationSec` are all null, so the list shows that something played and who
 * added it, and nothing that could leak a private URL.
 *
 * A private music db song (`catalog`) keeps its id there in `ref`, with its
 * title, artist and length, so it can be named and played again. The
 * provider's opaque token for it is never stored.
 */
export interface IHistoryEntry {
  kind:        'library' | 'link' | 'catalog'
  /** The library track id, or the private music db id; null for a link. */
  ref:         string | null
  title:       string | null
  artist:      string | null
  durationSec: number | null
  /** Null for a song Autoplay chose. */
  addedBy:     Types.ObjectId | null
  playedAt:    Date
}

export interface IMusicHistoryDocument extends Document {
  _id:            Types.ObjectId
  serverId:       Types.ObjectId
  voiceChannelId: Types.ObjectId
  entries:        IHistoryEntry[]
}

const EntrySchema = new Schema<IHistoryEntry>(
  {
    kind:        { type: String, enum: ['library', 'link', 'catalog'], required: true },
    ref:         { type: String, default: null },
    title:       { type: String, default: null },
    artist:      { type: String, default: null },
    durationSec: { type: Number, default: null },
    addedBy:     { type: Schema.Types.ObjectId, ref: 'User', default: null },
    playedAt:    { type: Date, required: true },
  },
  { _id: false }
)

const MusicHistorySchema = new Schema<IMusicHistoryDocument>(
  {
    serverId:       { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    voiceChannelId: { type: Schema.Types.ObjectId, ref: 'Channel', required: true, unique: true },
    entries:        { type: [EntrySchema], default: [] },
  },
  { versionKey: false }
)

export const MusicHistory = mongoose.model<IMusicHistoryDocument>('MusicHistory', MusicHistorySchema)
