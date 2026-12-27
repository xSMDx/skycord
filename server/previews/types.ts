/**
 * The shapes a link preview takes on its way through the server.
 *
 *   Draft            what a site said about itself, picture not fetched yet
 *   ResolvedPreview  the same with the picture stored here, and no owner yet;
 *                    this is what the cache holds
 *   LinkPreview      on a message: an id to remove it by, and the link as written
 *   WirePreview      what the app receives: a picture address on this server
 *
 * The address a picture came from stops at Draft. It is never stored on a
 * message and never sent, because an app that knew it could load it, and then
 * the other site would see who is reading.
 */

export type PreviewKind = 'youtube' | 'steam' | 'page' | 'image' | 'gif' | 'video' | 'audio' | 'file'

export interface PreviewPicture { key: string; width: number; height: number }

export interface YouTubeInfo {
  type: 'video' | 'short' | 'playlist'
  videoId: string | null
  listId: string | null
  /** Seconds. */
  start: number
  /** False when YouTube only lets it play on its own site. */
  playable: boolean
}

export interface SteamPrice {
  /** Written out by Steam, currency sign included. */
  now: string
  before: string | null
  /** Percent off, 0 for none. */
  discount: number
  /** When it was true. The app stops showing it after a few days. */
  at: Date
}

export interface SteamInfo {
  appId: number
  type: string
  free: boolean
  ageLimit: number
  price: SteamPrice | null
  platforms: ('windows' | 'mac' | 'linux')[]
  release: { soon: boolean; date: string | null }
}

export interface MediaInfo { mime: string; width: number | null; height: number | null; size: number | null }

/** What a link turned out to be, before it belongs to a message. */
export interface ResolvedPreview {
  kind: PreviewKind
  site: string | null
  title: string | null
  description: string | null
  /** YouTube channel, Steam developer. */
  author: string | null
  picture: PreviewPicture | null
  /** The site or game marks itself as adult; the app covers the picture. */
  adult: boolean
  youtube?: YouTubeInfo
  steam?: SteamInfo
  media?: MediaInfo
}

/** The same before its picture is fetched: addresses to try, best first. */
export interface Draft extends Omit<ResolvedPreview, 'picture'> {
  pictures: string[]
  /** A page on a GIF site: what the card says if its picture turns out to move. */
  gif?: { site: string; title: string }
}

/** As stored on a message. */
export interface LinkPreview extends ResolvedPreview {
  id: string
  /** The link as it stands in the message; what a click opens. */
  url: string
}

/** As sent to the app. */
export interface WirePreview extends Omit<LinkPreview, 'picture'> {
  picture: { url: string; width: number; height: number } | null
}

/** Relative, so it works on every origin the client is served from. */
export const pictureUrl = (key: string): string => `/messages/previews/${key}`

export const wirePreviews = (list: readonly LinkPreview[] | null | undefined): WirePreview[] =>
  (list ?? []).map(p => ({
    ...p,
    picture: p.picture
      ? { url: pictureUrl(p.picture.key), width: p.picture.width, height: p.picture.height }
      : null,
  }))

// ── Fetching ────────────────────────────────────────────────────────────────

export type FetchFail =
  | 'url' | 'blocked' | 'dns' | 'unreachable' | 'timeout'
  | 'status' | 'type' | 'too-big' | 'encoding' | 'redirects'

export interface ReadRule {
  maxBytes: number
  /** At the limit: keep what there is, or give up. */
  over: 'cut' | 'fail'
  /** Stop at </head> or <body>; nothing after it is wanted. */
  stopAtHeadEnd?: boolean
}

export interface FetchRequest {
  accept: string
  /** Chosen from the answer's type (lower case, no parameters). Null: not wanted. */
  rule: (contentType: string) => ReadRule | null
  /** Epoch milliseconds. Nothing runs past it. */
  deadline: number
  /** Asked for the first address and again for every redirect. */
  allowHost?: (hostname: string) => boolean
}

export type FetchOutcome =
  | { ok: true; url: string; type: string; charset: string | null; length: number | null; body: Buffer; complete: boolean }
  | { ok: false; reason: FetchFail; status?: number }

/** Settles once and never rejects. */
export type Fetcher = (url: string, req: FetchRequest) => Promise<FetchOutcome>
