/**
 * Steam store games: which links they are, where to ask (the public store
 * address, no key) and what to make of the answer. No network here. Nothing
 * documents that answer, so every field is checked for its type and a wrong
 * one becomes empty.
 */

import { cleanText, decodeEntities } from './text'
import type { Draft, SteamInfo, SteamPrice } from './types'

export const parseSteam = (url: URL): number | null => {
  const path = url.hostname === 'store.steampowered.com' ? /^\/(?:agecheck\/)?app\/(\d{1,10})(?:\/|$)/
    : url.hostname === 's.team' ? /^\/a\/(\d{1,10})(?:\/|$)/
      : null
  const id = Number(path?.exec(url.pathname)?.[1] ?? 0)
  return id >= 1 && id <= 4_294_967_295 ? id : null
}

export const steamAnswerUrl = (appId: number, country: string): string =>
  `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${encodeURIComponent(country)}&l=english`

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? cleanText(v, max) : null)

const webAddress = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try {
    const url = new URL(v)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** Steam sends it as a number or as text. */
const age = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

const priceOf = (v: unknown, at: Date): SteamPrice | null => {
  const p = obj(v)
  const now = text(p.final_formatted, 40)
  if (!now) return null
  const d = p.discount_percent
  const discount = typeof d === 'number' && Number.isInteger(d) && d > 0 && d <= 100 ? d : 0
  return { now, before: discount ? text(p.initial_formatted, 40) : null, discount, at }
}

export const steamDraft = (appId: number, answer: unknown, now: Date): Draft | null => {
  const entry = obj(obj(answer)[String(appId)])
  if (entry.success !== true) return null
  const data = obj(entry.data)
  const title = text(data.name, 200)
  if (!title) return null

  const free = data.is_free === true
  const platforms = obj(data.platforms)
  const release = obj(data.release_date)
  const ids = obj(data.content_descriptors).ids
  const header = webAddress(data.header_image)
  const steam: SteamInfo = {
    appId,
    type: text(data.type, 40) ?? '',
    free,
    ageLimit: age(data.required_age),
    price: free ? null : priceOf(data.price_overview, now),
    platforms: (['windows', 'mac', 'linux'] as const).filter(p => platforms[p] === true),
    release: { soon: release.coming_soon === true, date: text(release.date, 60) },
  }
  return {
    kind: 'steam',
    site: 'Steam',
    title,
    description: typeof data.short_description === 'string'
      ? cleanText(decodeEntities(data.short_description), 350)
      : null,
    author: Array.isArray(data.developers) ? text(data.developers[0], 100) : null,
    // 3 and 4 are Steam's marks for adult content.
    adult: Array.isArray(ids) && (ids.includes(3) || ids.includes(4)),
    steam,
    pictures: header ? [header] : [],
  }
}
