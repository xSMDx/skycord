/**
 * From a saved message to the cards on it. Nothing here delays the send: a job
 * starts after the save, asks the cache or the network, then writes the result
 * in one step that only applies if the message still has the text the links
 * came from. The cache and the limits live in memory on purpose; a stored cache
 * would be a list of posted links that outlives the messages. A cached card may
 * name a picture that has since been pushed out, so it is asked about first.
 */

import { randomBytes } from 'crypto'
import { config } from '../config/env'
import { Message } from '../models/Message'
import { keyedLock } from '../utils/keyedLock'
import { allowsInChannel, messageAccessFor } from '../utils/messageAccess'
import { classifyHas } from '../utils/searchFields'
import { sendPreviews } from './broadcast'
import { onMessageSaved, type SavedMessage } from './hook'
import { cacheKey, previewLinks } from './links'
import { keepPicture, savePicture } from './pictures'
import { resolveLink, type ResolveResult } from './resolve'
import { fetchPublic } from './safeFetch'
import { parseSteam } from './steam'
import type { LinkPreview } from './types'
import { parseYouTube } from './youtube'

/** `remember: false`: good for those waiting for it, not for whoever asks next. */
type Answer = ResolveResult & { remember?: false }

export interface ServiceDeps {
  /** `author` is whose link caused this fetch: what it stores is counted to them. */
  resolve: (url: string, author: string) => Promise<Answer>
  /** Marks a stored picture as used and tells whether it is still there. Missing: always. */
  keepPicture?: (key: string) => Promise<boolean>
  send: (msg: SavedMessage, previews: LinkPreview[]) => void
  ownHosts: readonly string[]
  /** No event is sent sooner than this after the save: the app must know the message first. */
  waitMs?: number
  now?: () => number
}

const MINUTE = 60_000
const AT_ONCE = 4
const WAITING = 100
const NEW_PER_MINUTE = 20
const CACHED = 500
const FOUND_MS = 6 * 60 * MINUTE
const STEAM_MS = 60 * MINUTE
const NOTHING_MS = 30 * MINUTE
const FAILED_MS = 5 * MINUTE

// ── Writing ─────────────────────────────────────────────────────────────────

/** `embed` follows the previews; the rest of `has` follows the text. */
const hasStage = (msg: SavedMessage) => {
  const fromText = classifyHas(msg.content, msg.attachments ?? [])
  return {
    $set: {
      has: {
        $cond: [
          { $and: [{ $gt: [{ $size: '$previews' }, 0] }, { $not: [{ $in: ['embed', { $literal: fromText }] }] }] },
          { $concatArrays: [{ $literal: fromText }, ['embed']] },
          { $literal: fromText },
        ],
      },
    },
  }
}

/** The driver stores `undefined` as null, and an absent part must stay absent. */
const withoutUndefined = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, withoutUndefined(v)]),
  ) as T
}

/**
 * The stored list afterwards, or null when the message is gone or its text has
 * changed. `linksInText` also forgets removals of links no longer written.
 */
const write = async (msg: SavedMessage, list: LinkPreview[], linksInText?: string[]): Promise<LinkPreview[] | null> => {
  const forget = linksInText
    ? [{
        $set: {
          previewsRemoved: {
            $filter: { input: { $ifNull: ['$previewsRemoved', []] }, as: 'u', cond: { $in: ['$$u', { $literal: linksInText }] } },
          },
        },
      }]
    : []
  const after = await Message.findOneAndUpdate(
    { _id: msg._id, content: msg.content },
    [
      ...forget,
      {
        $set: {
          previews: {
            $filter: {
              input: { $literal: withoutUndefined(list) },
              as: 'p',
              cond: { $not: [{ $in: ['$$p.url', { $ifNull: ['$previewsRemoved', []] }] }] },
            },
          },
        },
      },
      hasStage(msg),
    ],
    { new: true, timestamps: false },
  ).select('previews').lean()
  return after ? after.previews ?? [] : null
}

/** Null when there is no such preview. */
export const removePreview = async (
  messageId: string, previewId: string,
): Promise<{ msg: SavedMessage; previews: LinkPreview[] } | null> => {
  // Tried again if the text changes in between, since `has` is worked out from it.
  for (let attempt = 0; attempt < 3; attempt++) {
    const msg = await Message.findById(messageId)
      .select('conversationId kind authorId content attachments previews').lean()
    if (!msg?.previews?.some(p => p.id === previewId)) return null
    const isIt = { $eq: ['$$p.id', { $literal: previewId }] }
    const after = await Message.findOneAndUpdate(
      { _id: msg._id, content: msg.content },
      [
        {
          $set: {
            previewsRemoved: {
              $concatArrays: [
                { $ifNull: ['$previewsRemoved', []] },
                { $map: { input: { $filter: { input: '$previews', as: 'p', cond: isIt } }, as: 'p', in: '$$p.url' } },
              ],
            },
          },
        },
        { $set: { previews: { $filter: { input: '$previews', as: 'p', cond: { $not: [isIt] } } } } },
        hasStage(msg),
      ],
      { new: true, timestamps: false },
    ).select('previews').lean()
    if (after) return { msg, previews: after.previews ?? [] }
  }
  return null
}

