/**
 * What Autoplay plays next: rules, and no network of its own.
 *
 * It starts from the songs people added, asks who goes with their singers, and
 * looks for one of those in the source: the very song suggested if it is there,
 * otherwise one of that singer's popular ones. With nobody to suggest it plays
 * more by the singer it started from.
 *
 * A search always finds something, so a result is only ever used when its
 * singer agrees with the one looked for. And a search is one of a small number
 * of questions the whole instance shares, so a pick makes at most four.
 */
import type { Seed } from '../sockets/musicRules'
import type { ProviderTrack } from './musicService'
import type { SimilarSinger } from './similarMusic'
import { cleanTitle, foldName, isVersion, sameName, singersIn, songKey } from './songNames'

export interface PickContext {
  /** Songs people added, newest first, at most five. */
  seeds: Seed[]
  /** Who sang the last two songs, in every spelling known. */
  recentArtists: string[]
  skippedArtists: string[]
  /** Songs played lately. */
  playedIds: ReadonlySet<string>
  /** The same songs by songKey, for another copy of one. */
  playedSongs: ReadonlySet<string>
  maxDurationSec: number
}

export interface PickDeps {
  /** Null: not known yet. An empty list: nobody. */
  similar(seed: Seed): Promise<SimilarSinger[] | null>
  /** Null when the source cannot be asked. */
  search(q: string): Promise<ProviderTrack[] | null>
  /** Null when it did not say, an empty list when it has none to give. */
  top(artistId: string): Promise<ProviderTrack[] | null>
  /** Which singer a name turned out to be, null for one the source does not have. */
  memory: { get(name: string): string | null | undefined; set(name: string, artistId: string | null): void }
  random(): number
}

export const MAX_SEARCHES = 4
/** Popular songs chosen among: past these a singer's list is mostly things nobody asked for. */
const POPULAR = 20

/** The source could not be asked: the pick is over, and says nothing about what there is to play. */
export class NoAnswer extends Error {}

const anyOf = (names: string[], lines: string[]): boolean =>
  lines.some(line => singersIn(line).some(who => names.some(n => sameName(n, who))))

const linesOf = (t: ProviderTrack): string[] => [t.artist, t.latinArtist ?? ''].filter(Boolean)

/**
 * The results that are by this singer. Only the whole line or the first name in
 * it counts: a guest's song is somebody else's. When some match exactly the
 * near misses are left out, or "Lemmon" would do for "Lennon".
 */
const by = (names: string[], found: ProviderTrack[]): ProviderTrack[] => {
  const leads = (t: ProviderTrack) => linesOf(t).flatMap(line => singersIn(line).slice(0, 2))
  const theirs = found.filter(t => leads(t).some(who => names.some(n => sameName(n, who))))
  const exact = theirs.filter(t => leads(t).some(who => names.some(n => foldName(n) === foldName(who))))
  return exact.length ? exact : theirs
}

const version = (t: ProviderTrack): boolean => isVersion(t.title) || isVersion(t.latinTitle ?? '')
const titled = (t: ProviderTrack, title: string): boolean =>
  [t.title, t.latinTitle ?? ''].some(own => sameName(cleanTitle(own), title))

const oneOf = <T>(items: T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))]

