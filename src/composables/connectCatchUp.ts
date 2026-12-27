/**
 * What to ask the server for when the socket connects. Nothing replays what a
 * connection missed, so the counts are asked for on every one, the first too:
 * what arrives between an earlier answer and the connect is counted nowhere.
 *
 * Pure of Vue and of Socket.IO, so the timing is tested without either.
 */

/** A server restart drops everybody at once: they come back asking over this long. */
export const RECONNECT_SPREAD_MS = 3000

export interface ConnectCatchUp {
  /** Call on every connect. */
  connected(): void
  /** The page's own rest is over: somebody is looking, so the next connect does not wait. */
  woke(): void
  /** True the first time on this connection that this channel is asked about. */
  firstAskAbout(channelId: string): boolean
  /** Drop a pending wait (the page is going away). */
  stop(): void
}

export const createConnectCatchUp = (opts: {
  /** `first` is the first connect, which the loads at sign-in already cover in part. */
  catchUp: (first: boolean) => void
  random?: () => number
}): ConnectCatchUp => {
  const random = opts.random ?? Math.random
  const askedAbout = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let first = true
  let atOnce = true

  const stop = () => { if (timer !== null) { clearTimeout(timer); timer = null } }

  return {
    connected() {
      askedAbout.clear()
      const wasFirst = first
      const wait = atOnce ? 0 : random() * RECONNECT_SPREAD_MS
      first = atOnce = false
      stop()
      if (!wait) opts.catchUp(wasFirst)
      else timer = setTimeout(() => { timer = null; opts.catchUp(wasFirst) }, wait)
    },
    woke: () => { atOnce = true },
    firstAskAbout(channelId) {
      if (askedAbout.has(channelId)) return false
      askedAbout.add(channelId)
      return true
    },
    stop,
  }
}
