/**
 * What counts as a moving picture, and the two GIF sites. A link to one of
 * their pages is wanted for the GIF alone, so the resolver treats it apart from
 * other pages. Only what the stored bytes say decides that something moves.
 */

import { sniff } from '../utils/attachmentSniff'

/** Every GIF, and a WebP whose extended header has the animation flag. */
export const isAnimated = (body: Buffer): boolean => {
  const { mime } = sniff(body)
  if (mime === 'image/gif') return true
  return mime === 'image/webp' && body.length > 20
    && body.toString('latin1', 12, 16) === 'VP8X' && (body[20] & 0x02) !== 0
}

const GIF_HOST = /(?:^|\.)(?:tenor|giphy)\.com$/
const GIF_PATH = /^\/(?:view|gifs|stickers|clips)\//

export const isGifPage = (url: URL): boolean => GIF_HOST.test(url.hostname) && GIF_PATH.test(url.pathname)

const ADDED = [' - Discover & Share GIFs', ' - Find & Share on GIPHY']

/** Without the line each site puts after every title. */
export const gifTitle = (title: string): string => ADDED.reduce((kept, added) => {
  const at = kept.indexOf(added)
  return at < 0 ? kept : kept.slice(0, at)
}, title)
