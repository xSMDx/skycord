import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import chatAppSource from '@/views/ChatApp.vue?raw'

/**
 * Signing out swaps the app for the sign-in page without reloading it, so
 * whatever lives in a module is still there for the next account. These are
 * the leftovers of one account's chats; servers, calls, notices and status dots
 * have resets of their own.
 */
const chatApp = chatAppSource.replace(/\r/g, '')
type Handler = (...a: any[]) => void
const sockets: { fire: (ev: string, ...a: any[]) => void }[] = []
vi.mock('socket.io-client', () => ({
  io: () => {
    const handlers: Record<string, Handler[]> = {}
    const s = {
      io: { on() { return this }, removeAllListeners() { return this } },
      on(ev: string, fn: Handler) { (handlers[ev] ||= []).push(fn); return s },
      emit: () => s, connect: () => s, removeAllListeners: () => s, disconnect: () => s,
      fire: (ev: string, ...a: any[]) => { (handlers[ev] ?? []).forEach(h => h(...a)) },
    }
    sockets.push(s)
    return s
  },
  Socket: class {},
}))
// Only its cap on stored messages is read, and it pulls in the theme code.
vi.mock('../usePerformance', () => ({ perf: { messagesPerConversation: Infinity, keepConversations: Infinity } }))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {} }))
const { badge } = vi.hoisted(() => ({ badge: [] as number[] }))
vi.mock('../notificationSinks', () => ({
  pickSink: () => ({ kind: 'desktop', onWindowFocus: () => {}, unread: (n: number) => { badge.push(n) } }),
  deliver: () => {},
}))

const { alertedChannels, noteAlert, resetAlerts } = await import('../useNotifications')
const { useSocket, resetTyping } = await import('../useSocket')
const { useMessages, resetMessages } = await import('../useMessages')

