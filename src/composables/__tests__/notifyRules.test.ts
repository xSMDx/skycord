import { describe, it, expect, vi } from 'vitest'
// richText reads appearance, which pulls in a colour library whose published
// ESM does not load under the test runner — the same stub richText's own test uses.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))
import { decide, chime, classify, mentionsMe, plainBody, unreadCount, serverOfNotice, BODY_MAX, callChats, createRateGate, inCallChat, type RuleState, type Incoming } from '../notifyRules'

const me = { id: 'me', displayName: 'Sam Doe', username: 'samd' }
const state = (over: Partial<RuleState> = {}): RuleState => ({
  me, status: 'online', focused: false, previews: true, isMuted: () => false, levelOf: () => 'default',
  open: null, sounds: { messages: true, reading: false }, ...over,
})
const dm = (over: Partial<Extract<Incoming, { type: 'dm' }>> = {}): Incoming =>
  ({ type: 'dm', messageId: 'm1', partnerId: 'ana', authorId: 'ana', authorName: 'Ana', content: 'hi there', ...over })
const group = (over = {}): Incoming =>
  ({ type: 'group', messageId: 'm2', groupId: 'g1', groupName: 'Crew', authorId: 'ana', authorName: 'Ana', content: 'yo', ...over })
const channel = (over = {}): Incoming => ({
  type: 'channel', messageId: 'm3', channelId: 'c1', channelName: 'general', categoryId: 'k1', serverId: 's1', serverName: 'Home',
  authorId: 'ana', authorName: 'Ana', content: 'hello', mentionsEveryone: false, ...over,
})

describe('what notifies', () => {
  it('a DM, titled by the sender, grouped per conversation, repliable', () => {
    expect(decide(dm(), state())).toEqual({
      id: 'msg:m1', kind: 'message', conversation: { kind: 'dm', id: 'ana' },
      title: 'Ana', body: 'hi there', icon: null, group: { id: 'dm:ana', title: 'Ana' }, canReply: true,
    })
  })
  it('a group message names the group', () => {
    const n = decide(group(), state())!
    expect(n.title).toBe('Ana · Crew')
    expect(n.group).toEqual({ id: 'group:g1', title: 'Crew' })
    expect(n.conversation).toEqual({ kind: 'group', id: 'g1' })
  })
  it('a channel message only when it mentions you', () => {
    expect(decide(channel(), state())).toBeNull()
    const n = decide(channel({ content: 'ping <@Sam Doe> look' }), state())!
    expect(n.kind).toBe('mention')
    expect(n.title).toBe('Ana · #general · Home')
    expect(n.body).toBe('ping @Sam Doe look')
    expect(n.conversation).toEqual({ kind: 'channel', id: 'c1', serverId: 's1' })
  })
  it('@everyone counts when the server says it does', () => {
    expect(decide(channel({ content: '@everyone', mentionsEveryone: true }), state())).not.toBeNull()
    expect(decide(channel({ content: '@everyone', mentionsEveryone: false }), state())).toBeNull()
  })
  it('friend requests, received and accepted', () => {
    expect(decide({ type: 'friend', userId: 'ana', name: 'Ana', accepted: false }, state())).toMatchObject({
      kind: 'friend', title: 'Friend request', body: 'Ana sent you a friend request.', conversation: null, canReply: false,
    })
    expect(decide({ type: 'friend', userId: 'ana', name: 'Ana', accepted: true }, state())?.body).toBe('Ana accepted your friend request.')
  })
  it('an incoming call', () => {
    expect(decide({ type: 'call', room: 'dm:a_b', kind: 'dm', convId: 'ana', muteKey: 'ana', name: 'Ana' }, state())).toMatchObject({
      id: 'call:dm:a_b', kind: 'call', title: 'Ana', body: 'Incoming call', conversation: { kind: 'dm', id: 'ana' },
    })
  })
})

describe('what never notifies', () => {
  it('your own message', () => {
    expect(decide(dm({ authorId: 'me' }), state())).toBeNull()
    expect(decide(group({ authorId: 'me' }), state())).toBeNull()
    expect(decide(channel({ authorId: 'me', content: '<@samd>' }), state())).toBeNull()
  })
  it('a muted conversation, keyed the way mutes are keyed', () => {
    const muted = (key: string) => key === 'ana' || key === 'g1' || key === 'c1'
    expect(decide(dm(), state({ isMuted: muted }))).toBeNull()
    expect(decide(group(), state({ isMuted: muted }))).toBeNull()
    expect(decide(channel({ content: '<@samd>' }), state({ isMuted: muted }))).toBeNull()
    expect(decide({ type: 'call', room: 'r', kind: 'dm', convId: 'ana', muteKey: 'ana', name: 'Ana' }, state({ isMuted: muted }))).toBeNull()
  })
  it('anything while Do Not Disturb', () => {
    expect(decide(dm(), state({ status: 'dnd' }))).toBeNull()
    expect(decide({ type: 'friend', userId: 'x', name: 'X', accepted: false }, state({ status: 'dnd' }))).toBeNull()
  })
  it('anything while the window is focused', () => {
    expect(decide(dm(), state({ focused: true }))).toBeNull()
  })
})

