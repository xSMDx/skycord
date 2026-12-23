/**
 * What a client does when `server:memberLeft` names it.
 *
 * Kept as a pure decision so the rule can be tested without a socket: the
 * handler in ChatApp only carries out what this returns.
 *
 * The server sends memberLeft to the removed person too (it announces before
 * the member list is rewritten), and until a kick button existed nothing here
 * needed to act on that: a voluntary leave does its own cleanup in
 * doLeaveServer. A kick or ban has no such caller, so without this the removed
 * person keeps the server on their rail and its channels on screen.
 *
 * What it was (a kick, a ban, or their own leave on another device) is not in
 * this event, which every member receives. A kick or a ban is told to that one
 * person by the server's own message (serverNotices.ts), which arrives first.
 */
export interface SelfRemovedCtx {
  myId:            string
  /** The server the main view is showing, or null on Friends, a DM, etc. */
  viewingServerId: string | null
  /** The server the live voice call belongs to, or null when not in a call. */
  callServerId:    string | null
}

export const onSelfRemoved = (
  p: { serverId: string; userId: string },
  ctx: SelfRemovedCtx,
): { removeServer: boolean; openFriends: boolean; leaveVoice: boolean } => {
  // An empty id means signed out; it must never match an empty payload id.
  if (!ctx.myId || p.userId !== ctx.myId) {
    return { removeServer: false, openFriends: false, leaveVoice: false }
  }
  return {
    removeServer: true,
    openFriends:  ctx.viewingServerId === p.serverId,
    leaveVoice:   ctx.callServerId === p.serverId,
  }
}

/** The windows the server accepts for deleting a banned person's messages (deleteMessageSeconds). */
export const BAN_DELETE_OPTIONS: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 0,      label: "Don't delete any" },
  { seconds: 3600,   label: 'Previous hour' },
  { seconds: 21600,  label: 'Previous 6 hours' },
  { seconds: 43200,  label: 'Previous 12 hours' },
  { seconds: 86400,  label: 'Previous 24 hours' },
  { seconds: 259200, label: 'Previous 3 days' },
  { seconds: 604800, label: 'Previous 7 days' },
]

export const BAN_REASON_MAX = 512
