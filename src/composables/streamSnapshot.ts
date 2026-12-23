/**
 * The sharer's preview picture, on a schedule.
 *
 * While you share your screen in a voice channel, your app sends the server a
 * small picture of it: one soon after the share starts, so a hover card has
 * something to show at once, then one every twenty seconds. The picture is
 * what the LIVE hover card and the server rail show; it never leaves memory on
 * the server (server/utils/streamPreviews.ts).
 *
 * Pure: the capture, the upload and the timers come in, so every rule is
 * tested without a screen, a network or a clock. What takes the picture is
 * captureFrame.ts; useVoice.ts starts and stops this with the share.
 */

export interface SnapshotDeps {
  /** One frame of the share as a JPEG, or null when there is none to take. */
  capture: () => Promise<Blob | null>
  /** Send it. May reject (refused, offline): the schedule carries on. */
  upload: (blob: Blob) => Promise<void>
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

export interface SnapshotBeats {
  /** From the start of the share to its first picture. */
  firstMs: number
  /** Between pictures after that. */
  everyMs: number
}

export const SNAPSHOT_BEATS: SnapshotBeats = { firstMs: 2000, everyMs: 20_000 }

/**
 * Whether pictures of the share are taken now: connected to a voice channel
 * (a DM or group call shows nobody outside it anything), sharing, and with
 * "Let others see a preview of my screen" on. The one place the switch gates
 * capture, so a change to any of the four starts or stops the scheduler.
 */
export const snapshotWanted = (s: {
  connected: boolean; kind: 'dm' | 'group' | 'channel' | null | undefined; sharing: boolean; previewOn: boolean
}): boolean => s.connected && s.kind === 'channel' && s.sharing && s.previewOn

export const createSnapshotScheduler = (deps: SnapshotDeps, opts: SnapshotBeats = SNAPSHOT_BEATS) => {
  let timer: unknown = null
  let on = false
  /**
   * Which start this is. A picture still being taken when the share stops (or
   * stops and starts again) belongs to the one that began it, and is dropped
   * rather than sent as the new share's.
   */
  let run = 0

  const arm = (ms: number, mine: number) => {
    timer = deps.setTimer(() => { timer = null; void beat(mine) }, ms)
  }

  const beat = async (mine: number) => {
    let blob: Blob | null = null
    try { blob = await deps.capture() } catch { blob = null }
    if (mine !== run || !on) return
    if (blob) { try { await deps.upload(blob) } catch { /* refused or offline: the next beat tries again */ } }
    if (mine !== run || !on) return
    arm(opts.everyMs, mine)
  }

  return {
    start(): void {
      if (on) return
      on = true
      run += 1
      arm(opts.firstMs, run)
    },
    stop(): void {
      on = false
      run += 1
      if (timer !== null) { deps.clearTimer(timer); timer = null }
    },
    running: (): boolean => on,
  }
}
