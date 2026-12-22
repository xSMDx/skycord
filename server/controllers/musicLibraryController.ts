/**
 * A member's own music: tracks they own, playlists they arranged.
 *
 * Everything here is scoped to the caller. There is no "browse someone
 * else's library" endpoint and no sharing flag, because sharing music in
 * this app means playing it into a music channel — which shares the sound,
 * not the file. Keeping that distinction in the data layer rather than only
 * in the UI is what stops it eroding later.
 *
 * The audio itself never passes through this process in one piece. Uploads
 * stream to the music service, the normalised result streams back into
 * GridFS, and playback streams out — see server/utils/trackStore.ts. A catalog
 * song has nothing stored: it streams out of the service as it arrives there.
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { Types } from 'mongoose'
import { pipeline, Readable } from 'stream'
import { Track } from '../models/Track'
import { Playlist } from '../models/Playlist'
import { trackStore } from '../utils/trackStore'
import {
  capsFromEnv, libraryCapsFromEnv, canStoreTrack, canCreatePlaylist, canAddToPlaylist,
  checkPlaylistName, checkUrlShape,
} from '../utils/musicLimits'
import {
  musicConfigured, musicIngestUpload, musicIngestLink, musicCollect, musicDropIngest, catalogStream,
  type IngestAnswer,
} from '../utils/musicService'
import { lookupCatalog, warmCatalogCovers, catalogCoverPath, UNKNOWN_SONG } from '../utils/musicSearch'
import { PersonalStreams } from '../utils/personalStreams'
import { wellFormed } from '../utils/wellFormed'
import { keyedLock } from '../utils/keyedLock'

const caps = () => libraryCapsFromEnv()

/** Catalog songs playing in members' own players, one each. */
const personalStreams = new PersonalStreams(capsFromEnv().personalStreams)
const STREAMS_FULL = 'Too many people are playing private music db songs on their own right now. Try again soon.'
const SUPERSEDED = 'Another song was started.'

/**
 * Additions to one member's library happen one at a time, so a count of it
 * still holds at the write it allows. Keyed by the member.
 */
const withLibraryLock = keyedLock()

/**
 * The caller's id.
 *
 * `req.user.sub`, which is what verifyAccessToken puts there and what every
 * other controller reads. This asked for `req.userId` at first, which does
 * not exist — so `new Types.ObjectId(String(undefined))` threw, and because
 * Express 4 does not catch a rejected promise the request simply never
 * answered. Every route in this file hung, not only the one with the bug.
 */
const me = (req: Request): Types.ObjectId => new Types.ObjectId(req.user!.sub)

/**
 * Send a thrown handler to the error middleware instead of nowhere.
 *
 * The rest of the codebase does this with try/catch and `next(err)` in each
 * handler. There are a dozen here and one of them having been forgotten is
 * exactly the failure above — a hang with no log line and no response, which
 * is the worst thing a server can do with a bug.
 */
const wrap = (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next: NextFunction) => { void fn(req, res).catch(next) }

/** Errors are `{ message }` here, as everywhere else in this API. */
const bad = (res: Response, reason: string, status = 400): void => { res.status(status).json({ message: reason }) }

/** The shape the client renders. `store` and owner never leave the server. */
const card = (t: InstanceType<typeof Track>) => ({
  id:          String(t._id),
  title:       t.title,
  artist:      t.artist,
  album:       t.album,
  durationSec: t.durationSec,
  bytes:       t.bytes,
  cover:       t.coverWebp ?? null,
  // A reference keeps no picture: its cover comes through the catalog's cover route.
  coverPath:   t.store.kind === 'catalog' ? catalogCoverPath(t.store.id) : null,
  source:      t.source,
  scan:        t.scan,
  likedAt:     t.likedAt ? t.likedAt.toISOString() : null,
  // The member's own link an import came from: lets a heart on a link song find the copy already kept.
  sourceUrl:   t.sourceUrl ?? null,
  createdAt:   t.createdAt,
})

/** One track back, and its cover learned in the background if it is a saved song. */
const answerTrack = (req: Request, res: Response, t: InstanceType<typeof Track>): void => {
  warmCatalogCovers(req.user!.sub, [t])
  res.json({ track: card(t) })
}

// ── tracks ──────────────────────────────────────────────────────────────────

