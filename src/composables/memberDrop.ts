/**
 * Dragging a PERSON from one voice channel onto another, in the sidebar.
 *
 * Channels are dragged with the same platform drag (see ChatApp's
 * `dragChannelId`), so a person carries a data type of its own and both sides
 * look at the type: a channel drag has no MEMBER_DRAG_TYPE and is never read as
 * a move, and the channel handlers go by `dragChannelId`, which a person drag
 * never sets. Pure so the decision is testable without a DOM.
 */
export const MEMBER_DRAG_TYPE = 'application/x-skycord-voice-member'

/** Somebody can be moved into it: the server asks for both of these there. */
export const canMoveInto = (
  channel: { locked?: boolean },
  can: (perm: 'Connect' | 'MoveMembers') => boolean,
): boolean => !channel.locked && can('Connect') && can('MoveMembers')

/** A person still noted while something else is being dragged: their drag ended unseen. */
export const memberDragIsStale = (types: readonly string[], dragged: unknown): boolean =>
  !!dragged && !types.includes(MEMBER_DRAG_TYPE)

/** The channel to move them to, or null when this is not a valid drop. */
export const memberDropTarget = (
  types: readonly string[],
  target: { channelId: string; type: 'text' | 'voice' },
  dragged: { fromChannelId: string } | null,
): string | null => {
  if (!dragged || !types.includes(MEMBER_DRAG_TYPE)) return null
  if (target.type !== 'voice') return null
  if (target.channelId === dragged.fromChannelId) return null
  return target.channelId
}
