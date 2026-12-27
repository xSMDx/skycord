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

const app = source.replace(/\r\n/g, '\n')
/** A top-level declaration or statement, up to the first line that closes it. */
const block = (start: string): string => {
  const from = app.indexOf(start)
  // Nothing found must not pass for "does not contain".
  if (from === -1) throw new Error(`not in ChatApp.vue: ${start}`)
  const end = /\n(\}\)?|\}, \{ immediate: true \}\))\n/.exec(app.slice(from))
  return app.slice(from, end ? from + end.index + end[0].length : undefined)
}
const count = (text: string, part: string): number => text.split(part).length - 1
/** The source without comment lines, which may name a function without calling it. */
const code = app.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')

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
    const lookingAt = block('const lookingAt = ')
    expect(lookingAt).toContain('const c = onScreen()\n')
    expect(lookingAt).toContain('\n  return appFocused.value && c?.kind === kind && c.id === id\n')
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
    expect(watcher).toContain("\n  if (kind === 'channel') readChannel(id)\n  else readConversation(kind, id)\n")
    expect(watcher).toContain('appBridge()?.seen?.(')
    expect(watcher).toContain('immediate: true')
  })

  it('sends a read still waiting for the conversation that just left the screen', () => {
    const watcher = block('watch(onScreenInFront, ')
    expect(watcher).toContain('watch(onScreenInFront, (key, left) => {')
    expect(watcher).toContain('\n  if (left) readSync.flush(...refOf(left))\n  if (!key) return\n')
  })

  it('follows a message that lands on screen, and counts one that does not', () => {
    const handler = source.slice(source.indexOf("socketOn('onChannelMessage'"), source.indexOf("socketOn('onChannelCreated'"))
    expect(handler).toContain("\n    if (looking) readSync.soon('channel', channelId)\n    else markUnread(channelId, kind === 'mention')\n")
    expect(count(handler, 'classify(')).toBe(1)
  })
})

describe('server notices', () => {
  it('are read because they are open only while the conversation pane shows', () => {
    expect(app).toContain('const inView = (): boolean => appFocused.value && (!isMobile.value || mobileNav.onConversation.value)\n')
    // Every call, not a list of spellings: the ones chosen by hand (a menu row,
    // a notification's "read") aside, each stands behind inView().
    const byItself = code.split('\n').filter(l => l.includes('readNotices(')
      && !l.includes('label:') && !l.includes("if (a.type === 'read') readNotices(fromServer)"))
    expect(byItself.length).toBeGreaterThanOrEqual(4)
    for (const line of byItself) {
      expect(line).toMatch(/^\s*if \((?:[^|]*&& )?inView\(\)(?: &&[^|]*)?\) readNotices\(/)
    }
  })
})

describe('the server and category menus', () => {
  it('marks a whole server read on the server, rows and all', () => {
    const body = /markRead:\s+\(sid: string\) => \{[\s\S]*?\n  \},/.exec(source)?.[0] ?? ''
    expect(body).toContain('clearServerUnread(sid).forEach(clearAlert)')
    // No later request marks the whole server again, so a failure leaves a trace.
    expect(body).toContain("api.markServerRead(sid).catch(e => console.warn('[servers] not marked read', e))")
  })

  it('offers it for a server that was never opened', () => {
    expect(block('const openRailMenu = ')).toContain('serverUnread(srv.id) > 0')
    expect(block('const openServerMenu = ')).toContain('serverUnread(s.id) > 0')
  })

  it('reads each channel of a category that the server will take: text, and open to you', () => {
    expect(block('const openCategoryMenu = ')).toContain(
      "markRead: () => inIt().filter(c => c.type === 'text' && !c.locked).forEach(c => readChannel(c.id)),\n")
  })
})

// The call bar of a chat you went back from is not on screen, so a call there
// has to ring like any other.
describe('a call in a chat you went back from', () => {
  it('rings: the open chat is skipped only while its pane shows', () => {
    expect(block('const incomingCall = ')).toContain('\n    if (room === openRoom && inView()) continue\n')
  })

  it('is not marked as seen until its pane shows, and is once it does', () => {
    const seen = block('watch([currentCall, activeCalls, ')
    expect(seen).toContain('watch([currentCall, activeCalls, inView], () => {\n')
    expect(seen).toContain('\n  if (!c || !inView()) return\n')
  })

  it('has inView declared before either of them runs', () => {
    // A watcher reads its sources as it is made.
    const declared = app.indexOf('const inView = ')
    expect(declared).toBeGreaterThan(-1)
    expect(declared).toBeLessThan(app.indexOf('const incomingCall = '))
    expect(declared).toBeLessThan(app.indexOf('watch([currentCall, activeCalls, '))
  })
})

describe('while a call’s stage is on its way', () => {
  it('counts the stage as open, so the channel passed on the way is not read', () => {
    expect(app).toContain('const stageComing = ref(0)\n')
    expect(block('function onScreen()')).toContain('\n    voiceStageOpen: voiceStageOpen.value || stageComing.value > 0,\n')
  })

  it('lets go however the work ends: done, failed or given up early', () => {
    expect(block('const whileStageComes = ')).toContain(
      '\n  stageComing.value++\n  try { await work() } finally { stageComing.value-- }\n')
  })

  it('holds on the way back to a call in another server', () => {
    expect(block('const returnToCall = ')).toContain('if (srv) void whileStageComes(() => openServer(srv).then(showStage))\n')
  })

  it('holds until a join that had to change server has begun', () => {
    // The join is inside: the channel is read between the two otherwise.
    expect(app).toContain('await whileStageComes(async () => { await openServer(srv); joinVoiceChannel(ch) })\n')
  })

  it('holds while a join leaves the call before it', () => {
    expect(block('const joinVoiceChannel = ')).toContain(
      "void whileStageComes(() => vConnect(ch.id, 'channel', voiceChannelLabel(ch)))\n")
  })

  it('holds while a moderator’s move takes you off the stage you were watching', () => {
    // Watching anything else, the move leaves the view alone and holds nothing.
    const moved = app.slice(app.indexOf("socketOn('onVoiceMoved'"), app.indexOf("socketOn('onServerDeleted'"))
    expect(moved).toContain(
      "\n    const watching = viewedVoiceId.value === p.fromChannelId\n    if (watching) viewVoiceChannel(dest.id)\n")
    expect(moved).toContain("\n    const move = () => vConnect(dest.id, 'channel', voiceChannelLabel(dest))\n")
    expect(moved).toContain('\n    if (watching) void whileStageComes(move)\n    else void move()\n')
  })

  it('holds from an invite into a voice channel until its join has begun', () => {
    const joined = block('const handleServerJoined = ')
    expect(joined).toContain('\n  const enter = async () => {\n    await onServerCreated(server.id)\n')
    expect(joined).toContain('\n    if (ch) joinVoiceChannel(ch)\n  }\n')
    expect(joined).toContain('\n  if (channel) await whileStageComes(enter)\n  else await enter()\n')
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
