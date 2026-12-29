import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * How far one person has read one DM, group chat or server channel.
 *
 * One small document per person per conversation, written with a single atomic
 * $max (server/utils/unread.ts), so two devices, or two requests racing, can
 * only ever move a marker forward. It is deliberately not part of the user
 * document: that one is rewritten whole by other settings, and a marker living
 * in it would be lost to whichever save came last.
 *
 * `conversationId` is the Message's own: a DM is the two user ids sorted and
 * joined by `_`, a group or a channel is its id. Two reserved forms are
 * baselines (see utils/unread.ts), before which everything counts as read, so
 * history from before read markers existed is not all unread: `*` for DMs and
 * groups, and `s:<serverId>` for the channels of one server.
 */
export interface IReadMark extends Document {
  _id:            Types.ObjectId
  user:           Types.ObjectId
  conversationId: string
  readAt:         Date
}

const ReadMarkSchema = new Schema<IReadMark>(
  {
    user:           { type: Schema.Types.ObjectId, ref: 'User', required: true },
    conversationId: { type: String, required: true, maxlength: 128 },
    readAt:         { type: Date, required: true },
  },
  { versionKey: false },
)

ReadMarkSchema.index({ user: 1, conversationId: 1 }, { unique: true })

export const ReadMark = mongoose.model<IReadMark>('ReadMark', ReadMarkSchema)
