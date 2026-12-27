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
  it('is cleared by readChannel, which tells the server, and by a message that lands on screen', () => {
    const body = block('const readChannel = ')
    expect(body).toContain('clearUnread(cid)')
    expect(body).toContain('clearAlert(cid)')
    expect(body).toContain("readSync.now('channel', cid)")
    expect(count(code, 'clearUnread(')).toBe(2)
  })

  it('is read by looking in one place only', () => {
    // The watcher, "Mark as Read" from a category's menu and from a notice, and
    // a list of counts that answers while the channel is on screen.
    expect(count(code, 'readChannel(')).toBe(4)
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
    // Cleared as well as sent: a list of counts on its way has to hear of the reading.
    expect(handler).toContain("\n    if (looking) {\n      clearUnread(channelId)\n      readSync.soon('channel', channelId)\n"
      + "    } else markUnread(channelId, kind === 'mention')\n")
    expect(count(handler, 'classify(')).toBe(1)
  })

  it('notes a DM or group message read as it lands, so a list on its way hears of it', () => {
    expect(app).toContain("else { chatReads.read(partnerId); readSync.soon('dm', partnerId) }\n")
    expect(app).toContain("else { chatReads.read(groupId); readSync.soon('group', groupId) }\n")
    // No reading by looking that goes unnoted.
    expect(count(code, 'readSync.soon(')).toBe(3)
  })

  it('leaves a chat’s details open when its row is only loaded again', () => {
    expect(app).toContain(
      'watch([() => activeDM.value?.id, () => activeGroup.value?.id], () => { showDetails.value = false })\n')
    expect(code).not.toContain('watch([activeDM, activeGroup]')
  })
})

describe('when the list of counts is asked for', () => {
  it('has one caller, which reads the channel on screen again after the answer', () => {
    expect(count(code, 'loadChannelCounts(')).toBe(1)
    // A connect, changed access and the two ways into a server: none at boot.
    expect(count(code, 'refreshChannelCounts(')).toBe(4)
    const body = block('const loadAndReadCounts = ')
    // Signed out meanwhile: what is on screen is the next person's, not this page's.
    expect(body).toContain('\n  const answered = await loadChannelCounts()\n  if (unmounted) return false\n')
    expect(body).toContain("\n  const c = appFocused.value ? onScreen() : null\n  if (c?.kind === 'channel') readChannel(c.id)\n"
      + '  return answered\n')
    // Every request goes through the asker, so it knows when one is out.
    expect(app).toContain('\nconst countAsker = createCountAsker({\n  load: loadAndReadCounts,\n'
      + '  listed: id => !!channelHome(id) || !!channelRows.value[id],\n'
      + '  first: id => connectCatchUp.firstAskAbout(id),\n})\n'
      + 'const refreshChannelCounts = countAsker.ask\n')
    expect(count(code, 'loadAndReadCounts')).toBe(2)
    expect(app).toContain('let unmounted = false\nonBeforeUnmount(() => { unmounted = true })\n')
  })

  it('is asked on every connect, the first included, and not after loadServers', () => {
    expect(block('const connectCatchUp = createConnectCatchUp(')).toContain('\n    void refreshChannelCounts()\n')
    expect(app).toContain(
      'watch(socketConnected, on => { if (on) connectCatchUp.connected() }, { immediate: true })\n'
      + 'onBeforeUnmount(connectCatchUp.stop)\n')
  })

  it('does not wait when the page had rested the socket itself', () => {
    expect(block('const backgroundSocket = ')).toContain('\n    connectCatchUp.woke()\n    socketConnect()\n')
  })

  it('is declared before the rest that reports to it', () => {
    const declared = app.indexOf('const connectCatchUp = ')
    expect(declared).toBeGreaterThan(-1)
    expect(declared).toBeLessThan(app.indexOf('const backgroundSocket = '))
  })

  it('is asked after access to a server changed, once the new detail is in', () => {
    expect(app).toContain("      catch (e) { console.error('[onServerAccessChanged]', e); return }\n"
      + '      void refreshChannelCounts()\n')
  })

  // A server's starting point is made when the list is first asked for.
  it('is asked after every way into a server: Discover, an invite, or making one', () => {
    expect(block('const joinFromDiscover = ')).toContain(
      '\n    await api.joinPublicServer(srv.id)\n    void refreshChannelCounts()\n')
    expect(block('const onServerCreated = ')).toContain('\n  void refreshChannelCounts()\n')
    // An invite goes through onServerCreated: asking here too would void that request.
    expect(block('const handleServerJoined = ')).not.toContain('refreshChannelCounts')
    expect(block('const handleServerJoined = ')).toContain('await onServerCreated(server.id)')
    expect(app).toContain('@created="onServerCreated"')
  })

  it('is asked again for a channel that no server icon could count', () => {
    // Before markUnread, so the count made here is weighed against the answer.
    const handler = source.slice(source.indexOf("socketOn('onChannelMessage'"), source.indexOf("socketOn('onChannelCreated'"))
      .replace(/\r\n/g, '\n')
    const asks = '\n    if (!home && !channelRows.value[channelId]) countAsker.unknown(channelId)\n'
    expect(handler).toContain(asks)
    expect(handler.indexOf(asks)).toBeLessThan(handler.indexOf('markUnread('))
  })
})