export const listTracks = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const q = String(req.query.q ?? '').trim()

  // $text for a real query, nothing for the whole library. Deliberately not
  // a regex: a leading-wildcard regex cannot use an index, and this is the
  // list that grows to 500 rows per member.
  const where = q
    ? { ownerId: owner, $text: { $search: q } }
    : { ownerId: owner }

  const tracks = await Track.find(where).sort({ createdAt: -1 }).limit(1000)
  const used = await usage(owner)
  // Nothing to await: the list never waits on the music service.
  warmCatalogCovers(req.user!.sub, tracks)
  res.json({ tracks: tracks.map(card), usage: used, caps: caps() })
})

const usage = async (owner: Types.ObjectId): Promise<{ tracks: number; bytes: number }> => {
  const [agg] = await Track.aggregate<{ tracks: number; bytes: number }>([
    { $match: { ownerId: owner } },
    { $group: { _id: null, tracks: { $sum: 1 }, bytes: { $sum: '$bytes' } } },
  ])
  return { tracks: agg?.tracks ?? 0, bytes: agg?.bytes ?? 0 }
}

/**
 * Both ways in finish the same way: the service holds a normalised file, we
 * pull it into GridFS and write the document. Factored out because the only
 * difference between an upload and an import is how the service got hold of
 * the bytes, and that difference ends at this point.
 */
const finishIngest = async (
  res: Response,
  owner: Types.ObjectId,
  answer: IngestAnswer,
  source: 'upload' | 'link',
  sourceUrl?: string,
): Promise<void> => {
  if (!answer.ok) { bad(res, answer.reason, 422); return }

  // The real size is only known now, after transcoding — the first cap check
  // happened before ingest with nothing to measure. See canStoreTrack.
  const used = await usage(owner)
  const room = canStoreTrack(used, answer.track.bytes, caps())
  if (!room.ok) {
    await musicDropIngest(answer.id)
    bad(res, room.reason, 409)
    return
  }

  const body = await musicCollect(answer.id)
  if (!body) { bad(res, 'That file could not be saved. Try again.', 502); return }

  let stored
  try {
    stored = await trackStore.put(Readable.fromWeb(body as never), {
      ownerId: owner,
      mimeType: answer.track.mimeType,
    })
  } catch {
    await musicDropIngest(answer.id)
    bad(res, 'That file could not be saved. Try again.', 502)
    return
  }

  const file = stored
  try {
    // The transcode took minutes and other songs can have been saved meanwhile,
    // so the library is counted again, together with the write.
    const outcome = await withLibraryLock(String(owner), async () => {
      const room = canStoreTrack(await usage(owner), file.bytes, caps())
      if (!room.ok) return { full: room.reason }
      return {
        doc: await Track.create({
          ownerId: owner,
          title:  answer.track.title,
          artist: answer.track.artist,
          album:  answer.track.album,
          durationSec: answer.track.durationSec,
          bytes:  file.bytes,
          coverWebp: answer.track.coverWebp,
          store: file.ref,
          source,
          sourceUrl,
          scan: answer.track.scan,
        }),
      }
    })
    if (outcome.full !== undefined) {
      await trackStore.remove(file.ref).catch(() => {})
      bad(res, outcome.full, 409)
      return
    }
    res.status(201).json({ track: card(outcome.doc) })
  } catch (err) {
    // The bytes are already in GridFS. Leaving them there on a failed write
    // is an orphan nobody will ever find, so the blob goes with the document.
    await trackStore.remove(stored.ref).catch(() => {})
    throw err
  }
}

export const uploadTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  if (!musicConfigured()) { bad(res, 'Music is not available on this server.', 503); return }
  const owner = me(req)

  // Cheap refusal before a minutes-long transcode: a member already at the
  // track ceiling cannot store this whatever it turns out to weigh.
  const first = canStoreTrack(await usage(owner), 0, caps())
  if (!first.ok) { bad(res, first.reason, 409); return }

  const answer = await musicIngestUpload(req, String(req.headers['content-type'] ?? ''))
  await finishIngest(res, owner, answer, 'upload')
})

export const importTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  if (!musicConfigured()) { bad(res, 'Music is not available on this server.', 503); return }
  const owner = me(req)

  const link = String((req.body as { url?: string })?.url ?? '')
  // The cheap text pass. The real check is on the resolved address, in the
  // service, behind a firewall — see music/src/urlGuard.ts.
  const shape = checkUrlShape(link)
  if (!shape.ok) { bad(res, shape.reason); return }

  const first = canStoreTrack(await usage(owner), 0, caps())
  if (!first.ok) { bad(res, first.reason, 409); return }

  const answer = await musicIngestLink(link)
  await finishIngest(res, owner, answer, 'link', link)
})

