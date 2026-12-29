/**
 * The code in what somebody pasted to "Join with an invite": a server's invite
 * link, of this address or another, or the bare code. Group links are
 * /invite/<code> and are not one (the card it opens is a server's).
 */
const CODE = /^[A-Za-z0-9_-]{6,16}$/
const LINK = /^(?:https?:\/\/)?[^\s/?#]+\/join\/([A-Za-z0-9_-]{6,16})\/?(?:[?#]\S*)?$/i

export const inviteCode = (text: string): string | null => {
  const s = text.trim()
  return CODE.test(s) ? s : LINK.exec(s)?.[1] ?? null
}
