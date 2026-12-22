import { describe, it, expect } from 'vitest'
import chatApp from '../ChatApp.vue?raw'
import unreadBadge from '@/components/ui/UnreadBadge.vue?raw'
import useApi from '@/composables/useApi.ts?raw'

/**
 * Unread DMs and group chats under the Skycord logo, read from source (ChatApp
 * cannot be mounted under the node test runner; railCardSource.test.ts does the
 * same). The rules themselves are tested in homeUnread.test.ts, readSync.test.ts
 * and the server's unreadMarks.test.ts; this pins the wiring between them.
 */
const fn = (name: string) => {
  const i = chatApp.indexOf(name)
  expect(i, name).toBeGreaterThan(-1)
  return chatApp.slice(i, i + 1400)
}

/** A socket handler's body: from its socketOn( to the next one. */
const handler = (name: string) => {
  const i = chatApp.indexOf(name)
  expect(i, name).toBeGreaterThan(-1)
  const j = chatApp.indexOf('socketOn(', i + name.length)
  return chatApp.slice(i, j === -1 ? i + 4000 : j)
}

describe('the rail: where the unread chats sit', () => {
  const rail = chatApp.slice(chatApp.indexOf('<nav class="rail">'), chatApp.indexOf('</nav>', chatApp.indexOf('<nav class="rail">')))

  it('puts them directly under the Home logo, above the divider and the servers', () => {
    const home = rail.indexOf('class="ri home"')
    const items = rail.indexOf('ri-dm')
    const divider = rail.indexOf('class="ri-divider"')
    const firstServer = rail.indexOf('v-for="srv in servers"')
    expect(home).toBeGreaterThan(-1)
    expect(items).toBeGreaterThan(home)
    expect(items).toBeLessThan(divider)
    expect(divider).toBeLessThan(firstServer)
  })

  it('draws one avatar button per listed chat, with the shared count badge capped at 99+', () => {
    expect(rail).toMatch(/v-for="u in homeUnreadView\.shown"/)
    expect(rail).toMatch(/<UnreadBadge class="ri-badge-pos" :count="u\.unread[^"]*" :cap="BADGE_CAP"/)
  })

  it('says the same "99+" on the sidebar row of the same chat (the server stops counting at 100)', () => {
    expect(chatApp).toMatch(/<UnreadBadge :count="c\.dm\.unread \?\? 0" :cap="BADGE_CAP"/)
    expect(chatApp).toMatch(/<UnreadBadge :count="c\.group\.unread \?\? 0" :cap="BADGE_CAP"/)
  })

  it('opens the conversation on click, Enter and Space, like every other rail button', () => {
    expect(rail).toMatch(/role="button" tabindex="0"[\s\S]{0,400}openHomeUnread\(u\)/)
    expect(rail).toMatch(/@keydown\.self\.enter\.prevent="openHomeUnread\(u\)"/)
    expect(rail).toMatch(/@keydown\.self\.space\.prevent="openHomeUnread\(u\)"/)
    expect(fn('const openHomeUnread')).toMatch(/openDM\(|openGroup\(/)
  })

  it('folds a flood into one "+N" button that goes Home', () => {
    expect(rail).toMatch(/v-if="homeUnreadView\.more"[\s\S]{0,300}openFriends/)
  })

  it('lists what the sidebar lists (closed chats stay off), minus the muted', () => {
    const view = fn('const homeUnreadView')
    expect(view).toMatch(/conversations\.value/)
    expect(view).toMatch(/homeUnread\(/)
    expect(view).toMatch(/isConvMuted/)
  })

  it('has a name for a screen reader and a tooltip: who, and how many', () => {
    expect(rail).toMatch(/:aria-label="[^"]*unread/)
    expect(rail).toMatch(/v-tip:right="u\.name"/)
  })

  it('pops in and out on the badge motion (520/46, flat) and takes travel away in reduced motion', () => {
    expect(fn('const onHomeUnreadEnter')).toMatch(/springAnimate\([\s\S]*PALETTE\.badge/)
    expect(fn('const onHomeUnreadLeave')).toMatch(/tweenAnimate\([\s\S]*duration: 140/)
    // springAnimate / tweenAnimate drop transform and scale in reduced motion (dom.ts).
    expect(rail).toMatch(/<TransitionGroup :css="false" @enter="onHomeUnreadEnter" @leave="onHomeUnreadLeave"/)
  })
})

describe('the badge: 99+', () => {
  it('UnreadBadge takes a cap and says "99+" past it instead of rolling digits', () => {
    expect(unreadBadge).toMatch(/cap\?: number/)
    expect(unreadBadge).toMatch(/props\.cap !== undefined && props\.count > props\.cap/)
    expect(unreadBadge).toMatch(/\{\{ props\.cap \}\}\+/)
  })
})

describe('unread survives a reload: the server holds the marker', () => {
  it('reads each chat\'s count from the lists the server sends', () => {
    expect(fn('const mergeDMs')).toMatch(/unread/)
    expect(fn('const loadMyGroups')).toMatch(/unread/)
  })

  it('keeps the count out of toGroup, so a group:updated can never wipe it', () => {
    const to = fn('const toGroup')
    expect(to.slice(0, to.indexOf('const loadMyGroups'))).not.toMatch(/unread/)
  })

  it('every DM and group clear goes through one function that also moves the server marker', () => {
    expect(chatApp).toMatch(/const readConversation = /)
    expect(chatApp).not.toMatch(/\b[dg]\.unread = undefined/)
    expect(fn('const readConversation')).toMatch(/readSync\.now\(/)
    expect(fn('const openDM = async')).toMatch(/readConversation\('dm'/)
    expect(fn('const openGroup = async')).toMatch(/readConversation\('group'/)
    expect(fn('const markConversationRead')).toMatch(/readConversation\(/)
    expect(fn('watch(appFocused')).toMatch(/readConversation\(/)
  })

  it('moves the marker for messages that arrive while you are reading them', () => {
    expect(handler("socketOn('onMessage'")).toMatch(/readSync\.soon\('dm'/)
    expect(handler("socketOn('onGroupMessage'")).toMatch(/readSync\.soon\('group'/)
  })

  it('sends the marker through the two read endpoints', () => {
    expect(useApi).toMatch(/markDMRead/)
    expect(useApi).toMatch(/markGroupRead/)
    expect(chatApp).toMatch(/createReadSync\(/)
  })
})

describe('a chat you closed: no phantom count, and a new message brings it back', () => {
  it('a new message from someone else reopens a closed chat, unless it is muted', () => {
    expect(chatApp).toMatch(/const unhideOnNews = \(id: string\)[\s\S]{0,200}hiddenIds\.value\.has\(id\)[\s\S]{0,80}!isConvMuted\(id\)[\s\S]{0,80}unhideConv\(id\)/)
    expect(handler("socketOn('onMessage'")).toMatch(/unhideOnNews\(partnerId\)/)
    expect(handler("socketOn('onGroupMessage'")).toMatch(/unhideOnNews\(groupId\)/)
  })

  it('the tray and taskbar count leaves closed chats out, as the sidebar and the rail do', () => {
    expect(chatApp).toMatch(/setUnread\(unreadCount\(\s*dmsData\.value\.filter\(d => !hiddenIds\.value\.has\(d\.id\)\),\s*groupsData\.value\.filter\(g => !hiddenIds\.value\.has\(g\.id\)\)/)
  })

  it('the phone back-arrow count leaves closed chats out too', () => {
    expect(fn('const otherUnread')).toMatch(/hiddenIds\.value\.has\(d\.id\)/)
    expect(fn('const otherUnread')).toMatch(/hiddenIds\.value\.has\(g\.id\)/)
  })
})

describe('a burst of messages is one chime, not a stack of them', () => {
  const consider = chatApp.slice(chatApp.indexOf('function consider('), chatApp.indexOf('function consider(') + 1200)

  it('holds chimes 300 ms apart, since two stacked chimes pass full scale', () => {
    expect(chatApp).toMatch(/const chimeGate = createRateGate\(300\)/)
    expect(consider).toMatch(/!chimeGate\(\)/)
  })

  it('asks the gate only when a chime would play, after the call-chat gate', () => {
    expect(consider.indexOf('callChatGate()')).toBeGreaterThan(-1)
    expect(consider.indexOf('!chimeGate()')).toBeGreaterThan(consider.indexOf('callChatGate()'))
    expect(consider).toMatch(/if \(sound && !chimeGate\(\)\)/)
  })
})

describe('one sound and one count per message', () => {
  it('both live handlers drop a message id they have already handled', () => {
    expect(chatApp).toMatch(/const firstSight = createSeenIds\(\)/)
    expect(handler("socketOn('onMessage'")).toMatch(/firstSight\(/)
    expect(handler("socketOn('onGroupMessage'")).toMatch(/firstSight\(/)
  })

  it('a call line ("Call ended") is not a message: no unread, no chime', () => {
    expect(handler("socketOn('onMessage'")).toMatch(/kind === 'system'/)
    expect(handler("socketOn('onGroupMessage'")).toMatch(/kind === 'system'/)
  })
})
