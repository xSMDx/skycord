/**
 * Who is typing in the direct chat with this person: they are, or nobody.
 *
 * The server tells you of everybody who types to you, whichever chat you have
 * open, so the open chat has to ask for the one person it is with.
 */
export const typingIn = (typing: Record<string, { username: string }>, personId: string): string | null =>
  typing[personId]?.username ?? null
