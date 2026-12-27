/**
 * One link in, one preview out. Every request for a link shares one deadline,
 * and the fetcher comes in as a parameter, so this file opens no connection of
 * its own. It never throws: the caller only learns found, nothing there, or
 * could not reach it (which is remembered for less long), and of a YouTube link
 * whether no connection to YouTube was possible at all.
 */

import { sniff } from '../utils/attachmentSniff'
import { linkedFile } from './files'
import { gifTitle, isAnimated, isGifPage } from './gifs'
import { decodeHtml, readMeta } from './pageMeta'
import { parseSteam, steamAnswerUrl, steamDraft } from './steam'
import { cleanText } from './text'
import type {
  Draft, FetchOutcome, FetchRequest, Fetcher, PreviewPicture, ReadRule, ResolvedPreview,
} from './types'
import { YOUTUBE_HOSTS, parseYouTube, youtubeAnswerUrl, youtubeDraft, type YouTubeLink } from './youtube'

export type SavePicture = (body: Buffer) => Promise<PreviewPicture | null>

export interface ResolveDeps {
  fetch: Fetcher
  savePicture: SavePicture
  steamCountry: string
  /** Only YouTube, Steam, Tenor and Giphy are contacted. */
  knownOnly: boolean
  now?: () => number
}

export type ResolveResult =
  | { state: 'found'; preview: ResolvedPreview }
  | { state: 'nothing' }
  | { state: 'failed'; unreachable?: true }

const LINK_MS = 10_000
const MB = 1024 * 1024
const PAGE: ReadRule = { maxBytes: 512 * 1024, over: 'cut', stopAtHeadEnd: true }
const ANSWER: ReadRule = { maxBytes: 512 * 1024, over: 'fail' }
const LINKED_PICTURE: ReadRule = { maxBytes: 8 * MB, over: 'fail' }
export const CARD_PICTURE_BYTES = 4 * MB
const CARD_PICTURE: ReadRule = { maxBytes: CARD_PICTURE_BYTES, over: 'fail' }
/** Enough to tell a video from a file; nothing more of either is wanted. */
const FIRST_BYTES: ReadRule = { maxBytes: 64 * 1024, over: 'cut' }
const FILE_TYPE = /^(?:audio|text|application|binary)\//
/** The type is the other server's to write, so only a plain, short one is kept. */
const PLAIN_TYPE = /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/

const PAGE_FIRST = 'text/html,application/xhtml+xml,image/*;q=0.9,video/*;q=0.8,*/*;q=0.5'
/** Picture sites answer a link to a picture with a page about it when a page is asked for first. */
const PICTURE_FIRST = 'image/*,text/html;q=0.8,*/*;q=0.5'
const PICTURE_NAME = /\.(?:gif|webp|png|jpe?g|avif)$/i

const KNOWN = [
  'youtube.com', 'youtu.be', 'ytimg.com', 'steampowered.com', 's.team',
  'steamcommunity.com', 'steamstatic.com', 'steamusercontent.com', 'tenor.com', 'giphy.com',
]
const knownHost = (host: string): boolean => KNOWN.some(d => host === d || host.endsWith(`.${d}`))

const isHtml = (type: string): boolean => type === 'text/html' || type === 'application/xhtml+xml'

type Read = Extract<FetchOutcome, { ok: true }>
type Failure = Extract<FetchOutcome, { ok: false }>
type Miss = 'nothing' | 'failed' | 'unreachable'
/** A draft still needs its picture; a linked picture or video is already whole. */
type Step = Draft | ResolvedPreview | Miss
type Stored = { picture: PreviewPicture; body: Buffer }

/** Of a picture as stored: the type and length of its bytes, not what the other server said. */
const pictureMedia = ({ picture, body }: Stored) =>
  ({ mime: sniff(body).mime, width: picture.width, height: picture.height, size: body.length })

/** No connection at all. A network that blocks a site often answers its name with a private address. */
const NO_CONNECTION: ReadonlySet<string> = new Set(['dns', 'unreachable', 'timeout', 'blocked'])

const miss = ({ reason, status }: Failure): Miss => {
  if (reason === 'status') return status !== undefined && (status >= 500 || status === 429) ? 'failed' : 'nothing'
  return reason === 'dns' || reason === 'unreachable' || reason === 'timeout' || reason === 'redirects'
    ? 'failed'
    : 'nothing'
}

