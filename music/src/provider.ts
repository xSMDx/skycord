/**
 * The optional catalog provider seam.
 *
 * The service can play songs from a catalog it does not own, through a module
 * loaded at start when MUSIC_PROVIDER_MODULE names one. Nothing in this
 * repository is such a module: this file is only the shape a module must have
 * and the loader that checks it. Without a module the service runs exactly as
 * before and the catalog routes answer "unavailable".
 *
 * A module is code the operator chose to run, but it is also a stranger to this
 * file: it may throw, return junk, or put things in an error message that must
 * not travel (an address, a token). So the loader says THAT a module failed and
 * never why, and server.ts does the same for every call it makes into one.
 */
import type { Readable } from 'stream'
import { resolve } from 'path'
import { pathToFileURL } from 'url'

/** `unavailable` covers every way a provider cannot serve right now; the module keeps its own reasons. */
export type ProviderStatus = 'ready' | 'unavailable'

export interface ProviderTrack {
  id: string
  title: string
  artist: string
  artistId: string | null
  album: string | null
  durationSec: number | null
  hasCover: boolean
  /** Opaque, at most 2 KB, kept server-side only; handed back to openStream. */
  data: string | null
  /**
   * The same title and singer in Latin letters, when the source has them and
   * `title` and `artist` are in another script. Autoplay compares names from
   * outside with these; they are never shown. Leave them out when unknown.
   */
  latinTitle?: string | null
  latinArtist?: string | null
}

/**
 * What a module throws when its source says it was asked too often: any value
 * with this `code`. The caller then says "in a moment" rather than "down".
 */
export const BUSY = 'busy'
export const isBusy = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === BUSY

/** The most a module is believed about: past this it is not a limit worth keeping to. */
const MAX_QUESTIONS_PER_MINUTE = 10_000

/** How many questions a minute the module says its source takes, or null when it says nothing usable. */
export const questionsPerMinute = (p: MusicProvider | null): number | null => {
  const n: unknown = p?.questionsPerMinute
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_QUESTIONS_PER_MINUTE ? n : null
}

export interface MusicProvider {
  name: 'catalog'
  /**
   * How many searches and lookups a minute the source takes, for all of them
   * together. Leave it out when there is no such limit. The API spreads this
   * over everyone, so it should be the source's own number and not a safe half.
   */
  questionsPerMinute?: number
  status(): Promise<ProviderStatus>
  search(q: string, type: 'songs', limit: number): Promise<ProviderTrack[]>
  /** May return fewer than asked; an empty list when lookups are unsupported. */
  resolve(ids: string[]): Promise<ProviderTrack[]>
  /**
   * A singer's popular songs, most popular first; an empty list for a singer it
   * does not know. Optional: without it Autoplay chooses among search results.
   */
  topSongs?(artistId: string, limit: number): Promise<ProviderTrack[]>
  /** `hint` lets the provider find the song again by name if its stored data has gone stale. */
  openStream(id: string, data: string | null, hint: { title: string; artist: string }): Promise<{ body: Readable; type: string; length: number | null } | null>
  openCover(id: string): Promise<{ body: Readable; type: string } | null>
}

/** The module's default export. */
export type CreateProvider = (o: { dataDir: string; log: (m: string) => void }) => MusicProvider

const METHODS = ['status', 'search', 'resolve', 'openStream', 'openCover'] as const

const isProvider = (p: unknown): p is MusicProvider =>
  typeof p === 'object' && p !== null
  && (p as { name?: unknown }).name === 'catalog'
  && METHODS.every(m => typeof (p as Record<string, unknown>)[m] === 'function')

/**
 * A path on disk (absolute, or relative to where the service started) becomes
 * a file URL: a bare `H:\…` is not an import specifier, and a relative one
 * would otherwise be read against this file rather than the working directory.
 * Anything else — a package name, a file: URL — is imported as written.
 */
const specifier = (modulePath: string): string =>
  /^(\.{1,2}[\\/]|[\\/]|[a-zA-Z]:[\\/])/.test(modulePath) ? pathToFileURL(resolve(modulePath)).href : modulePath

/**
 * Load the provider module, or null.
 *
 * Null for no path, which is the ordinary case, and for any module that does
 * not load or does not return a provider. Never throws, and every line it logs
 * is fixed text: no path, no error message.
 */
export const loadProvider = async (
  modulePath: string | undefined,
  dataDir: string,
  log: (m: string) => void,
): Promise<MusicProvider | null> => {
  if (!modulePath) return null

  let mod: unknown
  try {
    mod = await import(/* @vite-ignore */ specifier(modulePath))
  } catch {
    log('catalog provider: the module could not be loaded')
    return null
  }

  // A module built as CommonJS arrives wrapped one level deeper.
  const exported = (mod as { default?: unknown } | null)?.default
  const create = typeof exported === 'function' ? exported : (exported as { default?: unknown } | null | undefined)?.default
  if (typeof create !== 'function') {
    log('catalog provider: the module has no default export that creates a provider')
    return null
  }

  let made: unknown
  try {
    made = await (create as CreateProvider)({ dataDir, log })
  } catch {
    log('catalog provider: the module failed to start')
    return null
  }
  if (!isProvider(made)) {
    log('catalog provider: the module did not return a provider')
    return null
  }
  return made
}
