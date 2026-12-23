import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * One row per (server, user) ban.
 *
 * A collection of its own rather than a side-car array on Server like
 * memberRoles: the server document is read in dozens of places and bans only
 * ever grow, so every one of those reads would carry the whole list. Bans also
 * outlive membership — a ban exists precisely for someone who is NOT a member —
 * which the side-cars deliberately do not. This is read only when someone
 * joins or a moderator opens the list.
 */
export interface IServerBan extends Document {
  _id:       Types.ObjectId
  server:    Types.ObjectId
  user:      Types.ObjectId
  /** Shown on the Bans page only. Trimmed, max 512, null when none was given. */
  reason:    string | null
  bannedBy:  Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const ServerBanSchema = new Schema<IServerBan>(
  {
    server:   { type: Schema.Types.ObjectId, ref: 'Server', required: true },
    user:     { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason:   { type: String, maxlength: 512, default: null },
    bannedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false }
)

// Unique so a second ban of the same person cannot create a second row; the
// ban route relies on the duplicate-key refusal (or an upsert) to keep the
// FIRST record. Its leading `server` also serves the Bans list.
ServerBanSchema.index({ server: 1, user: 1 }, { unique: true })

export const ServerBan = mongoose.model<IServerBan>('ServerBan', ServerBanSchema)
