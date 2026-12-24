/**
 * Decisions about a call this app is in when access changes under it.
 */

/**
 * Is a `voice:disconnected` notice about the call this app is in, or still joining?
 *
 * Asked of the call, not of the sidebar: when somebody loses a channel, the
 * refreshed list may already be without it by the time this arrives.
 */
export const endsMyCall = (
  p: { userId: string; channelId: string },
  me: { id: string | undefined; kind: string | null; convId: string | null; joiningId: string | null },
): boolean =>
  p.userId === me.id &&
  ((me.kind === 'channel' && me.convId === p.channelId) || me.joiningId === p.channelId)

/** Video permission went away while it was held: the camera and share must stop. */
export const videoWasTaken = (before: boolean, after: boolean): boolean => before && !after