describe('what it says', () => {
  it('previews off hides the text', () => {
    expect(decide(dm(), state({ previews: false }))?.body).toBe('New message')
  })
  it('an empty message still says something', () => {
    expect(decide(dm({ content: '   ' }), state())?.body).toBe('New message')
  })
  it('cuts long text to one line', () => {
    const out = plainBody('a\n\n' + 'b'.repeat(400))
    expect(out.length).toBe(BODY_MAX)
    expect(out.endsWith('…')).toBe(true)
    expect(out).not.toMatch(/\n/)
  })
})

describe('mentionsMe', () => {
  it('matches display name or username, any case', () => {
    expect(mentionsMe('<@sam doe>', me)).toBe(true)
    expect(mentionsMe('<@SAMD>', me)).toBe(true)
    expect(mentionsMe('<@Samantha>', me)).toBe(false)
    expect(mentionsMe('Sam Doe without brackets', me)).toBe(false)
  })
  it('treats regex characters in a name literally', () => {
    const odd = { id: 'x', displayName: 'a.b+c', username: 'u' }
    expect(mentionsMe('<@a.b+c>', odd)).toBe(true)
    expect(mentionsMe('<@aXb+c>', odd)).toBe(false)
  })
})

describe('unreadCount', () => {
  it('counts conversations that would notify', () => {
    const dms = [{ id: 'ana', unread: 2 }, { id: 'bo', unread: 0 }, { id: 'cy', unread: 1 }]
    const groups = [{ id: 'g1', unread: 5 }, { id: 'g2' }]
    expect(unreadCount(dms, groups, ['c1', 'c2'], k => k === 'cy')).toBe(4)   // ana, g1, c1, c2
  })
})

describe('levels and mutes on servers, categories and channels', () => {
  const levels = (m: Record<string, 'default' | 'all' | 'mentions' | 'nothing'>) => (id: string) => m[id] ?? 'default'
  const mention = { content: 'hey <@samd>' }

  it('All Messages notifies without a mention, as a message rather than a mention', () => {
    const n = decide(channel(), state({ levelOf: levels({ s1: 'all' }) }))!
    expect(n.kind).toBe('message')
    expect(n.title).toBe('Ana · #general · Home')
    expect(decide(channel(mention), state({ levelOf: levels({ s1: 'all' }) }))!.kind).toBe('mention')
  })
  it('Nothing silences even a mention', () => {
    expect(decide(channel(mention), state({ levelOf: levels({ s1: 'nothing' }) }))).toBeNull()
    expect(decide(channel({ ...mention, mentionsEveryone: true }), state({ levelOf: levels({ k1: 'nothing' }) }))).toBeNull()
  })
  it('the nearest level wins', () => {
    expect(decide(channel(), state({ levelOf: levels({ s1: 'nothing', c1: 'all' }) }))).not.toBeNull()
    expect(decide(channel(mention), state({ levelOf: levels({ s1: 'all', k1: 'nothing' }) }))).toBeNull()
  })
  it('a muted server or category silences its channels', () => {
    expect(decide(channel(mention), state({ isMuted: k => k === 's1' }))).toBeNull()
    expect(decide(channel(mention), state({ isMuted: k => k === 'k1' }))).toBeNull()
    expect(decide(channel({ ...mention, categoryId: null }), state({ isMuted: k => k === 'k1' }))).not.toBeNull()
  })
  it('classify says whether it is for you, whatever the window is doing', () => {
    expect(classify(channel(mention), state({ focused: true }))).toBe('mention')
    expect(classify(dm(), state({ focused: true }))).toBe('message')
    expect(classify(channel(), state())).toBeNull()
  })
})

