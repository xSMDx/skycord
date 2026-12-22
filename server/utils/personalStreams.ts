/**
 * Who is playing a private music db song on their own right now.
 *
 * Each of those is a song coming from the provider, through the music service
 * and this process, for one listener. So: one per member (a new one ends the
 * old) and a ceiling for the instance. In this process's own memory, as the
 * rest of music is.
 */
export class PersonalStreams {
  private readonly live = new Map<string, AbortController>()

  constructor(private readonly cap: number) {}

  /**
   * A slot for this member, or null when the instance is full. A member who
   * holds one already is never refused: theirs is aborted and replaced.
   *
   * `signal` fires only when the slot is taken over. `done` gives the slot back,
   * and does nothing once it has been taken over: it is somebody's still.
   */
  open(userId: string): { signal: AbortSignal; done: () => void } | null {
    const old = this.live.get(userId)
    if (!old && this.live.size >= this.cap) return null

    const mine = new AbortController()
    this.live.set(userId, mine)
    // After the new one is in place, so whatever the old one's listeners do finds it there.
    old?.abort()
    return {
      signal: mine.signal,
      done: () => { if (this.live.get(userId) === mine) this.live.delete(userId) },
    }
  }
}
