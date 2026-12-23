/**
 * Where a playing song is, and whether it is held.
 *
 * Pause belongs to the publisher, but nothing in here needs LiveKit: what
 * goes out next is decided against a plain sink, so every rule below is
 * tested frame by frame (music/__tests__/playhead.test.ts) without a media
 * server. publisher.ts gives it the real AudioSource.
 *
 * ## What a pause is
 *
 * The track stays published and listeners stay subscribed; frames simply
 * stop being sent, so they hear silence. The decoder is left where it is —
 * not reading its output is what holds it, through ordinary backpressure —
 * and resume carries on from the very next frame. No seek, no refetch, no
 * gap.
 *
 * Two things make that harder than it sounds, and both are handled here.
 *
 * 1. The AudioSource buffers up to a second ahead of what is heard. A pause
 *    that left that second playing would be a pause that does not stop, and
 *    resuming after it would skip a second nobody heard. So a pause clears
 *    the source and takes back the frames that were queued but unheard, to
 *    be sent again first on resume.
 *
 * 2. The fetch under a held song stalls while it is held, and the far end
 *    gives up on it — after ten seconds for a pasted link's socket, five
 *    minutes for the API's own — sometimes only a moment after resume.
 *    Playing on from what was buffered would end the song early and skip
 *    it. So a source that closes before its end is played out to where it
 *    got, then fetched again and decoded from there (playThrough).
 *
 * ## A hold has an end
 *
 * Rooms live in the API's memory, not here. An API restarted during a pause
 * has forgotten the room: nobody can resume it or close it, and the held
 * decoder and its fetch would wait here forever. So a hold lasts at most
 * MAX_HOLD_MS. Past that the song is let go like a skip — stopped, reported
 * as replaced, so no end is sent and no queue moves. A resume after that
 * finds nothing held (the service answers 409), and the API starts the song
 * again from the point it froze at, the same path as a service restart.
 */
import type { Readable } from 'stream'
import { frames, type Decoder } from './decode.js'

/** One frame is 20 ms of audio; every position here is counted in frames. */
export const FRAME_MS = 20

/** Where frames go: the LiveKit AudioSource, or an array in a test. */
export interface Sink {
  capture(frame: Int16Array): Promise<void>
  /** Audio handed over but not yet heard, in milliseconds. */
  queuedMs(): number
  /** Throw away everything handed over and not yet heard. */
  clear(): void
}

/**
 * Recently sent frames kept for taking back. The AudioSource holds a second
 * (50 frames); the margin covers its estimate of that being a little high.
 */
const KEEP = 60

/**
 * How long a song is held before it is let go. Long enough that no real
 * pause notices — and one that does only hears the song restart from where
 * it froze — short enough that a forgotten room frees its decoder and fetch.
 */
export const MAX_HOLD_MS = 30 * 60 * 1000

export interface PlayheadOptions {
  /** Overrides MAX_HOLD_MS. */
  maxHoldMs?: number
  /** Told once a hold ran out and the song was let go. */
  onHoldExpired?: () => void
}

export class Playhead {
  /** Frames the listener has heard or will hear, net of any taken back. */
  private sent = 0
  private readonly recent: Int16Array[] = []
  /** Taken back at a pause, or not yet sent: these go out before anything new. */
  private readonly next: Int16Array[] = []
  /** Frames to drop from a fresh decode, to land exactly on the held point. */
  private discard = 0
  private gate: Promise<void> | null = null
  private open: () => void = () => {}
  private done = false
  /** Lets the song go when a hold outlasts its bound. Armed only while held. */
  private expiry: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly startMs: number,
    private readonly sink: Sink,
    private readonly opts: PlayheadOptions = {},
  ) {}

  get paused(): boolean { return this.gate !== null }
  /** Over: replaced, closed, or played to the end. Nothing left to pause. */
  get stopped(): boolean { return this.done }
  /** How far into the song the listener is, in milliseconds. */
  get positionMs(): number { return this.startMs + this.sent * FRAME_MS }

  /** Hold here. A second pause is the same pause. */
  pause(): void {
    if (this.gate || this.done) return
    const unheard = Math.min(this.recent.length, Math.round(this.sink.queuedMs() / FRAME_MS))
    this.sink.clear()
    const back = this.recent.splice(this.recent.length - unheard, unheard)
    this.next.unshift(...back)
    this.sent -= back.length
    this.gate = new Promise(r => { this.open = r })
    // Unref'd: a held song is no reason for the process to stay up.
    this.expiry = setTimeout(() => {
      this.expiry = null
      if (this.done) return
      this.stop()
      this.opts.onHoldExpired?.()
    }, this.opts.maxHoldMs ?? MAX_HOLD_MS)
    this.expiry.unref?.()
  }

  /** Carry on. Resuming a song that is playing does nothing. */
  resume(): void {
    if (this.expiry) { clearTimeout(this.expiry); this.expiry = null }
    if (!this.gate) return
    this.gate = null
    this.open()
  }

  /** The song is over (replaced or closed). Lets a held feed go. */
  stop(): void {
    this.done = true
    this.resume()
  }

  /** Wait out a pause; at once when playing. */
  async held(): Promise<void> {
    while (this.gate && !this.done) await this.gate
  }

  /**
   * A fresh decode starts at `atMs`, at or before the listener's point: drop
   * frames up to that point. Frames not yet sent are dropped too — the fresh
   * decode produces them again — but the recently sent ones are kept: the
   * source may still hold up to a second of them, and a pause just after the
   * refetch has to be able to take those back like any others.
   */
  restart(atMs: number): void {
    this.discard = Math.max(0, Math.round((this.positionMs - atMs) / FRAME_MS))
    this.next.length = 0
  }

  /** Send one decoded frame, waiting while held and sending taken-back frames first. */
  async feed(frame: Int16Array): Promise<void> {
    if (this.discard > 0) { this.discard--; return }
    this.next.push(frame)
    while (this.next.length && !this.done) {
      if (this.gate) { await this.held(); continue }
      const f = this.next.shift()!
      // Remembered BEFORE the capture is awaited: a pause can land during
      // that await, and the source already counts this frame as queued.
      this.recent.push(f)
      if (this.recent.length > KEEP) this.recent.shift()
      this.sent++
      await this.sink.capture(f)
      // A pause that landed mid-capture cleared the source before this frame
      // reached it. Clear again so it does not play during the pause; it was
      // taken back with the rest and goes out first on resume.
      if (this.gate) this.sink.clear()
    }
  }
}