describe('which sound', () => {
  const call: Incoming = { type: 'call', room: 'r', kind: 'dm', convId: 'ana', muteKey: 'ana', name: 'Ana' }

  it('a message dings; a mention, @everyone or friend request chimes', () => {
    expect(chime(dm(), state())).toBe('message')
    expect(chime(group(), state())).toBe('message')
    expect(chime(channel({ content: '<@samd>' }), state())).toBe('notification')
    expect(chime(channel({ content: '@everyone', mentionsEveryone: true }), state())).toBe('notification')
    expect(chime(dm({ content: '@everyone look' }), state())).toBe('notification')
    expect(chime({ type: 'friend', userId: 'x', name: 'X', accepted: false }, state())).toBe('notification')
  })
  it('plays while the window is in front, for a conversation not on screen', () => {
    expect(chime(dm(), state({ focused: true, open: { kind: 'group', id: 'g1' } }))).toBe('message')
    expect(chime(dm(), state({ focused: true, open: null }))).toBe('message')
  })
  it('not for the conversation you are reading, unless that is switched on', () => {
    const reading = { focused: true, open: { kind: 'dm' as const, id: 'ana' } }
    expect(chime(dm(), state(reading))).toBeNull()
    expect(chime(dm(), state({ ...reading, sounds: { messages: true, reading: true } }))).toBe('message')
    expect(chime(channel({ content: '<@samd>' }), state({ focused: true, open: { kind: 'channel', id: 'c1' } }))).toBeNull()
    // The same conversation in a window that is not in front is not being read.
    expect(chime(dm(), state({ focused: false, open: { kind: 'dm', id: 'ana' } }))).toBe('message')
  })
  it('follows the same mutes and levels as notifications', () => {
    expect(chime(dm(), state({ isMuted: k => k === 'ana' }))).toBeNull()
    expect(chime(channel(), state())).toBeNull()
    expect(chime(channel(), state({ levelOf: id => (id === 's1' ? 'all' : 'default') }))).toBe('message')
    expect(chime(channel({ content: '<@samd>' }), state({ isMuted: k => k === 's1' }))).toBeNull()
  })
  it('silent for your own messages, Do Not Disturb, calls, and with message sounds off', () => {
    expect(chime(dm({ authorId: 'me' }), state())).toBeNull()
    expect(chime(dm(), state({ status: 'dnd' }))).toBeNull()
    expect(chime(call, state())).toBeNull()
    expect(chime(dm(), state({ sounds: { messages: false, reading: true } }))).toBeNull()
  })
})

describe('unreadCount with channel mutes', () => {
  it('leaves out alerted channels that have since been muted', () => {
    expect(unreadCount([], [], ['c1', 'c2'], () => false, c => c === 'c2')).toBe(1)
  })
})

describe('everyoneMuteKey', () => {
  it("a DM's @everyone is muted under the partner's id; a group's under its own", async () => {
    const { everyoneMuteKey } = await import('../notifyRules')
    expect(everyoneMuteKey('aaa_me', 'me')).toBe('aaa')
    expect(everyoneMuteKey('me_zzz', 'me')).toBe('zzz')
    expect(everyoneMuteKey('64b7f0c2a1b2c3d4e5f60718', 'me')).toBe('64b7f0c2a1b2c3d4e5f60718')
  })
})

/*
 * The call's chat (spec, "A message in the call's chat"): a message from
 * someone else there chimes even on screen, focused, with "In the chat you're
 * reading" off. Not under Do Not Disturb, in a muted conversation, while
 * deafened, or with "Messages in your call's chat" off. Anywhere else, the
 * old rules.
 */
