import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import chatApp from '@/views/ChatApp.vue?raw'

/**
 * Signing out swaps the app for the sign-in page without reloading it, so
 * whatever lives in a module is still there for the next account. These are
 * the leftovers of one account's chats; servers, calls, notices and status dots
 * have resets of their own.
 */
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
    for (const call of ['resetAlerts()', 'resetTyping()', 'resetMessages()', 'setAllConvPrefs({})']) expect(teardown).toContain(`\n  ${call}\n`)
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
  ])('writes nothing late: %s', (_, guarded) => { expect(chatApp).toContain(guarded) })

  it('and no pref is written after an await without asking', () => {
    const writes = chatApp.split('\n').filter(l => /await api\.setConvPref/.test(l) || /catch \{.*setConvPrefLocal/.test(l))
    expect(writes).toHaveLength(6)
    for (const line of writes) expect(line).not.toMatch(/(; |catch \{ )setConvPrefLocal/)
  })
})