// ── Fetching ────────────────────────────────────────────────────────────────

/** The cache, the shared fetches and the limits. Null: this link stays plain. */
const lookups = ({ resolve, keepPicture }: ServiceDeps, now: () => number) => {
  // A Map keeps insertion order, so putting an entry back marks it as just used.
  const cache = new Map<string, { until: number; result: ResolveResult }>()
  const running = new Map<string, Promise<Answer>>()
  const queue: (() => void)[] = []
  const asked = new Map<string, number[]>()
  const said = new Map<string, number>()
  let active = 0

  const mayAsk = (author: string): boolean => {
    const since = now() - MINUTE
    if (asked.size > 1000) {
      for (const [who, times] of asked) if (times[times.length - 1] <= since) asked.delete(who)
    }
    const times = (asked.get(author) ?? []).filter(t => t > since)
    const ok = times.length < NEW_PER_MINUTE
    if (ok) times.push(now())
    asked.set(author, times)
    return ok
  }

  /** Only the two known sites are named: a log of others would be a log of what members share. */
  const complain = (url: URL): void => {
    const site = parseYouTube(url) ? 'YouTube' : parseSteam(url) ? 'Steam' : null
    if (!site || now() - (said.get(site) ?? -Infinity) < 60 * MINUTE) return
    said.set(site, now())
    console.warn(`[previews] could not reach ${site}; links to it stay plain.`)
  }

  const remember = (key: string, url: string, result: ResolveResult): void => {
    const parsed = new URL(url)
    if (result.state === 'failed') complain(parsed)
    const ms = result.state === 'failed' ? FAILED_MS
      : result.state === 'nothing' ? NOTHING_MS
        : parseSteam(parsed) ? STEAM_MS : FOUND_MS
    cache.delete(key)
    cache.set(key, { until: now() + ms, result })
    if (cache.size > CACHED) cache.delete(cache.keys().next().value as string)
  }

  const fetchInTurn = async (url: string, author: string): Promise<Answer> => {
    // A finished fetch hands its place straight to the next, so `active` stays.
    if (active < AT_ONCE) active++
    else await new Promise<void>(go => queue.push(go))
    try {
      return await resolve(url, author)
    } catch {
      return { state: 'failed' }
    } finally {
      const next = queue.shift()
      if (next) next()
      else active--
    }
  }

  const lookup = (url: string, author: string): Promise<ResolveResult | null> => {
    const key = cacheKey(url)
    const hit = cache.get(key)
    if (hit) {
      cache.delete(key)
      if (hit.until > now()) {
        cache.set(key, hit)
        const picture = hit.result.state === 'found' ? hit.result.preview.picture : null
        if (!picture || !keepPicture) return Promise.resolve(hit.result)
        return keepPicture(picture.key).then(
          kept => {
            if (kept) return hit.result
            // Someone else may have dropped it, and put a fresh one there.
            if (cache.get(key) === hit) cache.delete(key)
            return lookup(url, author)
          },
          // Not knowing is no reason to ask the site again: this link stays plain.
          () => null,
        )
      }
    }
    const already = running.get(key)
    if (already) return already
    if (active >= AT_ONCE && queue.length >= WAITING) return Promise.resolve(null)
    if (!mayAsk(author)) return Promise.resolve(null)
    const fetch = fetchInTurn(url, author).then(result => {
      running.delete(key)
      if (result.remember !== false) remember(key, url, result)
      return result
    })
    running.set(key, fetch)
    return fetch
  }
  return lookup
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export const createPreviewService = (deps: ServiceDeps): {
  saved: (msg: SavedMessage, how: 'new' | 'edit') => void
  idle: () => Promise<void>
} => {
  const waitMs = deps.waitMs ?? 300
  const lock = keyedLock()
  const pending = new Set<Promise<void>>()
  // Per message, how to tell the newest job that its text is out of date.
  const newest = new Map<string, () => void>()
  const lookup = lookups(deps, deps.now ?? Date.now)

  /** Links that may have a card: none without the permission to embed them. */
  const linksOf = async (msg: SavedMessage): Promise<string[]> => {
    const links = previewLinks(msg.content, { ownHosts: deps.ownHosts })
    if (!links.length || msg.kind !== 'channel') return links
    const access = await messageAccessFor(msg, msg.authorId.toString())
    return access.open && allowsInChannel(access.bits, 'EmbedLinks') ? links : []
  }

  const job = async (
    msg: SavedMessage, how: 'new' | 'edit', savedAt: number, outdated: Promise<'outdated'>,
  ): Promise<void> => {
    /** Until `waitMs` after the save. One more than asked: a timer may fire early. */
    const settle = async () => {
      const early = waitMs - (Date.now() - savedAt)
      if (early > 0) await new Promise(r => setTimeout(r, early + 1))
    }

    const links = await linksOf(msg)
    if (how === 'new' && !links.length) return

    let kept: LinkPreview[] = []
    let removed: string[] = []
    if (how === 'edit') {
      const stored = await Message.findById(msg._id).select('previews +previewsRemoved').lean()
      if (!stored) return
      const before = stored.previews ?? []
      kept = before.filter(p => links.includes(p.url))
      removed = stored.previewsRemoved ?? []
      // Written even when the list is the same: the save worked `has` out from
      // an older copy of the message.
      const after = await write(msg, kept, links)
      if (!after) return
      if (kept.length < before.length) {
        await settle()
        deps.send(msg, after)
      }
    }

    const wanted = links.filter(url => !removed.includes(url) && !kept.some(p => p.url === url))
    if (!wanted.length) return
    const author = msg.authorId.toString()
    // A newer save ends the wait. The fetches go on, and its job joins them.
    const results = await Promise.race([Promise.all(wanted.map(url => lookup(url, author))), outdated])
    if (results === 'outdated') return

    const fresh: LinkPreview[] = []
    results.forEach((r, i) => {
      if (r?.state !== 'found') return
      fresh.push({ ...r.preview, id: randomBytes(8).toString('base64url'), url: wanted[i] })
    })
    if (!fresh.length) return

    const list = links.flatMap(url => [...kept, ...fresh].filter(p => p.url === url))
    await settle()
    const after = await write(msg, list)
    // Nothing new in it when every fresh one was removed meanwhile.
    if (after?.some(p => fresh.some(f => f.id === p.id))) deps.send(msg, after)
  }

  const saved = (live: SavedMessage, how: 'new' | 'edit'): void => {
    // Copied now: the caller's document may be changed and saved again.
    const msg: SavedMessage = {
      _id: live._id, conversationId: live.conversationId, kind: live.kind,
      authorId: live.authorId, content: live.content, attachments: [...(live.attachments ?? [])],
    }
    const id = msg._id.toString()
    const savedAt = Date.now()
    newest.get(id)?.()
    let drop = () => {}
    const outdated = new Promise<'outdated'>(r => { drop = () => r('outdated') })
    newest.set(id, drop)

    const run: Promise<void> = lock(id, () => job(msg, how, savedAt, outdated))
      // The name only: a database error can quote the message.
      .catch(err => console.error('[previews] a message was left without:', (err as Error).name))
      .finally(() => {
        pending.delete(run)
        if (newest.get(id) === drop) newest.delete(id)
      })
    pending.add(run)
  }

  const idle = async (): Promise<void> => {
    while (pending.size) await Promise.all(pending)
  }

  return { saved, idle }
}

// ── Starting ────────────────────────────────────────────────────────────────

/** Links back to this instance get no card. An unreadable setting is skipped. */
const hostsOfOurOwn = (): string[] => [config.cors.clientOrigin, config.email.appUrl].flatMap(address => {
  try {
    const { hostname } = new URL(address)
    return hostname ? [hostname] : []
  } catch {
    return []
  }
})

/**
 * Wires the service to saved messages, once, at boot. With previews off a new
 * message is not looked at; edits still are, so that the card of a link edited
 * out leaves with it, and nothing is ever fetched.
 */
export const startPreviews = (): ReturnType<typeof createPreviewService> => {
  const { mode, steamCountry } = config.previews
  const resolve: ServiceDeps['resolve'] = async (url, author) => {
    if (mode === 'off') return { state: 'nothing' }
    let full = false
    const result = await resolveLink(url, {
      fetch: fetchPublic, steamCountry, knownOnly: mode === 'known',
      savePicture: body => savePicture(body, author, () => { full = true }),
    })
    // Missing its picture because of who posted it: others get their own try.
    const bare = !(result.state === 'found' && result.preview.picture)
    return full && bare ? { ...result, remember: false } : result
  }
  const service = createPreviewService({
    resolve,
    keepPicture,
    send: sendPreviews,
    ownHosts: hostsOfOurOwn(),
  })
  onMessageSaved(mode === 'off' ? (msg, how) => { if (how === 'edit') service.saved(msg, how) } : service.saved)
  return service
}
