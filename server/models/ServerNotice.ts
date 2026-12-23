import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * A message a server sends one person itself: they were kicked, they were
 * banned, or their ban was lifted. The app shows them as a read-only
 * conversation with the server.
 *
 * Not a Message: every Message has a User as its author, and search, missed
 * messages, replies and the Android app all lean on that.
 *
 * `serverName` and `byName` are what they were called at the time, so the
 * message still makes sense after a rename or once the server is gone. The
 * admin's account id is deliberately not kept: the person is told a name, and
 * nothing here lets a client look the account up. The server's icon is not
 * copied either (it can be over a megabyte); it is read when the list is.
 */
export type ServerNoticeKind = 'kick' | 'ban' | 'unban'

export interface IServerNotice extends Document {
  _id:        Types.ObjectId
  user:       Types.ObjectId
  server:     Types.ObjectId
  serverName: string
  kind:       ServerNoticeKind
  byName:     string
  /** What the admin wrote, trimmed, max 512. Null when nothing, and always for an unban. */
  reason:     string | null
  readAt:     Date | null
  createdAt:  Date
  updatedAt:  Date
}

const ServerNoticeSchema = new Schema<IServerNotice>(
  {
    user:       { type: Schema.Types.ObjectId, ref: 'User', required: true },
    server:     { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    serverName: { type: String, required: true },
    kind:       { type: String, enum: ['kick', 'ban', 'unban'], required: true },
    byName:     { type: String, default: '' },
    reason:     { type: String, maxlength: 512, default: null },
    readAt:     { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
)

// The list is read by person, newest first; the read marker and the unban
// check narrow it by server within that.
ServerNoticeSchema.index({ user: 1, createdAt: -1 })

export const ServerNotice = mongoose.model<IServerNotice>('ServerNotice', ServerNoticeSchema)