export const deleteTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const id = String(req.params.trackId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such track.', 404); return }

  const doc = await Track.findOneAndDelete({ _id: id, ownerId: owner })
  if (!doc) { bad(res, 'No such track.', 404); return }

  // Playlists keep stale ids rather than being rewritten here: a member with
  // fifty playlists should not wait on fifty updates to delete one track,
  // and readers already drop entries that no longer resolve.
  // A reference has no stored file, so there is none to remove.
  if (doc.store.kind === 'gridfs') await trackStore.remove(doc.store).catch(() => {})
  res.json({ ok: true })
})

/** The provider's text as a track keeps it: trimmed, no control characters, 200 at most. */
const tagText = (raw: string | null): string =>
  // eslint-disable-next-line no-control-regex
  wellFormed((raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200))

/**
 * `POST /music/tracks/catalog { id, like? }`
 *
 * Save a catalog song to the caller's library as a reference, and with `like`
 * mark it. Saving what is already saved answers with the one there is. Only the
 * id is the client's: everything else is what the lookup says about it, and the
 * provider's opaque `data` is not written.
 */
export const saveCatalogTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const { id, like } = (req.body ?? {}) as { id?: unknown; like?: unknown }
  // Checked here because `store.id` is not cast: an object in the filter would
  // be a query of the client's own making.
  if (typeof id !== 'string' || !id) { bad(res, UNKNOWN_SONG, 404); return }

  const where = { ownerId: owner, 'store.kind': 'catalog', 'store.id': id }
  // $min writes the date where there is none and leaves an earlier one alone.
  const liking = like === true ? { $min: { likedAt: new Date() } } : {}

  // What needs no catalog: the song is saved already (no lookup and no cap, so
  // it works with a full library and with the catalog down), or there is no
  // room for it. Only ever run under the member's lock: a count taken beside
  // another save can include this very song, just saved by a second tap.
  const settled = async () => {
    const kept = like === true
      ? await Track.findOneAndUpdate(where, liking, { new: true })
      : await Track.findOne(where)
    if (kept) return { doc: kept }
    // The count alone: a reference adds no bytes.
    const room = canStoreTrack({ tracks: (await usage(owner)).tracks, bytes: 0 }, 0, caps())
    return room.ok ? null : { full: room.reason }
  }

  let outcome = await withLibraryLock(String(owner), settled)
  if (!outcome) {
    // Outside the lock: a lookup can take seconds.
    const song = (await lookupCatalog([id], req.user!.sub)).get(id)
    if (!song) { bad(res, UNKNOWN_SONG, 404); return }

    const upsert = () => Track.findOneAndUpdate(
      where,
      {
        $setOnInsert: {
          title:  tagText(song.title) || 'Untitled',
          artist: tagText(song.artist),
          album:  tagText(song.album),
          durationSec: song.durationSec ?? 0,
          bytes:  0,
          source: 'catalog',
          scan:   'skipped',
          ...(song.artistId && song.artistId.length <= 300 ? { artistId: song.artistId } : {}),
        },
        ...liking,
      },
      { upsert: true, new: true },
    )
    // Asked again, the song or the room may have gone while the lookup ran. The
    // lock is this process's own: should an insert still meet another's, the
    // unique index refuses it, and run again it finds the one that is there.
    outcome = await withLibraryLock(String(owner), async () => (await settled()) ?? {
      doc: (await upsert().catch((err: { code?: number }) => {
        if (err.code !== 11000) throw err
        return upsert()
      }))!,
    })
  }
  if (outcome.full !== undefined) { bad(res, outcome.full, 409); return }
  answerTrack(req, res, outcome.doc)
})

/** `PATCH /music/tracks/:trackId { liked }`: the heart on a song already in the library. */
export const likeTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.trackId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such track.', 404); return }
  const liked = (req.body as { liked?: unknown } | undefined)?.liked
  if (typeof liked !== 'boolean') { bad(res, 'liked must be true or false.'); return }

  const doc = await Track.findOneAndUpdate(
    { _id: id, ownerId: me(req) },
    // Removed rather than set to null: $min would keep a null for ever.
    liked ? { $min: { likedAt: new Date() } } : { $unset: { likedAt: 1 } },
    { new: true },
  )
  if (!doc) { bad(res, 'No such track.', 404); return }
  answerTrack(req, res, doc)
})

