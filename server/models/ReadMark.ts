import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * How far one person has read one DM or group chat.
 *
 * One small document per person per conversation, written with a single atomic
 * $max (server/utils/unread.ts), so two devices, or two requests racing, can
 * only ever move a marker forward. It is deliberately not part of the user
 * document: that one is rewritten whole by other settings, and a marker living
 * in it would be lost to whichever save came last.
 *
 * `conversationId` is the Message's own: a DM is the two user ids sorted and
 * joined by `_`, a group is its id. The one reserved value, `*`, is the
 * person's baseline (see utils/unread.ts): everything older than it counts as
 * read, so a person who had years of history before read markers existed does
 * not see all of it as unread.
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
