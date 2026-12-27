/**
 * Text that came from a site, made fit to store and show. A page chooses every
 * character of it, so controls and direction overrides (which can make a title
 * read as something else) are removed, and the length is cut here and not left
 * to the app. Joiners stay: Persian and many emoji are spelled with them.
 */

import { wellFormed } from '../utils/wellFormed'

/** Controls except tab and line breaks, direction overrides and isolates, the byte order mark. */
const UNWANTED = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** Null when nothing is left. `max` is in string length; a surrogate pair is never split. */
export const cleanText = (raw: string | null | undefined, max: number): string | null => {
  if (!raw) return null
  const text = wellFormed(raw).replace(UNWANTED, '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  if (text.length <= max) return text
  let end = max - 1
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end--
  return `${text.slice(0, end).trimEnd()}…`
}

const NAMED = new Map<string, string>([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\u00a0'],
  ['hellip', '…'], ['mdash', '—'], ['ndash', '–'], ['lsquo', '‘'], ['rsquo', '’'],
  ['ldquo', '“'], ['rdquo', '”'], ['copy', '©'], ['reg', '®'], ['trade', '™'], ['eacute', 'é'],
])

const fromNumber = (code: number): string =>
  code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code)

/** One pass, so `&amp;lt;` comes out as `&lt;`. Names not in the list stay as written. */
export const decodeEntities = (s: string): string =>
  s.replace(/&(?:#(\d{1,10})|#[xX]([0-9a-fA-F]{1,8})|([a-zA-Z]{2,8}));/g,
    (whole: string, dec?: string, hex?: string, name?: string) => {
      if (dec) return fromNumber(parseInt(dec, 10))
      if (hex) return fromNumber(parseInt(hex, 16))
      return NAMED.get(name as string) ?? whole
    })
