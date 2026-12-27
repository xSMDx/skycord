/**
 * What the answer of a poster's app is worth, for a server that cannot reach
 * YouTube. The answer comes from a program the poster controls, so only a
 * title, a channel name and picture bytes are read from it, and they go through
 * the same cleaning and checks as what YouTube itself says. The video, the start
 * time and the player come from our own reading of the link. No socket here.
 */

import { CARD_PICTURE_BYTES, type SavePicture } from './resolve'
import { cleanText } from './text'
import type { ResolvedPreview } from './types'
import { youtubeDraft, type YouTubeLink } from './youtube'

export interface PosterAnswer { title: string; author: string | null; picture: Buffer | null }

/** Cut before any cleaning: the app chooses how long its strings are. */
const RAW = 2000

const one = (entry: unknown): PosterAnswer | null => {
  if (!entry || typeof entry !== 'object') return null
  const { title, author, picture } = entry as Record<string, unknown>
  if (typeof title !== 'string') return null
  const cut = title.slice(0, RAW)
  if (!cleanText(cut, 200)) return null
  return {
    title: cut,
    author: typeof author === 'string' ? author.slice(0, RAW) : null,
    picture: Buffer.isBuffer(picture) && picture.length > 0 && picture.length <= CARD_PICTURE_BYTES ? picture : null,
  }
}

/** Null when nothing in it is usable. Otherwise exactly `count` entries. */
export const readPosterAnswer = (raw: unknown, count: number): (PosterAnswer | null)[] | null => {
  const links = (raw as { links?: unknown } | null | undefined)?.links
  if (!Array.isArray(links) || links.length !== count) return null
  const read = links.map(one)
  return read.some(Boolean) ? read : null
}

export const posterPreview = async (
  link: YouTubeLink, answer: PosterAnswer, save: SavePicture,
): Promise<ResolvedPreview | null> => {
  const draft = youtubeDraft(link, { title: answer.title, author_name: answer.author })
  if (!draft) return null
  // The picture addresses are of no use: this server cannot reach them.
  const { pictures: _, ...card } = draft
  let picture = null
  try {
    if (answer.picture) picture = await save(answer.picture)
  } catch { /* a card never fails for its picture */ }
  return { ...card, picture }
}
