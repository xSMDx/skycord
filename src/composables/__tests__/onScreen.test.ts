import { describe, it, expect } from 'vitest'
import { conversationOnScreen, type ScreenState } from '../onScreen'

/** A computer with nothing open; each test says what differs. */
const state = (over: Partial<ScreenState> = {}): ScreenState => ({
  view: 'friends', isMobile: false, onConversation: false, voiceStageOpen: false,
  dmId: null, groupId: null, channelId: null, ...over,
})

// The other ids stay set, as they do in the app after you leave a chat.
const ids = { dmId: 'u1', groupId: 'g1', channelId: 'c1' }
const chats = [
  ['dm', { kind: 'dm', id: 'u1' }],
  ['group', { kind: 'group', id: 'g1' }],
  ['server', { kind: 'channel', id: 'c1' }],
] as const

describe('conversationOnScreen: the one rule for what you are looking at', () => {
  it.each(chats)('on a computer, the %s view shows its conversation', (view, conv) => {
    expect(conversationOnScreen(state({ ...ids, view }))).toEqual(conv)
  })

  it.each(chats)('on a phone with the list up, the %s view shows none', view => {
    expect(conversationOnScreen(state({ ...ids, view, isMobile: true }))).toBeNull()
  })

  it.each(chats)('on a phone with the conversation pushed, the %s view shows it', (view, conv) => {
    expect(conversationOnScreen(state({ ...ids, view, isMobile: true, onConversation: true }))).toEqual(conv)
  })

  it('shows no channel under an open voice stage', () => {
    expect(conversationOnScreen(state({ ...ids, view: 'server', voiceStageOpen: true }))).toBeNull()
  })

  it('shows none on Friends, whatever was open before', () => {
    expect(conversationOnScreen(state(ids))).toBeNull()
  })
})
