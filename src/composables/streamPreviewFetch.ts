/**
 * The LIVE card's picture: a sharer's latest preview, fetched while the card
 * is open.
 *
 * One request when the card opens, another every twenty seconds while it stays
 * open (the sharer's app sends a new one at that pace), none for a card that
 * never opened and none after it closes. A request still in flight is aborted
 * when the card closes or moves to another person, so a fast sweep down a list
 * of sharers leaves nothing behind.
 *
 * An <img> cannot send the person's token, so the picture is fetched with it
 * and shown from a blob URL (as attachments are); every URL made here is
 * revoked, when the next picture replaces it or the card is done with it.
 *
 * Everything outside the logic is injected, so it runs under test without a
 * network, a clock or a DOM.
 */
export interface PreviewFetchDeps {
  fetch: typeof fetch
  token: () => string | null
  /** The route for one person's picture in one channel. */
  url: (channelId: string, userId: string) => string
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
  toUrl: (blob: Blob) => string
  revoke: (url: string) => void
}

export const PREVIEW_REFRESH_MS = 20_000

/**
 * Whether this sharer has turned "Let others see a preview of my screen" off.
 * They say so with their voice state (`preview: false`); anything else, an
 * older client or server that sends no flag, or nobody we know of, is "on".
 */
export const isPreviewOff = (
  states: Record<string, Record<string, { sharing?: boolean; preview?: boolean }>>,
  channelId: string, userId: string,
): boolean => states[`voice:${channelId}`]?.[userId]?.preview === false

export const createPreviewFetcher = (deps: PreviewFetchDeps, everyMs = PREVIEW_REFRESH_MS) => {
  /** Which open this is: an answer from an earlier one is dropped. */
  let gen = 0
  let ctrl: AbortController | null = null
  let timer: unknown = null
  /** The blob URL being shown, which the next picture or a close revokes. */
  let shown: string | null = null

  const stop = () => {
    gen += 1
    ctrl?.abort()
    ctrl = null
    if (timer !== null) { deps.clearTimer(timer); timer = null }
    if (shown) { deps.revoke(shown); shown = null }
  }

  const load = async (mine: number, channelId: string, userId: string, onImage: (url: string | null) => void): Promise<void> => {
    const c = new AbortController()
    ctrl = c
    try {
      const token = deps.token()
      const res = await deps.fetch(deps.url(channelId, userId), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
        signal: c.signal,
      })
      if (mine !== gen) return
      if (!res.ok) {
        // No picture (yet, or any more): say so, and let go of the old one.
        const old = shown
        shown = null
        onImage(null)
        if (old) deps.revoke(old)
      } else {
        const blob = await res.blob()
        if (mine !== gen) return
        const old = shown
        shown = deps.toUrl(blob)
        onImage(shown)
        if (old) deps.revoke(old)
      }
    } catch {
      // Offline, or aborted: keep what is showing and try again at the next beat.
    }
    if (mine === gen) timer = deps.setTimer(() => { timer = null; void load(mine, channelId, userId, onImage) }, everyMs)
  }

  return {
    /** Start fetching this person's picture; whatever was being fetched is let go. */
    open(channelId: string, userId: string, onImage: (url: string | null) => void): void {
      stop()
      void load(gen, channelId, userId, onImage)
    },
    /** Abort, stop asking, and revoke what was made. */
    close(): void {
      stop()
    },
  }
}