describe('catching up the chat list', () => {
  it('loads both lists after every connect but the first, with the same wait as the counts', () => {
    expect(block('const connectCatchUp = createConnectCatchUp(')).toContain(
      '\n  catchUp: first => {\n    void refreshChannelCounts()\n')
    expect(block('const connectCatchUp = createConnectCatchUp(')).toContain(
      '\n    if (first) return\n    void loadFriends(true)\n    void loadMyGroups()\n')
  })

  it('shows no loading state over the list that is there', () => {
    const body = block('const loadFriends = ')
    expect(body).toContain('const loadFriends = async (quiet = false) => {\n')
    expect(body).toContain('\n  if (!quiet) apiLoading.value = true\n')
    expect(body).toContain('\n    if (!quiet) apiLoading.value = false\n')
  })

  it('drops an answer that was overtaken, or that lands after sign-out', () => {
    expect(block('const loadFriends = ')).toContain('\n  const latest = friendsAnswer()\n')
    expect(block('const loadFriends = ')).toContain('\n    if (unmounted || !latest()) return\n    api.getConvPrefs()\n')
    expect(block('const loadFriends = ')).toContain('\n    const latestDMs = dmsAnswer()\n')
    expect(block('const loadFriends = ')).toContain('\n        if (unmounted || !latestDMs()) return\n')
    expect(block('const loadMyGroups = ')).toContain('\n  const latest = groupsAnswer()\n')
    expect(block('const loadMyGroups = ')).toContain('\n    if (unmounted || !latest()) return\n')
  })

  it('notes the rows as each list is asked for, and every reading', () => {
    expect(block('const readConversation = ')).toContain('\n  chatReads.read(id)\n')
    const friends = block('const loadFriends = ')
    const noted = friends.indexOf('\n    const asked = {\n      count: chatReads.asked(dmsData.value),\n'
      + '      activeAt: new Map(dmsData.value.map(d => [d.id, d.lastActiveAt])),\n    }\n')
    expect(noted).toBeGreaterThan(-1)
    expect(noted).toBeLessThan(friends.indexOf('api.getMyDMs()'))
    const groups = block('const loadMyGroups = ')
    expect(groups).toContain('\n  const count = chatReads.asked(groupsData.value)\n'
      + '  const before = groupsData.value.map(g => ({ id: g.id, lastMessageAt: g.lastMessageAt }))\n')
    expect(groups.indexOf('const count = ')).toBeLessThan(groups.indexOf('await getMyGroups()'))
  })

  it('lets only the message list’s answer settle a DM’s count, not a friend row', () => {
    const body = block('const mergeDMs = ')
    expect(body).toContain('\n    if (!asked) continue\n    const looking = lookingAt(\'dm\', next.id)\n'
      + '    cur.unread = (looking ? 0 : asked.count(next.id, cur.unread ?? 0, next.unread ?? 0)) || undefined\n')
    expect(block('const loadFriends = ')).toContain('\n        })), asked)\n')
    expect(count(code, 'mergeDMs(')).toBe(2)
    expect(count(code, '})), asked)')).toBe(1)
  })

  it('merges the group list by mergeGroups, against the rows as they were asked for', () => {
    const body = block('const loadMyGroups = ')
    const noted = body.indexOf('\n  const before = groupsData.value.map(g => ({ id: g.id, lastMessageAt: g.lastMessageAt }))\n')
    expect(noted).toBeGreaterThan(-1)
    expect(noted).toBeLessThan(body.indexOf('await getMyGroups()'))
    expect(body).toContain('\n    groupsData.value = mergeGroups(before, groupsData.value, listed,\n'
      + "      (id, now, server) => lookingAt('group', id) ? 0 : count(id, now, server))\n")
  })

  it('tells the server about a count for the chat on screen, or a reload brings it back', () => {
    expect(block('const mergeDMs = ')).toContain("\n    if (looking && next.unread) readConversation('dm', next.id)\n")
    const groups = block('const loadMyGroups = ')
    const reads = "\n    for (const g of data.groups) if (g.unread && lookingAt('group', g.id)) readConversation('group', g.id)\n"
    expect(groups).toContain(reads)
    // After the rows are in: reading clears the row it finds.
    expect(groups.indexOf(reads)).toBeGreaterThan(groups.indexOf('groupsData.value = mergeGroups('))
  })

  it('keeps a line that landed while the list was on its way', () => {
    expect(block('const mergeDMs = ')).toContain(
      '\n      if (!asked || cur.lastActiveAt === asked.activeAt.get(next.id)) {\n'
      + '        if (next.lastMsg) cur.lastMsg = next.lastMsg\n'
      + '        if (next.lastActiveAt) cur.lastActiveAt = next.lastActiveAt\n      }\n')
  })

  it('takes a group’s last line from the list, and keeps the open group’s header on its new row', () => {
    const body = block('const loadMyGroups = ')
    expect(body).toContain('\n    const listed: Group[] = data.groups.map(g => ({\n      ...toGroup(g),\n'
      + '      lastMsg: previewText({ content: g.lastMessage, summary: g.lastAttachments }),\n      unread: g.unread,\n    }))\n')
    expect(body).toContain('\n    const open = groupsData.value.find(g => g.id === activeGroup.value?.id)\n'
      + '    if (open) activeGroup.value = open\n')
  })
})

