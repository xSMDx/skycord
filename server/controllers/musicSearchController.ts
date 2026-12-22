/**
 * Search across everything a member can play: their own library, then the
 * catalog, in one answer; and the pictures that go with the catalog's songs.
 *
 * The caching, the limits and what may leave the API are in
 * server/utils/musicSearch.ts. What is decided here is only the shape of the
 * request and of the answer.
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { Types } from 'mongoose'
import { Track } from '../models/Track'
import { catalogStatus, type CatalogStatus } from '../utils/musicService'
import {
  RESULTS_PER_GROUP, catalogHit, catalogCoverFor, catalogCoverPath, checkQuery, searchCatalog,
  warmCatalogCovers, type Hit,
} from '../utils/musicSearch'

/** Same as the library controller's: a rejected promise must reach the error middleware, not vanish. */
const wrap = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next: NextFunction) => { void fn(req, res).catch(next) }

const bad = (res: Response, reason: string, status = 400): void => { res.status(status).json({ message: reason }) }

const SCOPES = ['all', 'library', 'catalog'] as const
type Scope = (typeof SCOPES)[number]
/** Songs only, for now: artists and playlists are not built, and say so rather than answer with nothing. */
const TYPES = ['songs'] as const

/** A query parameter that is one of a few words, or absent (the first), else null. */
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null =>
  v === undefined ? allowed[0] : typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : null

/**
 * The caller's own songs matching the words, newest first: the library's own
 * rule (the owner's tracks, found through the text index) and the library's
 * own card shape. No pattern is built from what the member typed.
 *
 * Null when the library could not be read. Said in fixed words: an error from
 * the database can carry what was asked for.
 */
const libraryHits = async (userId: string, key: string): Promise<{ hits: Hit[]; savedIds: Set<string> } | null> => {
  try {
    const tracks = await Track
      .find({ ownerId: new Types.ObjectId(userId), $text: { $search: key } })
      .sort({ createdAt: -1 })
      .limit(RESULTS_PER_GROUP)
    // A saved catalog song among them has its cover learned in the background.
    warmCatalogCovers(userId, tracks)
    const hits = tracks.map((t): Hit => ({
      source: 'library',
      id: String(t._id),
      title: t.title,
      artist: t.artist || null,
      durationSec: t.durationSec,
      cover: t.coverWebp ?? null,
      coverPath: t.store.kind === 'catalog' ? catalogCoverPath(t.store.id) : null,
    }))
    // The catalog ids of the saved songs among them: the catalog group leaves those out.
    const savedIds = new Set(tracks.filter(t => t.store.kind === 'catalog').map(t => String(t.store.id)))
    return { hits, savedIds }
  } catch {
    console.warn('[music] library search failed')
    return null
  }
}

/**
 * `GET /music/search?q=&scope=all|library|catalog&type=songs`
 *
 * `{ library, catalog, catalogStatus }`, at most 20 songs in each group. A
 * catalog that cannot answer (down, absent, or searched too much) is still a
 * 200: the library's hits are the member's own and are shown regardless, and
 * `catalogStatus` says what happened to the other group.
 *
 * A library-only search never waits on the music service: nothing is searched,
 * looked up or fetched for the answer (the covers of saved songs in it are
 * learned afterwards), and `catalogStatus` is what the API last learned
 * (`catalogStatus()`, which at most starts a refresh in the background). On an
 * API that has only just started that reads `absent`; the library hits do not
 * care. Where the catalog is searched (`all`, `catalog`) the status is asked
 * fresh, because the answer there is about the catalog.
 */
export const searchMusic = wrap(async (req: Request, res: Response): Promise<void> => {
  const checked = checkQuery(req.query.q)
  if (!checked.ok) { bad(res, checked.reason); return }
  const scope: Scope | null = oneOf(req.query.scope, SCOPES)
  if (!scope) { bad(res, 'scope must be all, library or catalog.'); return }
  if (!oneOf(req.query.type, TYPES)) { bad(res, 'type must be songs.'); return }

  const userId = req.user!.sub
  const [library, catalog] = await Promise.all([
    scope === 'catalog' ? { hits: [] as Hit[], savedIds: new Set<string>() } : libraryHits(userId, checked.key),
    scope === 'library' ? null : searchCatalog(String(req.query.q), userId),
  ])
  if (!library) { bad(res, 'Search did not work. Try again.', 500); return }

  const status: CatalogStatus | 'rate-limited' =
    !catalog ? catalogStatus() : catalog.ok ? 'ready' : catalog.reason
  // A saved song is listed once: in the library group, never again in the catalog's.
  res.json({
    library: library.hits,
    catalog: catalog?.ok ? catalog.tracks.map(catalogHit).filter(h => !library.savedIds.has(h.id)) : [],
    catalogStatus: status,
  })
})

/**
 * `GET /music/cover/catalog/:id`
 *
 * A catalog song's cover, through this API, for an id this API has handed out
 * (see catalogCoverFor). Kept by the browser for a day, and for this member
 * alone: it is the same picture for everyone, but nothing shared is gained by
 * letting a proxy keep it.
 */
export const getCatalogCover = wrap(async (req: Request, res: Response): Promise<void> => {
  const cover = await catalogCoverFor(String(req.params.id), req.user!.sub)
  if (!cover) { bad(res, 'No such cover.', 404); return }
  res.status(200).set({
    'content-type': cover.type,
    'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff',
  }).send(cover.body)
})