const hostName = (url: URL): string | null => cleanText(url.hostname.replace(/^www\./, ''), 60)

const SIGN_IN_HOST = /^(?:login|signin|auth|accounts|consent)\./
const SIGN_IN_PATH = /^\/(?:accounts?\/)?(?:login|signin|sign-in|sign_in)(?:[/.]|$)/i
const signInPage = (url: URL): boolean => SIGN_IN_HOST.test(url.hostname) || SIGN_IN_PATH.test(url.pathname)

const pageDraft = (page: Read): Draft | Miss => {
  if (!isHtml(page.type)) return 'nothing'
  const meta = readMeta(decodeHtml(page.body, page.charset), page.url)
  let title = meta.title
  if (!meta.declared || !title) return 'nothing'
  let site = meta.site ?? hostName(new URL(page.url))
  const steam = /^Steam (Workshop|Community) ?:: ?/.exec(title)
  if (steam) {
    site = `Steam ${steam[1]}`
    title = title.slice(steam[0].length) || site
  }
  const at = new URL(page.url)
  const gif = isGifPage(at)
    ? { site: at.hostname.endsWith('giphy.com') ? 'GIPHY' : 'Tenor', title: gifTitle(title) }
    : undefined
  return {
    kind: 'page', site, title, description: meta.description, author: null, adult: meta.adult,
    pictures: meta.image ? [meta.image] : [], ...(gif ? { gif } : {}),
  }
}

