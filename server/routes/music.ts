import { Router, raw } from 'express'
import { requireAuth } from '../middleware/auth'
import { musicUploadLimit } from '../middleware/rateLimit'
import {
  listTracks, uploadTrack, importTrack, deleteTrack, streamTrack, streamCatalogHit, saveCatalogTrack, likeTrack,
  listPlaylists, getPlaylist, createPlaylist, renamePlaylist, deletePlaylist,
  addToPlaylist, removeFromPlaylist,
} from '../controllers/musicLibraryController'
import { getHistory } from '../controllers/musicHistoryController'
import { searchMusic, getCatalogCover } from '../controllers/musicSearchController'
import { catalogStatusFresh } from '../utils/musicService'

const router = Router()

router.use(requireAuth)

// ── sources ─────────────────────────────────────────────────────────────────
/**
 * Where a member can get songs from on this instance: their own library
 * always, and the catalog when the music service has a provider for one.
 * `catalog` says how it is right now (`ready`, `unavailable`, or `absent`),
 * so a source that is down can be shown as down instead of as missing.
 * `import` is for sources a host can switch on later; none exist yet.
 *
 * A route of its own, not part of the instance profile: that is built once, at
 * start, and this changes with the service. The status is read from what the
 * API has learned of the service (a minute old at most), not asked per request.
 */
router.get('/sources', async (_req, res) => {
  const catalog = await catalogStatusFresh()
  res.json({
    sources: catalog === 'absent' ? ['library'] : ['library', 'catalog'],
    import: [],
    catalog,
  })
})

// ── search ──────────────────────────────────────────────────────────────────
router.get('/search', searchMusic)

/**
 * The id is in the pattern (the same as COVER_ID in utils/musicSearch.ts), not
 * only checked in the handler: Express decodes a parameter before any handler
 * runs, and an id that does not decode would be a 500 with its text in the log.
 * One that does not match falls through to the ordinary 404 instead.
 */
router.get('/cover/catalog/:id([A-Za-z0-9_-]{1,64})', getCatalogCover)

// A search hit nobody has saved, in the personal player. The id is bounded in
// the pattern for the same reason as the cover's.
router.get('/catalog/:id([A-Za-z0-9_-]{1,64})/audio', streamCatalogHit)

// ── tracks ──────────────────────────────────────────────────────────────────
router.get('/tracks', listTracks)

/**
 * The body is piped straight to the music service, so no body parser may
 * touch it first — express.json() further up the stack would consume the
 * stream and hand the controller an empty request. `raw` with a type that
 * matches nothing is the way to say "leave this alone": the route still
 * runs, and req is still the untouched stream.
 */
router.post('/tracks/upload', musicUploadLimit, raw({ type: () => false }), uploadTrack)

// Importing is the same work with a different source of bytes, and the same
// cost to the server, so it shares the music upload limiter rather than the
// general one.
router.post('/tracks/import', musicUploadLimit, importTrack)

// A catalog song kept as a reference: nothing is uploaded or fetched.
router.post('/tracks/catalog', saveCatalogTrack)

router.get('/tracks/:trackId/audio', streamTrack)
router.patch('/tracks/:trackId', likeTrack)
router.delete('/tracks/:trackId', deleteTrack)

// ── playlists ───────────────────────────────────────────────────────────────
router.get('/playlists', listPlaylists)
router.post('/playlists', createPlaylist)
router.get('/playlists/:playlistId', getPlaylist)
router.patch('/playlists/:playlistId', renamePlaylist)
router.delete('/playlists/:playlistId', deletePlaylist)
router.post('/playlists/:playlistId/tracks', addToPlaylist)
router.delete('/playlists/:playlistId/tracks/:index', removeFromPlaylist)
// ── history ─────────────────────────────────────────────────────────────────
router.get('/history/:voiceChannelId', getHistory)

export default router