describe("the call's chat", () => {
  const inCall = (over: Partial<NonNullable<RuleState['call']>> = {}, s: Partial<RuleState> = {}) => state({
    focused: true, open: { kind: 'dm', id: 'ana' },
    call: { chats: [{ kind: 'dm', id: 'ana' }, { kind: 'channel', id: 'c1' }], deafened: false, sound: true, ...over },
    ...s,
  })

  it('chimes for a message there, on screen and focused, with reading off', () => {
    expect(chime(dm(), inCall())).toBe('message')
  })
  it('is quiet while deafened, under Do Not Disturb, or when muted', () => {
    expect(chime(dm(), inCall({ deafened: true }))).toBeNull()
    expect(chime(dm(), inCall({}, { status: 'dnd' }))).toBeNull()
    expect(chime(dm(), inCall({}, { isMuted: k => k === 'ana' }))).toBeNull()
  })
  // Final review: "off" is "as before", not "silent". A partner's DM while you
  // look at another chat chimed under "Message sounds" before this switch
  // existed, and turning the new switch off must not take that away.
  it('with its switch off, leaves the call chat to the ordinary rules', () => {
    const away = { focused: false, open: null }
    expect(chime(dm(), inCall({ sound: false }, away))).toBe('message')
    expect(chime(dm(), inCall({ sound: false }))).toBeNull()                        // on screen and focused: the old quiet
    expect(chime(dm(), inCall({ sound: false }, { ...away, sounds: { messages: false, reading: false } }))).toBeNull()
  })
  it('with its switch off and deafened, is still quiet', () => {
    expect(chime(dm(), inCall({ sound: false, deafened: true }, { focused: false, open: null }))).toBeNull()
  })
  // Final review: a text channel you set to Nothing stays silent in the call's
  // chat. The server default is "Only @mentions" (SERVER_DEFAULT), which this
  // chime deliberately ignores, or it would be silent for everybody.
  it("keeps a text channel set to Nothing quiet, here and in its category or server", () => {
    expect(chime(channel(), inCall({}, { levelOf: id => (id === 'c1' ? 'nothing' : 'default') }))).toBeNull()
    expect(chime(channel(), inCall({}, { levelOf: id => (id === 'k1' ? 'nothing' : 'default') }))).toBeNull()
    expect(chime(channel(), inCall({}, { levelOf: id => (id === 's1' ? 'nothing' : 'default') }))).toBeNull()
    expect(chime(channel({ content: 'ping <@Sam Doe>' }), inCall({}, { levelOf: id => (id === 'c1' ? 'nothing' : 'default') }))).toBeNull()
  })
  it('still chimes in a channel left on its default or set to mentions', () => {
    expect(chime(channel(), inCall({}, { levelOf: id => (id === 'c1' ? 'mentions' : 'default') }))).toBe('message')
    expect(chime(channel(), inCall({}, { levelOf: id => (id === 'c1' ? 'all' : 'default') }))).toBe('message')
  })
  it('chimes brighter for a mention', () => {
    expect(chime(channel({ content: 'ping <@Sam Doe>' }), inCall())).toBe('notification')
  })
  // Roles (merged from main): a ping of a role I hold arrives as mentionIds, and
  // classify() counts it as a mention. The call's chat chimes brighter for it too.
  it('chimes brighter for a role ping that includes me, and plain for one that does not', () => {
    expect(chime(channel({ content: 'hi <@&Mods>', mentionIds: ['me'] }), inCall())).toBe('notification')
    expect(chime(channel({ content: 'hi <@&Mods>', mentionIds: ['ana2'] }), inCall())).toBe('message')
  })
  it('chimes for a plain message in the call channel, below its notification level', () => {
    expect(chime(channel(), inCall())).toBe('message')
  })
  it('never for your own message', () => {
    expect(chime(dm({ authorId: 'me' }), inCall())).toBeNull()
  })
  it('leaves every other conversation to the old rules', () => {
    const elsewhere = group()
    expect(chime(elsewhere, inCall())).toBe(chime(elsewhere, state({ focused: true, open: { kind: 'dm', id: 'ana' } })))
    expect(chime(dm({ partnerId: 'bo', authorId: 'bo' }), inCall({}, { open: { kind: 'dm', id: 'bo' } }))).toBeNull()
  })
})

describe('callChats', () => {
  const base = { viewServerId: null, voiceServerId: null, activeChannelId: null }
  it('a DM call: that DM, by the partner', () => {
    expect(callChats({ ...base, kind: 'dm', convId: 'me_ana', partnerFor: () => 'ana' })).toEqual([{ kind: 'dm', id: 'ana' }])
  })
  it('a group call: that group', () => {
    expect(callChats({ ...base, kind: 'group', convId: 'g1' })).toEqual([{ kind: 'group', id: 'g1' }])
  })
  it('a voice channel: itself, and the text channel open in its server', () => {
    expect(callChats({ kind: 'channel', convId: 'v1', viewServerId: 's1', voiceServerId: 's1', activeChannelId: 'c1' }))
      .toEqual([{ kind: 'channel', id: 'v1' }, { kind: 'channel', id: 'c1' }])
  })
  it('only itself while another server is on screen', () => {
    expect(callChats({ kind: 'channel', convId: 'v1', viewServerId: 's2', voiceServerId: 's1', activeChannelId: 'c9' }))
      .toEqual([{ kind: 'channel', id: 'v1' }])
  })
  it('nothing outside a call', () => {
    expect(callChats({ ...base, kind: null, convId: null })).toEqual([])
  })
})

describe('createRateGate', () => {
  it('lets one through, holds the rest for the gap, then lets one through again', () => {
    let t = 0
    const gate = createRateGate(1000, () => t)
    expect(gate()).toBe(true)
    t = 500; expect(gate()).toBe(false)
    t = 999; expect(gate()).toBe(false)
    t = 1000; expect(gate()).toBe(true)
  })
})