describe('what one account leaves behind for the next', () => {
  it('no channel alerts, and no number on the tray while nobody is signed in', () => {
    noteAlert('c1')
    badge.length = 0
    resetAlerts()
    expect([...alertedChannels]).toEqual([])
    expect(badge).toEqual([0])
  })

  describe('typing', () => {
    beforeEach(() => { vi.useFakeTimers(); useSocket().connect() })
    afterEach(() => { useSocket().disconnect(); vi.useRealTimers() })
    const starts = () => sockets[sockets.length - 1].fire('typing:start', { userId: 'sam', username: 'sam' })

    it('nobody typing', () => {
      starts()
      expect(Object.keys(useSocket().typingUsers.value)).toEqual(['sam'])
      resetTyping()
      expect(useSocket().typingUsers.value).toEqual({})
    })

    it('and no old timer that ends somebody typing to the next account early', () => {
      starts()
      resetTyping()
      vi.advanceTimersByTime(3000)
      starts()
      vi.advanceTimersByTime(1500)
      expect(Object.keys(useSocket().typingUsers.value)).toEqual(['sam'])
    })
  })

  it('no messages, and no place in a history', () => {
    const m = useMessages()
    const msg = { id: 1, dbId: 'm1' } as any
    m.setWindow('dm', 'sam', [msg], { hasOlder: true, hasNewer: true })
    m.initGroup('g1', [msg])
    m.initChannel('c1', [msg])
    resetMessages()
    expect(m.getDMMessages('sam')).toEqual([])
    expect(m.getGroupMessages('g1')).toEqual([])
    expect(m.getChannelMessages('c1')).toEqual([])
    expect(m.windowOf('dm', 'sam')).toEqual({ hasOlder: false, live: true, awayCount: 0 })
  })

  // ChatApp cannot be mounted in these tests, so this reads its source. It goes
  // away on every way out of an account: Log out, and a session that ended.
  it('all of it cleared where the servers are', () => {
    const at = chatApp.indexOf('  resetServers()\n')
    expect(at).toBeGreaterThan(-1)
    const teardown = chatApp.slice(chatApp.lastIndexOf('onBeforeUnmount(', at), chatApp.indexOf('\n})', at))
    for (const call of ['resetAlerts()', 'resetTyping()', 'resetMessages()', 'setAllConvPrefs({})', 'resetPreviewAsks()', 'mobileNav.selectTab(\'chats\')']) expect(teardown).toContain(`\n  ${call}\n`)
  })
  it('and no server is loaded for the Voice tab after it', () => {
    expect(chatApp).toContain('\nonBeforeUnmount(() => names.stop())\n')
  })
  it('and every guard of ChatApp armed by the same teardown', () => {
    expect(chatApp).toContain('\nonBeforeUnmount(() => { unmounted = true })\n')
  })
  // History and the server stores refuse a late answer themselves
  // (lateAnswers.test.ts); these writes are ChatApp's own.
  it.each([
    ['the pins and mutes', 'if (!unmounted) setAllConvPrefs(cp.prefs || {})'],
    ['a saved notification setting', 'if (!unmounted) setConvPrefLocal(id, r.pref)'],
    ['a saved pin or mute', 'if (!unmounted) setConvPrefLocal(convId, r.pref)'],
    ['a refused write put back', 'if (!unmounted) setConvPrefLocal(convId, prev)'],
    ['a channel message that was being sent', 'if (!unmounted) pushChannelMessage(cid,'],
    ['the page around a message jumped to', 'if (unmounted || !sameConv(c)) return\n    setWindow('],
    ['an older page', 'if (!unmounted && sameConv(c) && getMsgList()'],
    ['a newer page', 'if (!unmounted && sameConv(c) && [...getMsgList()]'],
    ['a channel send that failed', '} catch (e: any) {\n      if (unmounted) return\n      newMessage.value = text'],
    ['a catch-up page', 'catchUp(anchors, {\n  onScreen: () => !unmounted && sameConv(c),'],
    ['a voice restriction', 'if (unmounted) return\n    applyVoiceRestriction(sid, target.id,'],
    ['a status set over the socket', 'if (!unmounted && authUser.value) updateUser('],
    ['a status asked for over HTTP instead', 'status: s } as any); return }\n  if (unmounted) return\n'],
    ['the server check after a reconnect', 'const list = (await api.getMyServers()).servers\n  if (asked !== noticeAccount()) return\n'],
    ['a server that could not be opened', "} catch (e) {\n    if (unmounted) return\n    console.error('[openServer]', e)"],
    ['a server that did open', 'if (left.pop) mobileNav.backToList()\n    return\n  }\n  if (unmounted) return\n'],
    ['the view following a tab', 'if (unmounted || !isMobile.value || mobileNav.onConversation.value || pop.leaving()) return\n'],
    ['the stage of a call returned to', 'const showStage = () => { if (!unmounted) viewVoiceChannel(vc.id) }'],
    ['a server that was left', "await api.leaveServerApi(sid, authUser.value?.id || '')\n        if (unmounted) return\n"],
    ['a server joined from Discover', 'await loadServers()\n    if (unmounted) return\n'],
    ['a call joined from the music library', 'try { await loadServerDetail(serverId) } catch { /* reported below */ }\n      if (unmounted || !stillWanted()) return\n'],
    ['a call started from a menu', 'if (!unmounted && !callActiveHere.value) await toggleCall()'],
    ['a notification for a server not loaded yet', '/* named generically below */ }\n        if (unmounted) return\n'],
    ['a channel opened by name', 'await openServer(home.srv)\n  if (unmounted) return false\n'],
    ['a call joined from the music library, after entering its server', 'await openServer(srv)\n        if (unmounted || !stillWanted()) return\n        // Looked up again'],
    ['a call joined through an invite', 'await onServerCreated(server.id)\n    if (unmounted || !stillWanted()) return\n'],
    ['a conversation opened for a caller that waited', 'Promise<boolean> => {\n  if (unmounted) return false\n'],
    ['no toast that it is gone', 'if (!opened && !opts.quiet && !locked && !unmounted) showToast('],
    ['a channel navigated to', 'if (ch && !unmounted) await selectChannel(ch)'],
    ['a channel that was moved', 'if (!unmounted) upsertChannel(channel)\n  } catch (e: any) {\n    console.error(\'[doMoveChannel]\''],
    ['the order after a dragged channel', 'if (movedCategory) await moveChannel(sid, cid, category)\n    if (unmounted) return\n'],
    ['a start-up still loading', 'await loadMyGroups()\n  if (unmounted) return\n  booted.value = true'],
  ])('writes nothing late: %s', (_, guarded) => { expect(chatApp).toContain(guarded) })

  it('no channel or category folded in without asking', () => {
    for (const fold of ['upsertChannel(channel)', 'upsertCategory(category)']) {
      const lines = chatApp.split('\n').filter(l => l.includes(fold))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(line.trim()).toBe(`if (!unmounted) ${fold}`)
    }
  })

  describe('a message on its way out', () => {
    const send = chatApp.slice(chatApp.indexOf('const doSend = async'), chatApp.indexOf('// ── Accept friend request'))

    it('is not sent, and the tray not emptied, after going back to the present', () => {
      const guard = send.indexOf('await jumpToPresent()\n  if (unmounted) return\n')
      expect(guard).toBeGreaterThan(-1)
      expect(guard).toBeLessThan(send.indexOf('tray.take('))
    })

    it('is not started by a caller that waited past the sign-out', () => {
      expect(send).toContain('const doSend = async () => {\n  if (unmounted) return\n')
    })

    it('is not handed to the wire once the app is gone', () => {
      expect(send.match(/scrollToBottom\(\)\n    if \(unmounted\) return\n\n    try \{/g)).toHaveLength(2)
    })

    it('stamps and marks nothing in the store once the app is gone', () => {
      expect(send.match(/if \(unmounted\) return\n        if \(!ack\.ok\)/g)).toHaveLength(2)
      expect(send.match(/if \(unmounted\) return\n        const msgs = /g)).toHaveLength(2)
      expect(send.match(/\} catch \(e\) \{\n      if \(unmounted\) return\n/g)).toHaveLength(2)
    })
  })

  it('and no pref is written after an await without asking', () => {
    const writes = chatApp.split('\n').filter(l => /await api\.setConvPref/.test(l) || /catch \{.*setConvPrefLocal/.test(l))
    expect(writes).toHaveLength(6)
    for (const line of writes) expect(line).not.toMatch(/(; |catch \{ )setConvPrefLocal/)
  })
})
