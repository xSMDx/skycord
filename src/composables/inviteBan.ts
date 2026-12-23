/**
 * What the invite card does about a ban.
 *
 * The text matches BANNED_MESSAGE in server/controllers/serversController.ts:
 * the preview's `banned` flag and a refused join's 403 must read the same, so
 * the card says one thing whichever way it finds out.
 */
export const BANNED_TEXT = 'You are banned from this server'

/** `banned` is optional so a preview from a server that predates bans still parses. */
export const inviteBanView = (preview: { banned?: boolean }):
  { banned: boolean; label: string | null; canJoin: boolean } =>
  preview.banned
    ? { banned: true, label: BANNED_TEXT, canJoin: false }
    : { banned: false, label: null, canJoin: true }

/** A join the server refused because of a ban. Keys on status AND text: other 403s are not bans. */
export const isBannedError = (e: unknown): boolean => {
  const err = e as { status?: number; message?: string } | null
  return err?.status === 403 && err?.message === BANNED_TEXT
}