describe('inCallChat', () => {
  const s = state({ call: { chats: [{ kind: 'dm', id: 'ana' }], deafened: false, sound: true } })
  it('is true for a message in one of the call chats, and only those', () => {
    expect(inCallChat(dm(), s)).toBe(true)
    expect(inCallChat(group(), s)).toBe(false)
    expect(inCallChat(dm(), state())).toBe(false)
  })
})

describe('the app', () => {
  it("tells the rules about the call you are in, and holds the call's chat to one chime a second", async () => {
    const app = (await import('@/views/ChatApp.vue?raw')).default
    expect(app).toMatch(/call: voice\.connected \? \{/)
    expect(app).toMatch(/deafened: isDeafened\(\)/)
    expect(app).toMatch(/sound: notificationPrefs\.callChatSound/)
    expect(app).toMatch(/const callChatGate = createRateGate\(1000\)/)
    expect(app).toMatch(/inCallChat\(e, s\) && !callChatGate\(\)/)
    // Final review: with the switch off the ordinary chime plays, and is not held to the second.
    expect(app).toMatch(/chimed && s\.call\?\.sound && inCallChat\(e, s\) && !callChatGate\(\)/)
  })
})

describe('role mentions', () => {
  const only = { levelOf: () => 'mentions' as const }

  it('a channel event whose mentionIds include me counts as a mention on an Only @mentions channel', () => {
    const e = channel({ content: 'hi <@&Mods>', mentionIds: ['me'] })
    expect(classify(e, state(only))).toBe('mention')
    expect(decide(e, state(only))?.kind).toBe('mention')
    expect(decide(e, state(only))?.body).toBe('hi @Mods')
  })

  it('stays quiet when the role ping is for somebody else', () => {
    expect(classify(channel({ content: 'hi <@&Mods>', mentionIds: ['ana2'] }), state(only))).toBeNull()
    expect(classify(channel({ content: 'hi <@&Mods>', mentionIds: [] }), state(only))).toBeNull()
    expect(classify(channel({ content: 'hi <@&Mods>' }), state(only))).toBeNull()
  })

  it('never reads a role token as a person with that name', () => {
    expect(mentionsMe('<@&Sam Doe>', me)).toBe(false)
    expect(mentionsMe('<@&samd> and <@samd>', me)).toBe(true)
  })

  it('still not notified of my own message', () => {
    expect(classify(channel({ authorId: 'me', mentionIds: ['me'] }), state(only))).toBeNull()
  })
})

describe('a message from a server itself', () => {
  const removed = (over = {}): Incoming =>
    ({ type: 'server', noticeId: 'n1', serverId: 's1', serverName: 'Night Shift', content: 'You were kicked', good: false, ...over })

  it('notifies under the server\'s name, with no reply and no conversation an older app would refuse', () => {
    expect(decide(removed(), state())).toEqual({
      id: 'server:s1:n1', kind: 'message', conversation: null, title: 'Night Shift', body: 'You were kicked',
      icon: null, group: { id: 'server:s1', title: 'Night Shift' }, canReply: false,
    })
  })
  it('keeps what happened off the box when message text is hidden', () => {
    expect(decide(removed(), state({ previews: false }))!.body).toBe('New message')
  })
  it('has its own cues: one for being removed, one for a lifted ban', () => {
    expect(chime(removed(), state())).toBe('removed')
    expect(chime(removed({ good: true }), state())).toBe('lifted')
  })
  it('is heard with the window in front, and in a call while deafened', () => {
    expect(chime(removed(), state({ focused: true }))).toBe('removed')
    expect(chime(removed(), state({ call: { chats: [], deafened: true, sound: true } }))).toBe('removed')
  })
  it('is silent on Do Not Disturb and with message sounds off', () => {
    expect(chime(removed(), state({ status: 'dnd' }))).toBeNull()
    expect(chime(removed(), state({ sounds: { messages: false, reading: false } }))).toBeNull()
    expect(decide(removed(), state({ status: 'dnd' }))).toBeNull()
  })
  it('still comes through when you had muted that server', () => {
    expect(classify(removed(), state({ isMuted: () => true }))).toBe('message')
  })
  it('gives its server back from the notice id, and nothing for any other notice', () => {
    expect(serverOfNotice('server:s1:n1')).toBe('s1')
    expect(serverOfNotice('msg:m1')).toBeNull()
    expect(serverOfNotice('call:room:1')).toBeNull()
  })
})
