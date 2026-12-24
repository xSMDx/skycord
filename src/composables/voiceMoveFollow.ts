/**
 * What the moved person's app does when the server says `voice:moved`.
 *
 * It only ever says "switch to X", never "drop the call". Joining the new
 * channel leaves the old one on purpose, so the rejoin that follows an
 * unexpected disconnect never asks for the channel they were moved out of.
 */
export interface VoiceMovedPayload {
  userId: string
  fromChannelId: string
  toChannelId: string
}

export const followMove = (
  p: VoiceMovedPayload,
  me: { myId: string; inChannelId: string | null },
): { switchTo: string | null } => {
  // Someone else's move shows up in the channel lists, not in our call.
  if (p.userId !== me.myId) return { switchTo: null }
  // Only out of the channel the server moved us from. A stale notice must not
  // pull us into a call we have since left or changed.
  if (me.inChannelId !== p.fromChannelId) return { switchTo: null }
  if (p.toChannelId === p.fromChannelId) return { switchTo: null }
  return { switchTo: p.toChannelId }
}
