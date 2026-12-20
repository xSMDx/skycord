import express, { Router, type RequestHandler } from 'express'
import { requireAuth } from '../middleware/auth'
import { getVoiceToken, moveVoiceCall, putStreamPreview, getStreamPreview } from '../controllers/voiceController'
import { listMyVoiceServers } from '../controllers/voiceServersController'
import { PREVIEW_MAX_BYTES } from '../utils/streamPreviews'

const router = Router()
router.use(requireAuth)

router.post('/token', getVoiceToken)
// Across every server the caller is in — the per-server list lives under
// /servers/:sid/voice-servers and is scoped to one community.
router.get('/servers', listMyVoiceServers)
// DM and group calls only — a voice channel's server is a channel setting.
router.post('/move', moveVoiceCall)

/**
 * A sharer's preview picture: raw JPEG bytes, on this route only. The global
 * express.json ignores image/jpeg, so nothing has read the body before this.
 * body-parser reports an oversize body as an error the app's handler would
 * turn into a 500, so it is answered here as the 413 it is.
 */
const rawJpeg = express.raw({ type: 'image/jpeg', limit: PREVIEW_MAX_BYTES })
const previewBody: RequestHandler = (req, res, next) => {
  rawJpeg(req, res, (err?: unknown) => {
    if ((err as { type?: string } | undefined)?.type === 'entity.too.large') {
      res.status(413).json({ message: 'A preview is at most 48 KB' }); return
    }
    next(err)
  })
}
router.put('/stream-preview', previewBody, putStreamPreview)
router.get('/stream-preview/:channelId/:userId', getStreamPreview)

export default router