describe('the badges of channels and servers', () => {
  it('say "99+" past the cap, as a chat’s does', () => {
    expect(app).toContain(
      '<UnreadBadge class="ri-badge-pos" :count="serverUnreads[srv.id] ?? 0" :cap="BADGE_CAP" ring="var(--bg-floor)" />')
    expect(app).toContain(
      '<UnreadBadge :count="shownUnread(ch)" :cap="BADGE_CAP" :label="`${countLabel(shownUnread(ch))} unread`" />')
  })
})

describe('the server icon’s hover card', () => {
  it('says "99+" as the badge does', () => {
    expect(app).toContain(
      '\n    sub: serverUnreads.value[srv.id]\n      ? `${countLabel(serverUnreads.value[srv.id])} unread`\n')
  })
})

// The template also holds the composer: anything it calls runs on every keystroke.
describe('the servers’ unread totals', () => {
  it('are added up in one computed, which the template and the hover card only read', () => {
    expect(app).toContain('\nconst serverUnreads = computed(() => unreadByServer(channelMuted))\n')
    expect(count(code, 'unreadByServer(')).toBe(1)
    const template = app.slice(app.indexOf('\n<template>'))
    expect(template).not.toContain('serverUnread(')
    expect(template).not.toContain('unreadByServer(')
    // Read before the line that declares it, it would throw only at mount.
    expect(app.indexOf('const serverUnreads = ')).toBeLessThan(app.indexOf('countLabel(serverUnreads.value'))
  })
})

describe('an alert for a channel read on another device', () => {
  it('is cleared once a list is in, so the tray count goes too', () => {
    expect(block('const loadAndReadCounts = ')).toContain(
      '\n  if (answered) {\n    readElsewhere(alertedChannels, channelRows.value, unreadChannels.value).forEach(clearAlert)\n  }\n')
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