/**
 * A catalog song, for one member's own player: from the music service straight
 * through to them.
 *
 * No range support: the player takes a song whole before it plays it. That is
 * also why a response that has begun and cannot be finished is destroyed and
 * never ended, so that half a song is not kept as a whole one. One taken over
 * before it began is answered instead: a browser may ask again by itself when a
 * connection dies unanswered, and two of a member's devices could then cut each
 * other off over and over.
 *
 * `saved` is what the member's library calls the song, for when the lookup has
 * nothing to say about it.
 */
const playCatalog = async (
  req: Request, res: Response, id: string, saved?: { title: string; artist: string },
): Promise<void> => {
  // Gone already: there is nobody to answer, a slot taken now would never be
  // given back, and it would end the stream they have moved on to.
  if (res.destroyed) return
  const slot = personalStreams.open(req.user!.sub)
  if (!slot) { bad(res, STREAMS_FULL, 503); return }

  // However the response ends, the slot is free and the service is let go.
  const over = new AbortController()
  res.once('close', () => { over.abort(); slot.done() })
  slot.signal.addEventListener('abort', () => {
    over.abort()
    if (res.headersSent) res.destroy()
    else res.status(409).type('text/plain').send(SUPERSEDED)
  }, { once: true })

  // Looked up each time for a fresh `data`, which is never stored and goes to the service alone.
  const found = (await lookupCatalog([id], req.user!.sub)).get(id)
  const song = found ?? saved
  const audio = song && await catalogStream(
    { id, data: found?.data ?? null, title: tagText(song.title), artist: tagText(song.artist) },
    over.signal,
  )
  // Taken over, and answered or cut already, or they left.
  if (over.signal.aborted) return
  if (!audio) { bad(res, UNKNOWN_SONG, 404); return }

  res.status(200).set({
    // The provider names the type. Only an audio one is taken at its word on this origin.
    'content-type': audio.type.startsWith('audio/') ? audio.type : 'application/octet-stream',
    ...(audio.length === null ? {} : { 'content-length': String(audio.length) }),
  })
  // Sent ahead of the first byte, so there is no moment with a song attached and
  // nothing sent: from here on, being taken over or breaking off cuts it.
  res.flushHeaders()
  // pipeline, not pipe: a song that breaks off destroys the response. Nothing
  // is said of why; an error from there can hold the provider's own words.
  pipeline(audio.body, res, () => {})
}

/** `GET /music/catalog/:id/audio`: a search hit the member has not saved. */
export const streamCatalogHit = wrap(async (req: Request, res: Response): Promise<void> => {
  await playCatalog(req, res, String(req.params.id))
})

/**
 * Stream a track for local playback.
 *
 * Range support is not a nicety here: without it an `<audio>` element cannot
 * seek, and a seek bar that does nothing is the first thing anyone notices.
 */
export const streamTrack = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const id = String(req.params.trackId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such track.', 404); return }

  const doc = await Track.findOne({ _id: id, ownerId: owner })
  if (!doc) { bad(res, 'No such track.', 404); return }

  const total = doc.bytes
  const ref = doc.store
  // A reference has nothing stored here: it plays out of the catalog.
  if (ref.kind === 'catalog') { await playCatalog(req, res, ref.id, doc); return }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))

  if (range) {
    const start = range[1] ? Number(range[1]) : 0
    const end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1
    if (!Number.isFinite(start) || start >= total || end < start) {
      res.status(416).set('content-range', `bytes */${total}`).end()
      return
    }
    res.status(206).set({
      'content-type': 'audio/webm',
      'content-range': `bytes ${start}-${end}/${total}`,
      'accept-ranges': 'bytes',
      'content-length': String(end - start + 1),
      'cache-control': 'private, max-age=3600',
    })
    trackStore.open(ref, { start, end }).pipe(res)
    return
  }

  res.status(200).set({
    'content-type': 'audio/webm',
    'content-length': String(total),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
  })
  trackStore.open(ref).pipe(res)
})

// ── playlists ───────────────────────────────────────────────────────────────

const playlistCard = (
  p: InstanceType<typeof Playlist>,
  tracks?: Array<ReturnType<typeof card>>,
) => ({
  id:          String(p._id),
  name:        p.name,
  description: p.description,
  trackIds:    p.trackIds.map(String),
  count:       tracks ? tracks.length : p.trackIds.length,
  ...(tracks ? { tracks } : {}),
  updatedAt:   p.updatedAt,
})

