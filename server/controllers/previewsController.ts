/**
 * Serving preview pictures. Public, like attachments: an `<img>` cannot send
 * the sign-in token, the key is 128 random bits, and the headers keep the file
 * from being anything but a picture. It only reads our own database; asking
 * for a picture never makes the server contact another site.
 */
import type { Request, Response, NextFunction } from 'express'
import { LinkPicture } from '../models/LinkPicture'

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