const shuffled = <T>(items: T[], random: () => number): T[] => {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** The starting songs in the order to try them: the newest most likely first, by 5, 4, 3, 2, 1. */
const inTurn = (seeds: Seed[], random: () => number): Seed[] => {
  const left = seeds.slice(0, 5).map((seed, i) => ({ seed, weight: 5 - i }))
  const out: Seed[] = []
  while (left.length) {
    let roll = random() * left.reduce((sum, s) => sum + s.weight, 0)
    const at = left.findIndex(s => (roll -= s.weight) < 0)
    out.push(left.splice(at < 0 ? left.length - 1 : at, 1)[0].seed)
  }
  return out
}

/** A song to go on with, or null when there is none. Throws NoAnswer when the source could not be asked. */
export const pickNext = async (ctx: PickContext, d: PickDeps): Promise<ProviderTrack | null> => {
  if (!ctx.seeds.length) return null
  const seeds = inTurn(ctx.seeds, d.random)
  /** The starting songs whose singer may still be played, for when nothing else is found. */
  const own = seeds.filter(s => !anyOf([s.artist, s.latinArtist ?? ''], ctx.skippedArtists))

  let searches = 0
  const search = async (q: string): Promise<ProviderTrack[]> => {
    searches++
    const found = await d.search(q)
    if (!found) throw new NoAnswer()
    return found
  }

  const mayPlay = (avoid: string[]) => (t: ProviderTrack): boolean =>
    !ctx.playedIds.has(t.id)
    && ![songKey(t.title, t.artist), songKey(t.latinTitle ?? '', t.latinArtist || t.artist)].some(k => ctx.playedSongs.has(k))
    && !(t.durationSec !== null && t.durationSec > ctx.maxDurationSec)
    && !linesOf(t).some(line => anyOf(singersIn(line), avoid))

  /** A singer's popular songs. None is no reason to stop: a source may not have such lists, and a search finds their songs too. */
  const popular = async (id: string | null): Promise<ProviderTrack[]> => (id && await d.top(id)) || []

  /** One of these songs, all by one singer: this title if it is there, otherwise one of the first. */
  const oneOfTheirs = (all: ProviderTrack[], title: string, avoid: string[]): ProviderTrack | null => {
    const songs = all.filter(mayPlay(avoid))
    const plain = songs.filter(t => !version(t))
    const wanted = title ? plain.find(t => titled(t, title)) : undefined
    if (wanted) return wanted
    const from = (plain.length ? plain : songs).slice(0, POPULAR)
    return from.length ? oneOf(from, d.random) : null
  }

  /** A song by somebody who goes with one of the starting songs. */
  const beside = async (): Promise<ProviderTrack | null> => {
    let near: SimilarSinger[] = []
    for (const s of seeds) {
      near = (await d.similar(s)) ?? []
      if (near.length) break
    }
    const avoid = [...ctx.recentArtists, ...ctx.skippedArtists]
    const pairs = shuffled(
      near.filter(s => !anyOf(s.names, avoid)).flatMap(s => (s.titles.length ? s.titles : ['']).map(t => ({ singer: s, title: cleanTitle(t) }))),
      d.random,
    )
    // The last search is kept back when the singer people chose would need it.
    const home = own[0]
    let kept: boolean | null = null
    const mayStillSearch = async (): Promise<boolean> => {
      if (searches < MAX_SEARCHES - 1) return true
      if (searches >= MAX_SEARCHES) return false
      kept ??= !!home && !(await popular(home.artistId)).length
      return !kept
    }

    const tried = new Set<string>()
    for (const { singer, title } of pairs) {
      if (tried.has(singer.name)) continue
      tried.add(singer.name)
      // Not here by any of the names known now. With more names known it is
      // another question: the source may write them the new way.
      const names = singer.names.join(' ')
      if (d.memory.get(names) === null) continue
      const known = d.memory.get(singer.name) ?? null
      const hits = await popular(known)
      if (hits.length) {
        const song = oneOfTheirs(hits, title, avoid)
        if (song) return song
        continue
      }
      let here = known !== null
      let asked = true
      for (const q of new Set([`${singer.name} ${title}`.trim(), singer.name])) {
        // Out of searches: whoever is left may still be known already.
        if (!(await mayStillSearch())) { asked = false; break }
        const theirs = by(singer.names, await search(q))
        if (!theirs.length) continue
        here = true
        const id = theirs.find(t => t.artistId)?.artistId ?? null
        if (id) d.memory.set(singer.name, id)
        const exact = title ? theirs.find(t => titled(t, title) && !version(t) && mayPlay(avoid)(t)) : undefined
        if (exact) return exact
        const more = id === known ? [] : await popular(id)
        const song = oneOfTheirs(more.length ? more : theirs, title, avoid)
        if (song) return song
        if (more.length) break
      }
      if (asked && !here) d.memory.set(names, null)
    }
    return null
  }

  /** More by a singer people chose themselves, even one just heard. */
  const more = async (): Promise<ProviderTrack | null> => {
    for (const s of own) {
      const name = s.latinArtist || s.artist
      const names = [s.artist, s.latinArtist ?? ''].filter(Boolean)
      let song = oneOfTheirs(await popular(s.artistId), '', ctx.skippedArtists)
      if (!song && searches < MAX_SEARCHES && foldName(name)) {
        const theirs = by(names, await search(name))
        const id = theirs.find(t => t.artistId)?.artistId ?? null
        const hits = id === s.artistId ? [] : await popular(id)
        song = oneOfTheirs(hits.length ? hits : theirs, '', ctx.skippedArtists)
      }
      if (song) return song
    }
    return null
  }

  return (await beside()) ?? (await more())
}
