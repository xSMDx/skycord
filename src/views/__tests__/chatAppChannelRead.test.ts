import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * Reading is kept on the server, so "you are looking at it" has to mean one
 * thing everywhere: a chat you went back from on a phone, or a channel under a
 * call's stage, is not being read.
 *
 * Read from the source, like the other ChatApp tests: mounting the whole view
 * to follow these few calls would test everything else.
 */

/** A top-level declaration or statement, up to the first line that closes it. */
const block = (start: string): string => {
  const from = source.indexOf(start)
  if (from === -1) return ''
  const end = /\r?\n(\}\)?|\}, \{ immediate: true \}\))\r?\n/.exec(source.slice(from))
  return source.slice(from, end ? from + end.index + end[0].length : undefined)
}
const count = (text: string, part: string): number => text.split(part).length - 1
/** The source without comment lines, which may name a function without calling it. */
const code = source.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')

describe('one rule for what is on screen', () => {
  it('onScreen asks conversationOnScreen, with the phone condition', () => {
    const body = block('function onScreen()')
    expect(body).toContain('conversationOnScreen(')
    expect(body).toContain('isMobile.value')
    expect(body).toContain('mobileNav.onConversation.value')
  })

  it('gives no channel that the open server does not have', () => {
    // While a server loads, activeChannelId still names the last server's channel.
    expect(block('function onScreen()')).toContain('channelId: activeChannel.value?.id ?? null')
  })

  it('lookingAt and the channel message handler go through it', () => {
    const lookingAt = /const lookingAt = [\s\S]*?\n\}/.exec(source)?.[0] ?? ''
    expect(lookingAt).toContain('onScreen()')
    expect(lookingAt).toContain('appFocused.value')
    expect(source).toContain("const looking = lookingAt('channel', channelId)")
  })

  it('has no second copy of the phone condition for the app’s "seen"', () => {
    expect(code).not.toContain('isMobile.value && !mobileNav.onConversation.value')
  })
})

describe('the count of a channel', () => {
  it('is cleared only by readChannel, which tells the server', () => {
    const body = block('const readChannel = ')
    expect(body).toContain('clearUnread(cid)')
    expect(body).toContain('clearAlert(cid)')
    expect(body).toContain("readSync.now('channel', cid)")
    expect(count(code, 'clearUnread(')).toBe(1)
  })

  it('is read by looking in one place only', () => {
    // The watcher, and "Mark as Read" from a category's menu and from a notice.
    expect(count(code, 'readChannel(')).toBe(3)
    expect(block('const openDM = ')).not.toContain('readConversation')
    expect(block('const openGroup = ')).not.toContain('readConversation')
    expect(block('watch(appFocused, ')).not.toContain('readConversation')
    expect(block('const onScreenInFront = ')).toContain('appFocused.value ? onScreen()')
    const watcher = block('watch(onScreenInFront, ')
    expect(watcher).toContain('readChannel(id)')
    expect(watcher).toContain('readConversation(kind, id)')
    expect(watcher).toContain('appBridge()?.seen?.(')
    expect(watcher).toContain('immediate: true')
  })

  it('follows a message that lands on screen, and counts one that does not', () => {
    const handler = source.slice(source.indexOf("socketOn('onChannelMessage'"), source.indexOf("socketOn('onChannelCreated'"))
    expect(handler).toContain("readSync.soon('channel', channelId)")
    expect(handler).toContain("markUnread(channelId, kind === 'mention')")
    expect(count(handler, 'classify(')).toBe(1)
  })
})

describe('server notices', () => {
  it('are read because they are open only while the conversation pane shows', () => {
    expect(source).toContain('const inView = (): boolean => appFocused.value && (!isMobile.value || mobileNav.onConversation.value)')
    expect(source).toContain("if (inView() && view.value === 'notices' && noticeServerId.value === n.serverId) readNotices(n.serverId)")
    expect(source).toContain('if (inView()) readNotices(sid)')
    expect(source).toContain('if (inView() && openThread.value) readNotices(openThread.value.serverId)')
    expect(source).toContain('if (inFront && inView() && openThread.value) readNotices(openThread.value.serverId)')
  })
})

describe('the server and category menus', () => {
  it('marks a whole server read on the server, rows and all', () => {
    const body = /markRead:\s+\(sid: string\) => \{[\s\S]*?\n  \},/.exec(source)?.[0] ?? ''
    expect(body).toContain('clearServerUnread(sid).forEach(clearAlert)')
    expect(body).toContain('api.markServerRead(sid).catch(')
  })

  it('offers it for a server that was never opened', () => {
    expect(block('const openRailMenu = ')).toContain('serverUnread(srv.id) > 0')
    expect(block('const openServerMenu = ')).toContain('serverUnread(s.id) > 0')
  })

  it('reads each channel of a category', () => {
    expect(block('const openCategoryMenu = ')).toContain('markRead: () => inIt().forEach(c => readChannel(c.id))')
  })
})

describe('opening one particular channel of another server', () => {
  it('lands on it, so the server’s last channel is not read unseen', () => {
    const notice = block('const openConversationRef = ')
    expect(notice.indexOf('lastChannelIn.value[home.srv.id] = home.ch.id')).toBeGreaterThan(-1)
    expect(notice.indexOf('lastChannelIn.value[home.srv.id] = home.ch.id')).toBeLessThan(notice.indexOf('openServer(home.srv)'))

    const go = source.slice(source.indexOf("if (p.view === 'server') {"), source.indexOf("if (p.view === 'dm') {", source.indexOf("if (p.view === 'server') {")))
    expect(go.indexOf('lastChannelIn.value[srv.id] = p.channelId')).toBeGreaterThan(-1)
    expect(go.indexOf('lastChannelIn.value[srv.id] = p.channelId')).toBeLessThan(go.indexOf('openServer(srv)'))
  })
})
