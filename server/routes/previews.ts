/**
 * /messages/previews, the preview pictures. Mounted in app.ts beside
 * /messages/attachments and for the same reasons: a prefix every proxy already
 * passes on, and outside apiLimit, because a chat asks once per picture.
 */
import { Router } from 'express'
import { previewReadLimit } from '../middleware/rateLimit'
import { servePicture } from '../controllers/previewsController'

const router = Router()

// Public: an <img> cannot send the Bearer token.
router.get('/:key', previewReadLimit, servePicture)

export default router
