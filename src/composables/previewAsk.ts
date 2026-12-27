/**
 * Answers `message:previews:ask`: a server that cannot connect to YouTube asks
 * the app of whoever posted a link what YouTube says about it. Only the device
 * the message was sent or edited on answers, and only with link previews on,
 * so a phone in a pocket contacts nobody. The reply is given exactly once, so
 * the server never waits for nothing.
 */
import { lookUpYouTube } from '../utils/youtubeLookup'
import { wasSentHere } from './sentHere'
import { appearance } from './useAppearance'

const MAX_LINKS = 4
/** All pictures of one answer together: the connection drops anything over 1 MB. */
const PICTURES_BYTES = 600 * 1024

const answerFor = async (ask: unknown) => {
  const { messageId, links } = (ask ?? {}) as { messageId?: unknown; links?: unknown }
  if (typeof messageId !== 'string' || !Array.isArray(links) || !links.length) return null
  // Checked again after the wait: it may have been switched off meanwhile.
  if (!appearance.linkPreviews || !await wasSentHere(messageId) || !appearance.linkPreviews) return null
  const share = Math.floor(PICTURES_BYTES / Math.min(links.length, MAX_LINKS))
  const found = await Promise.all(links.map((link, i) => (i < MAX_LINKS && link ? lookUpYouTube(link, share) : null)))
  return found.some(Boolean) ? { links: found } : null
}

export const answerPreviewAsk = async ({ ask, reply }: { ask: unknown; reply: unknown }): Promise<void> => {
  if (typeof reply !== 'function') return
  let answer = null
  try {
    answer = await answerFor(ask)
  } catch { /* no card is the worst that happens */ }
  try {
    reply(answer)
  } catch { /* the connection went away */ }
}
