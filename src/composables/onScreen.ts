/**
 * Which conversation the person can see. Reading is kept on the server, so
 * every place that counts, sounds or marks as read asks this one question.
 * Whether the window is in front is the caller's to add.
 */
export interface ScreenState {
  view: string; isMobile: boolean; onConversation: boolean; voiceStageOpen: boolean
  dmId: string | null; groupId: string | null; channelId: string | null
}

/** The conversation the person can see. On a phone, none while the list is up. */
export const conversationOnScreen = (s: ScreenState): { kind: 'dm' | 'group' | 'channel'; id: string } | null => {
  // Going back to the list leaves the chat selected, not in sight.
  if (s.isMobile && !s.onConversation) return null
  if (s.view === 'dm' && s.dmId) return { kind: 'dm', id: s.dmId }
  if (s.view === 'group' && s.groupId) return { kind: 'group', id: s.groupId }
  // A call's stage covers the channel's text without unselecting it.
  if (s.view === 'server' && s.channelId && !s.voiceStageOpen) return { kind: 'channel', id: s.channelId }
  return null
}
