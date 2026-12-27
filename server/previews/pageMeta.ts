/**
 * What a page says about itself. The page is hostile input read inside the main
 * server process, so this is a small scanner that only moves forward: each
 * search starts where the last one ended, and a missing end (of a comment, a
 * script, a quote, a tag) ends the walk instead of being searched for again.
 * No pattern runs over the page itself.
 */

import { TextDecoder } from 'util'
import { cleanText, decodeEntities } from './text'

export interface PageMeta {
  title: string | null
  description: string | null
  site: string | null
  image: string | null
  adult: boolean
  /** The page describes itself; a bare <title> is not enough for a card. */
  declared: boolean
}

/** Longest attribute value or title kept. */
const MAX_VALUE = 4096
const ATTRS = new Set(['property', 'name', 'content', 'charset', 'http-equiv'])
/** Elements whose inside is text, not tags. */
const RAW = new Set(['script', 'style', 'noscript', 'title'])

interface Value { text: string; cut: boolean }
interface Visitor {
  meta: (attrs: Map<string, Value>) => void
  title: (text: string) => void
}

const isSpace = (c: string): boolean => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f'
const isLetter = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')

/** Where `</name` begins, or -1. */
const closingTag = (html: string, name: string, from: number): number => {
  for (let i = html.indexOf('</', from); i >= 0; i = html.indexOf('</', i + 2)) {
    const after = i + 2 + name.length
    if (html.slice(i + 2, after).toLowerCase() !== name) continue
    const c = html[after]
    if (c === undefined || c === '>' || c === '/' || isSpace(c)) return i
  }
  return -1
}

const walk = (html: string, visit: Visitor): void => {
  const n = html.length
  let pos = 0
  while ((pos = html.indexOf('<', pos)) >= 0) {
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4)
      if (end < 0) return
      pos = end + 3
      continue
    }
    // Only the head is wanted; what follows may be anyone's words.
    if (html.slice(pos, pos + 6).toLowerCase() === '</head') return
    const first = html[pos + 1] ?? ''
    if (first === '!' || first === '?' || first === '/') {
      const end = html.indexOf('>', pos + 2)
      if (end < 0) return
      pos = end + 1
      continue
    }
    if (!isLetter(first)) { pos++; continue }

    let i = pos + 1
    while (i < n && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>') i++
    const tag = i - pos - 1 <= 8 ? html.slice(pos + 1, i).toLowerCase() : ''
    if (tag === 'body') return
    const attrs = new Map<string, Value>()

    for (;;) {
      while (i < n && (isSpace(html[i]) || html[i] === '/')) i++
      if (i >= n) return
      if (html[i] === '>') break
      const nameStart = i
      i++ // at least one character, even a stray `=`
      while (i < n && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') i++
      const nameEnd = i
      while (i < n && isSpace(html[i])) i++
      let from = i
      let to = i
      if (html[i] === '=') {
        i++
        while (i < n && isSpace(html[i])) i++
        const quote = html[i]
        if (quote === '"' || quote === "'") {
          from = i + 1
          to = html.indexOf(quote, from)
          if (to < 0) return
          i = to + 1
        } else {
          from = i
          while (i < n && !isSpace(html[i]) && html[i] !== '>') i++
          if (i >= n) return
          to = i
        }
      }
      if (tag !== 'meta' || nameEnd - nameStart > 16) continue
      const name = html.slice(nameStart, nameEnd).toLowerCase()
      if (!ATTRS.has(name) || attrs.has(name)) continue
      attrs.set(name, { text: html.slice(from, Math.min(to, from + MAX_VALUE)), cut: to - from > MAX_VALUE })
    }

    pos = i + 1
    if (tag === 'meta') visit.meta(attrs)
    else if (RAW.has(tag)) {
      const end = closingTag(html, tag, pos)
      if (end < 0) return
      if (tag === 'title') visit.title(html.slice(pos, Math.min(end, pos + MAX_VALUE)))
      pos = end
    }
  }
}

// ── Reading ─────────────────────────────────────────────────────────────────

const TITLE_KEYS = ['og:title', 'twitter:title', '<title>']
const DESCRIPTION_KEYS = ['og:description', 'twitter:description', 'description']
const SITE_KEYS = ['og:site_name', 'application-name']
const IMAGE_KEYS = ['og:image:secure_url', 'og:image:url', 'og:image', 'twitter:image', 'twitter:image:src']