export const listPlaylists = wrap(async (req: Request, res: Response): Promise<void> => {
  const lists = await Playlist.find({ ownerId: me(req) }).sort({ updatedAt: -1 })
  res.json({ playlists: lists.map(p => playlistCard(p)) })
})

export const getPlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const id = String(req.params.playlistId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such playlist.', 404); return }

  const list = await Playlist.findOne({ _id: id, ownerId: owner })
  if (!list) { bad(res, 'No such playlist.', 404); return }

  // Resolved in the stored order, and entries whose track is gone simply
  // fall out — see the note on deleteTrack.
  const found = await Track.find({ _id: { $in: list.trackIds }, ownerId: owner })
  const byId = new Map(found.map(t => [String(t._id), t]))
  const tracks = list.trackIds.map(String).map(tid => byId.get(tid)).filter(Boolean).map(t => card(t!))

  warmCatalogCovers(req.user!.sub, found)
  res.json({ playlist: playlistCard(list, tracks) })
})

export const createPlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const body = req.body as { name?: string; description?: string }

  const named = checkPlaylistName(body?.name)
  if (!named.ok) { bad(res, named.reason); return }

  const room = canCreatePlaylist(await Playlist.countDocuments({ ownerId: owner }), caps())
  if (!room.ok) { bad(res, room.reason, 409); return }

  const list = await Playlist.create({
    ownerId: owner,
    name: String(body.name).trim(),
    description: String(body?.description ?? '').trim().slice(0, 300),
  })
  res.status(201).json({ playlist: playlistCard(list) })
})

export const renamePlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.playlistId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such playlist.', 404); return }

  const body = req.body as { name?: string; description?: string }
  const named = checkPlaylistName(body?.name)
  if (!named.ok) { bad(res, named.reason); return }

  const list = await Playlist.findOneAndUpdate(
    { _id: id, ownerId: me(req) },
    { name: String(body.name).trim(), description: String(body?.description ?? '').trim().slice(0, 300) },
    { new: true },
  )
  if (!list) { bad(res, 'No such playlist.', 404); return }
  res.json({ playlist: playlistCard(list) })
})

export const deletePlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.playlistId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such playlist.', 404); return }
  const gone = await Playlist.findOneAndDelete({ _id: id, ownerId: me(req) })
  if (!gone) { bad(res, 'No such playlist.', 404); return }
  // Only the arrangement is deleted. The tracks are the member's own and
  // outlive any list that mentioned them.
  res.json({ ok: true })
})

export const addToPlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const owner = me(req)
  const id = String(req.params.playlistId)
  const trackId = String((req.body as { trackId?: string })?.trackId ?? '')
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(trackId)) { bad(res, 'No such track.', 404); return }

  const list = await Playlist.findOne({ _id: id, ownerId: owner })
  if (!list) { bad(res, 'No such playlist.', 404); return }

  // Owned by the caller, or a member could add a track id they guessed and
  // read its title back out of the playlist view.
  const owns = await Track.exists({ _id: trackId, ownerId: owner })
  if (!owns) { bad(res, 'No such track.', 404); return }

  const room = canAddToPlaylist(list.trackIds.length, caps())
  if (!room.ok) { bad(res, room.reason, 409); return }

  // Duplicates are allowed on purpose — a playlist is a sequence, and the
  // same track twice in one is a thing people do deliberately.
  list.trackIds.push(new Types.ObjectId(trackId))
  await list.save()
  res.json({ playlist: playlistCard(list) })
})

export const removeFromPlaylist = wrap(async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.playlistId)
  if (!Types.ObjectId.isValid(id)) { bad(res, 'No such playlist.', 404); return }

  const list = await Playlist.findOne({ _id: id, ownerId: me(req) })
  if (!list) { bad(res, 'No such playlist.', 404); return }

  // By position, not by id: duplicates are allowed, so removing "that track"
  // has to mean the one the member clicked rather than the first match.
  const at = Number(req.params.index)
  if (!Number.isInteger(at) || at < 0 || at >= list.trackIds.length) { bad(res, 'No such entry.', 404); return }

  list.trackIds.splice(at, 1)
  await list.save()
  res.json({ playlist: playlistCard(list) })
})
