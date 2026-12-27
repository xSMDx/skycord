/**
 * The rules a link card is drawn by: its shape, its words and the addresses it
 * may use. Pure, so they are tested without a component.
 *
 * A preview describes another site, so nothing in it is taken on trust: a part
 * that is missing or wrong leaves its place empty rather than breaking a card.
 */
import type { LinkPreview, SteamInfo, YouTubeInfo } from '@/types'

export type CardShape = 'gif' | 'photo' | 'video' | 'game' | 'tile' | 'file' | 'row'

/** `many`: the message has two or more previews, and cards become rows. */
export const cardShape = (p: LinkPreview, many: boolean): CardShape => {
  switch (p.kind) {
    case 'gif':     return p.picture ? 'gif' : 'row'
    case 'image':   return p.picture ? 'photo' : 'row'
    case 'file':
    case 'audio':   return 'file'
    case 'youtube': return many ? 'row' : 'video'
    case 'steam':   return many ? 'row' : 'game'
    case 'video':   return many ? 'row' : 'tile'
    default:        return 'row'
  }
}

const parsed = (url: string): URL | null => {
  try { return new URL(url) } catch { return null }
}

/** The address if it is a web address, for an href or a src. */
export const safeLink = (url: string): string | null => {
  const u = parsed(url)
  return u && (u.protocol === 'http:' || u.protocol === 'https:') ? url : null
}

/** A message that is only the link of a GIF we can show: the GIF takes its place. */
export const hidesText = (content: string, previews: readonly LinkPreview[] | undefined): boolean => {
  const text = content.trim()
  return !/\s/.test(text) && !!previews?.some(p => p.kind === 'gif' && !!p.picture && p.url === text)
}

/** A price was true when the link was posted; after this it is left out. */
const PRICE_LASTS_MS = 3 * 86_400_000

const PLATFORMS = [['windows', 'Windows'], ['mac', 'Mac'], ['linux', 'Linux']] as const

export const steamLine = (s: SteamInfo, now = Date.now()): {
  off: string | null; before: string | null; now: string | null; platforms: string
} => {
  const platforms = PLATFORMS.filter(([id]) => s.platforms?.includes(id)).map(([, name]) => name).join(', ')
  const only = (words: string | null) => ({ off: null, before: null, now: words, platforms })

  if (s.release?.soon) {
    // Steam writes dates as free text; one without a digit says nothing more.
    const date = s.release.date
    return only(date && /\d/.test(date) ? `Coming ${date}` : 'Coming soon')
  }
  if (s.free) return only('Free')
  // Written this way round so an unreadable time also hides the price.
  if (!s.price || !(now - Date.parse(s.price.at) <= PRICE_LASTS_MS)) return only(null)
  const off = s.price.discount > 0
  return {
    off: off ? `-${s.price.discount}%` : null,
    before: off ? s.price.before : null,
    now: s.price.now,
    platforms,
  }
}

const clock = (seconds: number): string => {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds / 60) % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(seconds % 60)}` : `${m}:${two(seconds % 60)}`
}

const startOf = (y: YouTubeInfo): number => Number.isInteger(y.start) && y.start > 0 ? y.start : 0

export const videoChip = (y: YouTubeInfo): string | null => {
  if (y.type === 'playlist') return 'Playlist'
  if (!y.playable) return 'Plays on YouTube'
  if (startOf(y)) return `Starts at ${clock(startOf(y))}`
  return y.type === 'short' ? 'Short' : null
}

/** An id goes into the frame's address, so only an id's own letters may. */
const YOUTUBE_ID = /^[\w-]+$/

export const playerUrl = (y: YouTubeInfo): string | null => {
  const { videoId, listId } = y
  if (!y.playable || (!videoId && !listId)) return null
  if ((videoId && !YOUTUBE_ID.test(videoId)) || (listId && !YOUTUBE_ID.test(listId))) return null
  const base = 'https://www.youtube-nocookie.com/embed/'
  if (!videoId) return `${base}videoseries?list=${listId}&autoplay=1&rel=0`
  const list = listId ? `&list=${listId}` : ''
  const start = startOf(y) ? `&start=${startOf(y)}` : ''
  return `${base}${videoId}?autoplay=1&rel=0${list}${start}`
}

/** The one name of a card's link, for a screen reader. */
export const cardName = (p: LinkPreview): string => {
  const host = parsed(p.url)?.hostname || p.url
  return p.title ? `${p.title}, on ${p.site || host}` : host
}

/**
 * The box a picture will take, reserved before it loads. A width and a shape
 * rather than two sizes, so a narrower column shrinks it evenly.
 */
export const fitBox = (w: number, h: number, maxW: number, maxH: number): { width: string; aspectRatio: string } => {
  if (!(w > 0 && h > 0)) return { width: `${maxW}px`, aspectRatio: `${maxW} / ${maxH}` }
  const scale = Math.min(1, maxW / w, maxH / h)
  return { width: `${Math.round(w * scale)}px`, aspectRatio: `${w} / ${h}` }
}