export interface PlayOptions {
  head: Playhead
  body: Readable
  /** Whole seconds into the song the body is decoded from. */
  startSec: number
  /** Start decoding a body from whole seconds in. */
  decode: (body: Readable, startSec: number) => Decoder
  /** The same song, fetched again from the top, for a source that died while held. */
  reopen?: () => Promise<Readable | null>
  /** Told each decoder as it starts, so stopping the song can reach the current one. */
  onDecoder?: (d: Decoder) => void
}

/**
 * Refetches allowed per song for a source that closes while PLAYING. Each one
 * downloads the song again up to where the listener is, so a source that
 * drops every few seconds would otherwise do that for the whole song.
 * Closes during a pause do not count: they are the pause's doing, and each
 * already waits for somebody to press resume.
 */
export const MAX_PLAYING_REFETCHES = 3

/**
 * Watch a source for closing before its end, while the song is still live.
 *
 * Held or playing alike. A pasted link's idle timer can fire a moment after
 * resume, before the socket is read again — ffmpeg first drains what it
 * buffered — so "only while paused" missed exactly the case that hangs.
 * Nothing is stopped here: decode() ends ffmpeg's stdin on such a close, the
 * loop plays out what was already fetched, and then the song is fetched
 * again from wherever the listener has got to.
 */
const watch = (body: Readable, head: Playhead) => {
  const seen = { lost: false, whilePaused: false }
  let ended = false
  body.once('end', () => { ended = true })
  body.once('close', () => {
    if (ended || head.stopped) return
    seen.lost = true
    seen.whilePaused = head.paused
  })
  return seen
}

/**
 * Play one song to the end, through any number of pauses.
 *
 * 'replaced' when stopped (a skip, a close), which reports no end; 'failed'
 * when a source that closed early cannot be fetched again, keeps closing
 * without giving any audio, or decodes to no frame at all (a link that
 * promised audio and was not); 'ended' otherwise. A sink that throws is the
 * caller's to catch.
 */
export const playThrough = async (o: PlayOptions): Promise<'ended' | 'replaced' | 'failed'> => {
  const { head } = o
  // The body being read now, so the end of the song can let go of it.
  let body = o.body
  let dec = o.decode(body, o.startSec)
  o.onDecoder?.(dec)
  let src = watch(body, head)
  let openedAt = head.positionMs
  let playingRefetches = 0
  // Whether any frame was handed on, in any fetch of the song. A song that
  // gave none did not play, however cleanly the decoder exited: reporting it
  // as an end would let a loop repeat it for ever.
  let fed = false
  try {
    for (;;) {
      for await (const frame of frames(dec.pcm)) {
        if (head.stopped) break
        fed = true
        await head.feed(frame)
        if (head.stopped) break
      }
      if (head.stopped || !src.lost || !o.reopen) break
      if (!src.whilePaused) {
        // Closed before giving a single frame, while playing: fetching it
        // again would be a loop, not a recovery. And a source that keeps
        // dropping gets MAX_PLAYING_REFETCHES chances, not the whole song.
        // A close during a pause is the pause's doing: always one more fetch.
        if (head.positionMs === openedAt) return 'failed'
        if (playingRefetches >= MAX_PLAYING_REFETCHES) return 'failed'
        playingRefetches++
      }
      // Carry on only once any pause is over.
      await head.held()
      if (head.stopped) break
      dec.stop()
      const fresh = await o.reopen()
      if (head.stopped) { fresh?.destroy(); break }
      if (!fresh) return 'failed'
      body.destroy()
      body = fresh
      // Where the listener is NOW, not before the fetch: a pause during it
      // took back what the source had queued, which may cross a second.
      const atSec = Math.floor(head.positionMs / 1000)
      head.restart(atSec * 1000)
      dec = o.decode(fresh, atSec)
      o.onDecoder?.(dec)
      src = watch(fresh, head)
      openedAt = head.positionMs
    }
    const how = head.stopped ? 'replaced' : fed ? 'ended' : 'failed'
    // Over from here, before ffmpeg has finished exiting: a pause landing in
    // that moment must find nothing to hold (the service answers 409), or the
    // room would sit paused on a song that has already ended.
    head.stop()
    dec.stop()
    await dec.done
    return how
  } finally {
    head.stop()
    dec.stop()
    // A stopped or failed song's fetch is otherwise left open until its far
    // end gives up — five minutes for the API's own. An ended one is spent.
    body.destroy()
  }
}
