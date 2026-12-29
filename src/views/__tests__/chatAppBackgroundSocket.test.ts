import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * The page's own socket in the Android background, as ChatApp wires it.
 *
 * The decisions and the timing are tested in backgroundSocket.test.ts and the
 * strip's silence in useSocket.rest.test.ts. What is left is wiring inside a
 * view that cannot be mounted here, so it is read from the source, as
 * chatAppFromApp.test.ts does.
 */
const between = (start: string, end: string): string => {
  const from = source.indexOf(start)
  expect(from, `"${start}" is in ChatApp.vue`).toBeGreaterThan(-1)
  const to = source.indexOf(end, from + start.length)
  expect(to, `"${end}" follows it`).toBeGreaterThan(from)
  return source.slice(from, to)
}

describe('resting the socket in the background', () => {
  const wiring = between('const backgroundSocket = ', 'onBeforeUnmount(() => backgroundSocket.stop())')

  it('is told the platform, so Windows and a browser never rest', () => {
    expect(wiring).toContain('platform: appBridge()?.platform')
  })

  it('rests with useSocket.rest (the strip stays quiet), not disconnect', () => {
    expect(wiring).toContain('rest: socketRest')
    expect(wiring).not.toContain('rest: socketDisconnect')
  })

  it('counts connecting and the join from the app as being in a call', () => {
    expect(wiring).toContain('voice.connected || voice.connecting || joiningFromApp.value !== null')
  })

  it('syncs on every change, synchronously, so an answer from the app has its socket for the first emit', () => {
    expect(wiring).toMatch(/watch\(\[backgrounded, socketNeededForCall\][\s\S]*flush: 'sync'/)
  })
})

/**
 * The open conversation after any lost connection, a rest or not: nothing
 * replays what the socket missed.
 */
describe('topping up the open conversation', () => {
  const app = source.replace(/\r\n/g, '\n')
  const watcher = () => between('let lostConnection', "}, { flush: 'sync' })").replace(/\r\n/g, '\n')

  it('notes only that there was a drop, so a first connect catches nothing up', () => {
    expect(watcher()).toContain('\nwatch(socketConnected, up => {\n  if (!up) { lostConnection = true; return }\n'
      + '  if (!lostConnection) return\n  lostConnection = false\n')
    expect(app).toContain('\nlet lostConnection = false\n')
  })

  it('tops up the conversation on screen, if its window reaches the present, at once', () => {
    expect(watcher()).toContain('\n  const c = activeConv.value\n'
      + '  // A window back in history pages for itself and has its own "Jump to present".\n'
      + '  if (!c || !windowOf(c.kind, c.id).live) return\n'
      + '  void catchUpConversation(c, catchUpAnchors(getMsgList(), authUser.value?.id))\n')
  })

  it('works out where from inside the connect itself, before another message can land', () => {
    // A queued watcher would also miss a drop that is over before it runs.
    expect(app).toContain("catchUpAnchors(getMsgList(), authUser.value?.id))\n}, { flush: 'sync' })\n")
  })

  it('asks through catchUp: never after sign-out, and the list read again as it merges', () => {
    const body = between('const catchUpConversation = ', 'const jumpToPresent = ').replace(/\r\n/g, '\n')
    expect(body).toContain('catchUp(anchors, {\n  onScreen: () => !unmounted && sameConv(c),\n  loading: () => history.loading.value,\n')
    expect(body).toContain('\n  has: id => getMsgList().some(m => m.dbId === id),\n'
      + '  live: () => windowOf(c.kind, c.id).live,\n')
    expect(body).toContain('const page = await fetchHistory(c, { after })')
    expect(body).toContain('setWindow(c.kind, c.id, mergeCaughtUp(getMsgList(), page.messages),')
    expect(body).toContain('\n  jumpToPresent,\n')
  })

  it('sits with the rest of what a connect asks for', () => {
    const lists = app.indexOf('const connectCatchUp = ')
    const open = app.indexOf('let lostConnection')
    expect(lists).toBeGreaterThan(-1)
    expect(open).toBeGreaterThan(lists)
    expect(open - lists).toBeLessThan(1200)
  })

  it('leaves nothing for waking to remember: a rest drops the connection too', () => {
    expect(between('wake: () => {', 'socketConnect()')).not.toMatch(/catchUp(Conversation|Anchors)|lostConnection/)
  })
})

/**
 * What the page believes about calls after its socket has been away.
 *
 * `call:state` only says what changed, and the server's connect-time catch-up
 * skips an empty room, so a call that ended while the socket rested was never
 * heard to end: it stayed in `activeCalls` and rang on return (Accept joined an
 * empty room). The answer is to forget the calls before the new socket exists,
 * since the catch-up names every room still occupied.
 */
describe('calls after a rest', () => {
  const wake = between('wake: () => {', 'socketConnect()')

  it('forgets every call before the new socket exists', () => {
    expect(wake).toContain('forgetCallsForWake()')
    // ...and the helper is what clears them, through the one reset that also
    // empties the voice states and room attribution.
    const helper = between('const forgetCallsForWake', 'wake: () => {')
    expect(helper).toContain('resetCalls()')
  })

  it('leaves the calls alone when I am in one, though the socket never rests then', () => {
    expect(wake).toMatch(/if \(!voice\.connected && !voice\.connecting\) forgetCallsForWake\(\)/)
  })

  it('keeps the declined and left marks while the catch-up lands, then prunes them', () => {
    // Forgetting the calls would otherwise prune every mark at once (the watch
    // on activeCalls drops a mark whose room is gone), and the catch-up would
    // ring a call that was declined or left minutes ago and is still going.
    const prune = between('const pruneCallMarks', 'watch(activeCalls')
    expect(prune).toContain('dismissedCallRooms')
    expect(prune).toContain('engagedCallRooms')
    expect(prune).toContain('modalAckedRooms')
    expect(source).toMatch(/watch\(activeCalls, cur => \{\s*if \(callsRelearning === null\) pruneCallMarks\(cur\)/)
    const helper = between('const forgetCallsForWake', 'wake: () => {')
    expect(helper).toMatch(/setTimeout\(\(\) => \{[^}]*callsRelearning = null[^}]*pruneCallMarks\(activeCalls\.value\)/)
  })

  it('drops the timer with the view', () => {
    expect(source).toMatch(/onBeforeUnmount\(\(\) => \{ if \(callsRelearning !== null\) clearTimeout\(callsRelearning\) \}\)/)
  })
})
