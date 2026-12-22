/**
 * When a refusal from the server may still replace a command's note.
 *
 * A refusal belongs to the command that was typed and the channel it was typed
 * in. The window opens when the command is typed, restarts when that command's
 * answer arrives (a slow command, like /play, searches before it queues, so its
 * refusal comes after the answer), and closes for good on a channel change.
 */
export const REFUSE_WITHIN_MS = 2500

export const createRefusalWindow = (now: () => number = Date.now) => {
  let openedAt = 0
  let within = REFUSE_WITHIN_MS
  return {
    /** A command was typed. */
    open(ms: number = REFUSE_WITHIN_MS): void { openedAt = now(); within = ms },
    /** The current command's answer arrived: the refusal it may still get is timed from here. */
    answered(): void { if (openedAt) openedAt = now() },
    /** The channel changed: nothing in flight is for this one. */
    close(): void { openedAt = 0 },
    accepts(): boolean { return openedAt > 0 && now() - openedAt < within },
  }
}
