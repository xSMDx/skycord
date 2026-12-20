/**
 * "Watch stream" on someone in a call you are not in.
 *
 * You join the voice channel; their stream can only be joined once their share
 * is in the room you have just entered, which takes a moment. This holds the
 * wish until then: `want` it, then `check` whenever the shares that are there
 * change. It names the person once, when their share appears, and gives up
 * quietly after `limitMs` (spec: 15 seconds) rather than joining a stream
 * minutes later that nobody asked for.
 *
 * Pure: the clock is passed in.
 */
export const createPendingWatch = (now: () => number, limitMs = 15_000) => {
  let who: string | null = null
  let since = 0

  return {
    /** Wait for this person's share. Replaces anyone waited on before, and restarts the wait. */
    want(userId: string): void {
      who = userId
      since = now()
    },
    /**
     * The person to join now, once; otherwise null. `available` is who is
     * sharing in the room. Past the limit the wish is forgotten.
     */
    check(available: ReadonlySet<string>): string | null {
      if (who === null) return null
      if (now() - since >= limitMs) { who = null; return null }
      if (!available.has(who)) return null
      const id = who
      who = null
      return id
    },
    clear(): void {
      who = null
    },
  }
}
