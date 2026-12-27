/**
 * Which links in a message get a preview. It follows what the app draws as a
 * link (src/utils/richText.ts), and leaves out what must not get a card: code,
 * `<…>`, our own addresses, the built-in GIF picker and the links that already
 * have cards of their own.
 */

import { CARD_LINK_RE } from '../utils/searchFields'

export const MAX_LINKS = 4

// The two code patterns are the app's own.
const FENCE = /```([\s\S]+?)```/g
const INLINE_CODE = /`([^`\n]+?)`/g
const ANGLED = /<https?:\/\/[^\s<>]*>/gi
// A markdown link, or a bare one. The label may not hold `[`, which keeps the
// search linear; the address may hold one level of brackets.
const LINK = /\[[^[\]\n]+\]\((https?:\/\/(?:[^\s()"'<>]|\([^\s()"'<>]*\))+)\)|(https?:\/\/[^\s<>"']+)/gi

/** Sentence punctuation, and a `)` that closes a bracket opened before the link. */
const trimBare = (link: string): string => {
  let open = 0
  let close = 0
  for (const c of link) {
    if (c === '(') open++
    else if (c === ')') close++
  }
  // Walked from the end by hand: an end-anchored pattern is quadratic on `)))…`.
  let end = link.length
  while (end > 0) {
    const c = link[end - 1]
    if (c === ')' && close > open) close--
    else if (!'.,!?:;'.includes(c)) break
    end--
  }
  return link.slice(0, end)
}

const bare = (host: string): string => host.toLowerCase().replace(/\.$/, '')

const wanted = (link: string, ownHosts: ReadonlySet<string>): boolean => {
  let url: URL
  try { url = new URL(link) } catch { return false }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  const host = bare(url.hostname)
  if (!host.includes('.') || ownHosts.has(host)) return false
  if (host === 'klipy.com' || host.endsWith('.klipy.com')) return false
  return !CARD_LINK_RE.test(link)
}

/** What makes two links the same page. */
export const cacheKey = (url: string): string => {
  const u = new URL(url)
  u.hash = ''
  return u.href
}

/** The links as written, in order, each page once. */
export const previewLinks = (content: string, opts: { ownHosts?: readonly string[] } = {}): string[] => {
  const ownHosts = new Set((opts.ownHosts ?? []).map(h => bare(h.replace(/:\d{1,5}$/, ''))))
  const text = content.replace(FENCE, ' ').replace(INLINE_CODE, ' ').replace(ANGLED, ' ')
  const found = new Map<string, string>()
  for (const m of text.matchAll(LINK)) {
    const link = m[1] ?? trimBare(m[2])
    if (!wanted(link, ownHosts)) continue
    const key = cacheKey(link)
    if (!found.has(key)) found.set(key, link)
    if (found.size === MAX_LINKS) break
  }
  return [...found.values()]
}