const resolver = (deps: ResolveDeps) => {
  const now = deps.now ?? Date.now
  const deadline = now() + LINK_MS
  const allowHost = deps.knownOnly ? knownHost : undefined

  const get = (url: string, accept: string, rule: FetchRequest['rule']): Promise<FetchOutcome> =>
    deps.fetch(url, { accept, rule, deadline, ...(allowHost ? { allowHost } : {}) })

  const read = (url: string): Promise<FetchOutcome> =>
    get(url, PICTURE_NAME.test(new URL(url).pathname) ? PICTURE_FIRST : PAGE_FIRST, type =>
      isHtml(type) ? PAGE
        : type.startsWith('image/') ? LINKED_PICTURE
          : type.startsWith('video/') || FILE_TYPE.test(type) ? FIRST_BYTES
            : null)

  const ask = (url: string) => get(url, 'application/json', type => (type === 'application/json' ? ANSWER : null))

  const json = (body: Buffer): unknown => {
    try { return JSON.parse(body.toString('utf8')) } catch { return undefined }
  }

  /** For a video YouTube will not describe: its page, which then cannot be played here. */
  const youtubeFromPage = async (link: YouTubeLink, url: string, already?: Read): Promise<Step> => {
    const page = already ?? await read(url)
    if (!page.ok) return miss(page)
    // A consent or sign-in wall is served from another address.
    if (!YOUTUBE_HOSTS.has(new URL(page.url).hostname) || !isHtml(page.type)) return 'nothing'
    const meta = readMeta(decodeHtml(page.body, page.charset), page.url)
    const title = (meta.title ?? '').replace(/(?:^| )- YouTube$/, '')
    if (!title || title.toLowerCase() === 'youtube') return 'nothing'
    const draft = youtubeDraft(link, { title, thumbnail_url: meta.image })
    return draft ? { ...draft, adult: meta.adult, youtube: { ...link, playable: false } } : 'nothing'
  }

  const youtube = async (link: YouTubeLink, url: string, already?: Read): Promise<Step> => {
    const out = await ask(youtubeAnswerUrl(link))
    if (!out.ok) {
      if (out.status === 401 || out.status === 403) return youtubeFromPage(link, url, already)
      // Only for a link written as YouTube's: a short link's own server could be slow on purpose.
      return !already && NO_CONNECTION.has(out.reason) ? 'unreachable' : miss(out)
    }
    return youtubeDraft(link, json(out.body)) ?? 'nothing'
  }

  const steam = async (appId: number, url: string, already?: Read): Promise<Step> => {
    const out = await ask(steamAnswerUrl(appId, deps.steamCountry))
    if (!out.ok) return miss(out)
    const answer = json(out.body)
    const entry = (answer as Record<string, { success?: unknown } | undefined> | null | undefined)?.[String(appId)]
    if (entry?.success !== false) return steamDraft(appId, answer, new Date(now())) ?? 'nothing'

    const page = already ?? await read(url)
    if (!page.ok) return miss(page)
    // Steam sends a game it will not show to its front page, which is not this game.
    if (parseSteam(new URL(page.url)) !== appId) return 'nothing'
    const draft = pageDraft(page)
    return typeof draft !== 'string' && draft.title === 'Steam' ? 'nothing' : draft
  }

  /** The known site a link belongs to, or null. `already` is the page, if it has been read. */
  const known = (url: URL, already?: Read): Promise<Step> | null => {
    const video = parseYouTube(url)
    if (video) return youtube(video, url.href, already)
    const appId = parseSteam(url)
    return appId ? steam(appId, url.href, already) : null
  }

  const other = async (url: URL): Promise<Step> => {
    const out = await read(url.href)
    if (!out.ok) return miss(out)
    const final = new URL(out.url)
    const taken = known(final, out)
    if (taken) return taken
    // Sent to a sign-in page: its title would describe the wall, not the link.
    if (signInPage(final) && !signInPage(url)) return 'nothing'
    if (isHtml(out.type)) return pageDraft(out)

    const last = final.pathname.slice(final.pathname.lastIndexOf('/') + 1)
    let name = last
    try { name = decodeURIComponent(last) } catch { /* shown as written */ }
    const card = {
      site: hostName(final), title: cleanText(name, 200), description: null, author: null, adult: false,
    }
    if (out.type.startsWith('image/')) {
      const picture = await deps.savePicture(out.body)
      if (!picture) return 'nothing'
      const kind = isAnimated(out.body) ? 'gif' : 'image'
      return { ...card, kind, picture, media: pictureMedia({ picture, body: out.body }) }
    }
    const file = linkedFile(url, final, out.type)
    // Sound often comes in the same container as video.
    const found = out.type.startsWith('audio/') || file?.audio ? null : sniff(out.body)
    if (found?.kind === 'video') {
      const media = { mime: found.mime, width: found.width, height: found.height, size: out.length }
      return { ...card, kind: 'video', picture: null, media }
    }
    if (!file) return 'nothing'
    const media = {
      mime: PLAIN_TYPE.test(out.type) ? out.type : 'application/octet-stream',
      width: null, height: null, size: out.length ?? (out.complete ? out.body.length : null),
    }
    // The name keeps its ending, and the site is the one in the message: what a click opens.
    const kind = file.audio ? 'audio' : 'file'
    return { ...card, kind, site: hostName(url), title: file.name, picture: null, media }
  }

  /** The first candidate that can be kept. A card never fails for its picture. */
  const cardPicture = async (candidates: string[], rule: ReadRule): Promise<Stored | null> => {
    for (const url of candidates.slice(0, 4)) {
      if (now() >= deadline) break
      try {
        const out = await get(url, 'image/*', type => (type.startsWith('image/') ? rule : null))
        if (!out.ok) continue
        const picture = await deps.savePicture(out.body)
        if (picture) return { picture, body: out.body }
      } catch { /* the next one */ }
    }
    return null
  }

  return async (link: string): Promise<ResolveResult> => {
    let url: URL
    try { url = new URL(link) } catch { return { state: 'nothing' } }
    // A youtube-nocookie link passes: all that is asked for it is on youtube.com.
    if (allowHost && !allowHost(url.hostname) && !parseYouTube(url)) return { state: 'nothing' }

    const step = await (known(url) ?? other(url))
    if (step === 'unreachable') return { state: 'failed', unreachable: true }
    if (typeof step === 'string') return { state: step }
    if (!('pictures' in step)) return { state: 'found', preview: step }
    // The picture addresses stop here: the app must never learn them.
    const { pictures, gif, ...rest } = step
    const stored = await cardPicture(pictures, gif ? LINKED_PICTURE : CARD_PICTURE)
    // A GIF page without its GIF would be an advert for the GIF site.
    if (gif && !stored) return { state: 'nothing' }
    const card = { ...rest, picture: stored?.picture ?? null }
    if (!gif || !stored || !isAnimated(stored.body)) return { state: 'found', preview: card }
    const media = pictureMedia(stored)
    return { state: 'found', preview: { ...card, ...gif, kind: 'gif', description: null, media } }
  }
}

export const resolveLink = async (url: string, deps: ResolveDeps): Promise<ResolveResult> => {
  try {
    return await resolver(deps)(url)
  } catch {
    return { state: 'failed' }
  }
}
