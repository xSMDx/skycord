/**
 * Serving preview pictures, and removing a preview from a message.
 *
 * Pictures are public, like attachments: an `<img>` cannot send the sign-in
 * token, the key is 128 random bits, and the headers keep the file from being
 * anything but a picture. It only reads our own database; asking for a picture
 * never makes the server contact another site.
 *
 * Removing needs a sign-in and, first of all, access to the conversation as it
 * is now. Without it the answer is the same as for a message that is not there.
 */
import type { Request, Response, NextFunction } from 'express'
import { isValidObjectId } from 'mongoose'
import { has } from '../permissions'
import { LinkPicture } from '../models/LinkPicture'
import { Message } from '../models/Message'
import { sendPreviews } from '../previews/broadcast'
import { removePreview } from '../previews/service'
import { messageAccessFor } from '../utils/messageAccess'

const DAY = 24 * 60 * 60 * 1000

export const servePicture = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const doc = await LinkPicture.findOne({ key: String(req.params.key) }).lean()
    if (!doc) {
      res.status(404).set('cache-control', 'no-store').json({ message: 'That picture is not here anymore.' })
      return
    }

    // Once a day is enough to know what is still looked at. A failure here
    // must not cost the reader the picture.
    const dayAgo = new Date(Date.now() - DAY)
    if (doc.usedAt < dayAgo) {
      await LinkPicture.updateOne({ _id: doc._id }, { $set: { usedAt: new Date() } }).catch(() => {})
    }

    // lean() gives the database's Binary, not a Buffer.
    const stored = doc.bytes as Buffer | { value: () => Uint8Array }
    const bytes = Buffer.isBuffer(stored) ? stored : Buffer.from(stored.value())
    res.set({
      'content-type':            doc.mime,
      'content-length':          String(bytes.length),
      'content-disposition':     'inline',
      'x-content-type-options':  'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control':           'private, max-age=31536000, immutable',
    })
    res.end(bytes)
  } catch (err) { next(err) }
}

export const deletePreview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const missing = () => { res.status(404).json({ message: 'Message not found' }) }
  try {
    const userId = req.user!.sub
    const messageId = String(req.params.messageId)
    if (!isValidObjectId(messageId)) { missing(); return }
    const msg = await Message.findById(messageId).select('conversationId kind authorId').lean()
    if (!msg) { missing(); return }
    const access = await messageAccessFor(msg, userId)
    if (!access.open) { missing(); return }
    // `bits` is null in a DM or a group, where only the author may.
    const moderator = access.bits !== null && has(access.bits, 'ManageMessages')
    if (msg.authorId.toString() !== userId && !moderator) {
      res.status(403).json({ message: 'Cannot remove a preview from another user\'s message' }); return
    }

    const removed = await removePreview(messageId, String(req.params.previewId))
    if (!removed) { res.status(404).json({ message: 'Preview not found' }); return }
    sendPreviews(removed.msg, removed.previews)
    res.json({ ok: true })
  } catch (err) { next(err) }
}
