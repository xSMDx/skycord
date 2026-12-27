/**
 * YouTube: which links are its videos and playlists, where to ask about them
 * (the public oEmbed address, no key) and what to make of the answer. No
 * network here. Requests are built from checked ids only, never from the link.
 */

import { cleanText } from './text'
import type { Draft } from './types'

export interface YouTubeLink {
  type: 'video' | 'short' | 'playlist'
  videoId: string | null
  listId: string | null
  /** Seconds. */
  start: number
}

export const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com',
])

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const LIST_ID = /^[A-Za-z0-9_-]{2,64}$/
/** `72`, `72s`, `1m12s`, `1h2m3s`. */
const TIME = /^(?:(\d{1,6})h)?(?:(\d{1,6})m)?(?:(\d{1,7})s?)?$/

const startOf = (url: URL): number => {
  const m = TIME.exec(url.searchParams.get('t') ?? url.searchParams.get('start') ?? '')
  if (!m) return 0
  const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  return seconds <= 360_000 ? seconds : 0
}

export const parseYouTube = (url: URL): YouTubeLink | null => {
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1)
  const list = url.searchParams.get('list') ?? ''
  const playlist: YouTubeLink | null = LIST_ID.test(list)
    ? { type: 'playlist', videoId: null, listId: list, start: 0 }
    : null

  let id: string | null = null
  let type: 'video' | 'short' = 'video'
  if (url.hostname === 'youtu.be') {
    if (parts.length === 1) id = parts[0]
  } else if (parts.length === 1) {
    if (parts[0] === 'watch') id = url.searchParams.get('v')
    else if (parts[0] === 'playlist') return playlist
  } else if (parts.length === 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0])) {
    // The embed address of a whole list; its 11 letters would pass as a video id.
    if (parts[1] === 'videoseries') return playlist
    id = parts[1]
    if (parts[0] === 'shorts') type = 'short'
  }
  if (!id || !VIDEO_ID.test(id)) return null
  return { type, videoId: id, listId: null, start: startOf(url) }
}

export const youtubeAnswerUrl = (link: YouTubeLink): string => {
  const page = link.videoId
    ? `https://www.youtube.com/watch?v=${link.videoId}`
    : `https://www.youtube.com/playlist?list=${link.listId}`
  return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`
}

/** A list has no picture address of its own, so the answer's is taken, from YouTube's picture host only. */
const listPicture = (raw: unknown): string[] => {
  if (typeof raw !== 'string') return []
  try {
    const url = new URL(raw)
    const ours = url.hostname === 'ytimg.com' || url.hostname.endsWith('.ytimg.com')
    return ours && (url.protocol === 'https:' || url.protocol === 'http:') ? [url.href] : []
  } catch {
    return []
  }
}

export const youtubeDraft = (link: YouTubeLink, answer: unknown): Draft | null => {
  if (!answer || typeof answer !== 'object') return null
  const { title, author_name, thumbnail_url } = answer as Record<string, unknown>
  const name = typeof title === 'string' ? cleanText(title, 200) : null
  if (!name) return null
  return {
    kind: 'youtube',
    site: 'YouTube',
    title: name,
    description: null,
    author: typeof author_name === 'string' ? cleanText(author_name, 100) : null,
    adult: false,
    youtube: { ...link, playable: true },
    pictures: link.videoId
      ? ['hq720', 'maxresdefault', 'mqdefault', 'hqdefault'].map(n => `https://i.ytimg.com/vi/${link.videoId}/${n}.jpg`)
      : listPicture(thumbnail_url),
  }
}
