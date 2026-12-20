/**
 * When the share sounds play (spec, "Sounds"). Pure: the call wires them to
 * LiveKit and to the server's list of who is watching, and these decide.
 */
import { MUSIC_IDENTITY } from './musicIdentity'

/**
 * "Someone started sharing": a screen publication that appears while you are
 * in the call, by someone else.
 *
 * - Shares already running when you join or come back from a reconnect are
 *   not news: the room's screen shares then are the baseline, and stay quiet.
 * - Before the room has connected (`ready`), a publication is noted silently:
 *   it is part of what you arrive into.
 * - Each share plays once, however often LiveKit reports it.
 * - Never your own share, and never the music service.
 */
export const createShareStartCue = (play: () => void) => {
  const seen = new Set<string>()
  return {
    baseline(sids: Iterable<string>): void { for (const sid of sids) seen.add(sid) },
    published(sid: string, identity: string, opts: { selfId: string; ready: boolean }): void {
      if (seen.has(sid)) return
      seen.add(sid)
      if (!opts.ready || identity === opts.selfId || identity === MUSIC_IDENTITY) return
      play()
    },
    reset(): void { seen.clear() },
  }
}

/** How long someone who chimed stays quiet if they drop off and come back. */
export const WATCH_CHIME_GUARD_MS = 10_000

/**
 * "Someone is watching your stream", heard by the sharer.
 *
 * - Once per change, however many start watching together.
 * - Not again for someone who chimed in the last ten seconds: a flaky
 *   connection leaves and rejoins a stream, and should not chime each time.
 * - Not sharing clears it all, so the next share starts from nobody watching.
 */
export const createWatcherCue = (play: () => void, now: () => number) => {
  let current = new Set<string>()
  const lastChime = new Map<string, number>()
  return {
    next(watchers: string[], sharing: boolean): void {
      if (!sharing) { current = new Set(); lastChime.clear(); return }
      const t = now()
      const arrived = watchers.filter(id => !current.has(id))
      current = new Set(watchers)
      const news = arrived.filter(id => {
        const last = lastChime.get(id)
        return last === undefined || t - last >= WATCH_CHIME_GUARD_MS
      })
      if (!news.length) return
      for (const id of news) lastChime.set(id, t)
      play()
    },
    reset(): void { current = new Set(); lastChime.clear() },
  }
}
