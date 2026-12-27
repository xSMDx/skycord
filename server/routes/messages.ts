import { Router } from 'express'
import { requireAuth } from '../middleware/auth'
import { getDMMessages, sendDMMessage, deleteMessage, editMessageContent } from '../controllers/messagesController'
import { deletePreview } from '../controllers/previewsController'
import { searchDMMessages } from '../controllers/searchController'
import { searchLimit } from '../middleware/rateLimit'

const router = Router()

router.use(requireAuth)

router.get('/dm/:partnerId',    getDMMessages)
router.get('/dm/:partnerId/search', searchLimit, searchDMMessages)
router.post('/dm/:partnerId',   sendDMMessage)
router.delete('/:messageId',    deleteMessage)
router.delete('/:messageId/previews/:previewId', deletePreview)
router.patch('/:messageId',     editMessageContent)

export default router
