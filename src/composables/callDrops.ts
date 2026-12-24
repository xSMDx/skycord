/**
 * Whether the call keeps dropping, and what to say when it does.
 *
 * The app rejoins a dropped call by itself, so a network that lets a call start
 * and then cuts it looks like a call that leaves and comes back for no reason.
 * Rejoining stays as it is; this only counts, so the person can be told.
 */

/** This many drops inside the window is a call that keeps dropping. */
const DROPS_TO_WARN = 3
/** The window, and how long a call must hold before the warning goes. */
export const DROP_WINDOW_MS = 3 * 60_000

/** No cause is claimed: nothing here knows it. Another network is only something to try. */
export const DROP_NOTICE = 'This call keeps dropping. Try another network.'

export const createDropWatch = (tell: (unstable: boolean) => void) => {
  let times: number[] = []
  let calm: ReturnType<typeof setTimeout> | null = null

  /** A new call, or a new media server: nothing before it counts. */
  const reset = () => {
    if (calm) clearTimeout(calm)
    calm = null
    times = []
    tell(false)
  }

  const dropped = () => {
    const now = Date.now()
    times = [...times.filter(t => now - t < DROP_WINDOW_MS), now]
    if (calm) clearTimeout(calm)
    calm = setTimeout(reset, DROP_WINDOW_MS)
    if (times.length >= DROPS_TO_WARN) tell(true)
  }

  return { dropped, reset }
}
