/**
 * One picture of a link preview, copied here so that reading a chat never
 * contacts the site it came from.
 *
 * The bytes sit in the document itself: a picture is at most 8 MB, well under
 * MongoDB's 16 MB, and one collection is one thing to back up and clear. The
 * key is random and not made from the link, so nobody can ask which links
 * were posted.
 */
import mongoose, { Document, Schema } from 'mongoose'

export interface ILinkPicture extends Document {
  key:    string
  bytes:  Buffer
  /** The sniffed type, never what the site called it. */
  mime:   string
  size:   number
  width:  number
  height: number
  /** Moved forward when it is read, at most daily; the cap evicts by it. */
  usedAt: Date
  createdAt: Date
  updatedAt: Date
}

const LinkPictureSchema = new Schema<ILinkPicture>(
  {
    key:    { type: String, required: true, unique: true },
    bytes:  { type: Buffer, required: true },
    mime:   { type: String, required: true },
    size:   { type: Number, required: true },
    width:  { type: Number, required: true },
    height: { type: Number, required: true },
    usedAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
)

LinkPictureSchema.index({ usedAt: 1, _id: 1 })
LinkPictureSchema.index({ createdAt: 1 })

export const LinkPicture = mongoose.model<ILinkPicture>('LinkPicture', LinkPictureSchema)