const MAX_OF = new Map<string, number>([
  ...TITLE_KEYS.map(k => [k, 200] as [string, number]),
  ...DESCRIPTION_KEYS.map(k => [k, 350] as [string, number]),
  ...SITE_KEYS.map(k => [k, 60] as [string, number]),
])

const STILL_ESCAPED = /&(?:#\d{1,10}|#[xX][0-9a-fA-F]{1,8}|[a-zA-Z]{2,8});/

/** Some sites escape their text twice, so a second pass runs when one is left. */
const pageText = (raw: string, max: number): string | null => {
  const once = decodeEntities(raw)
  return cleanText(STILL_ESCAPED.test(once) ? decodeEntities(once) : once, max)
}

const webAddress = (raw: string, base: string): string | null => {
  const value = decodeEntities(raw).trim()
  if (!value) return null
  try {
    const url = new URL(value, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

const isAdult = (rating: string): boolean => {
  const r = rating.trim().toLowerCase()
  return r === 'adult' || r === 'mature' || r === 'restricted' || r.includes('rta-5042-1996-1400-1577-rta')
}

export const readMeta = (html: string, baseUrl: string): PageMeta => {
  // The first usable value of each key.
  const found = new Map<string, string>()
  let adult = false

  const take = (key: string, value: Value): void => {
    if (found.has(key)) return
    const max = MAX_OF.get(key)
    if (max !== undefined) {
      const text = pageText(value.text, max)
      if (text) found.set(key, text)
    } else if (IMAGE_KEYS.includes(key) && !value.cut) {
      // A cut address would point somewhere else.
      const url = webAddress(value.text, baseUrl)
      if (url) found.set(key, url)
    }
  }

  walk(html, {
    title: text => take('<title>', { text, cut: false }),
    meta: attrs => {
      const content = attrs.get('content')
      if (!content) return
      for (const attr of ['property', 'name']) {
        const key = attrs.get(attr)?.text.toLowerCase()
        if (!key) continue
        if (key === 'rating') adult = adult || isAdult(content.text)
        else if (key !== '<title>') take(key, content)
      }
    },
  })

  const first = (keys: string[]): string | null => {
    for (const k of keys) {
      const v = found.get(k)
      if (v) return v
    }
    return null
  }
  const description = first(DESCRIPTION_KEYS)
  const image = first(IMAGE_KEYS)
  return {
    title: first(TITLE_KEYS),
    description,
    site: first(SITE_KEYS),
    image,
    adult,
    declared: found.has('og:title') || found.has('twitter:title') || !!description || !!image,
  }
}

// ── Characters ──────────────────────────────────────────────────────────────

/** Null for a name no decoder knows. */
const decodeAs = (label: string, bytes: Buffer): string | null => {
  try {
    return new TextDecoder(label.trim()).decode(bytes)
  } catch {
    return null
  }
}

/** The character set a page names in its first 1024 bytes. */
const namedInPage = (body: Buffer): string | null => {
  let label: string | null = null
  walk(body.toString('latin1', 0, 1024), {
    title: () => {},
    meta: attrs => {
      if (label) return
      const charset = attrs.get('charset')?.text
      if (charset) label = charset
      else if (attrs.get('http-equiv')?.text.toLowerCase() === 'content-type') {
        label = /charset\s*=\s*["']?([^\s"';]+)/i.exec(attrs.get('content')?.text ?? '')?.[1] ?? null
      }
    },
  })
  return label
}

export const decodeHtml = (body: Buffer, charset: string | null): string => {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return body.toString('utf8', 3)
  if (body[0] === 0xff && body[1] === 0xfe) return body.toString('utf16le', 2)
  if (body[0] === 0xfe && body[1] === 0xff) {
    const le = Buffer.from(body.subarray(2, 2 + ((body.length - 2) & ~1)))
    return le.swap16().toString('utf16le')
  }
  const fromAnswer = charset ? decodeAs(charset, body) : null
  if (fromAnswer !== null) return fromAnswer
  // A page read well enough to name UTF-16 in plain bytes is not UTF-16.
  const named = namedInPage(body)
  const fromPage = named && !/^\s*utf-?16/i.test(named) ? decodeAs(named, body) : null
  return fromPage ?? body.toString('utf8')
}
