import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * On a phone the chat you went back from stays the open one, but its call bar
 * is not on screen: a call there has to ring like any other.
 *
 * Read from the source, like the other ChatApp tests.
 */
describe('a call in a chat you went back from on a phone', () => {
  it('rings: the open chat is skipped only while its pane shows', () => {
    expect(source).toContain('\n    if (room === openRoom && inView()) continue\n')
  })

  it('is not marked as seen until its pane shows, and is once it does', () => {
    const seen = source.slice(source.indexOf('watch([currentCall, activeCalls, inView], () => {\n'))
    expect(seen.length).toBeLessThan(source.length)
    expect(seen.slice(0, 200)).toContain('\n  if (!c || !inView()) return\n')
  })

  it('asks for the window in front, and on a phone for the conversation pane', () => {
    expect(source).toContain('const inView = (): boolean => appFocused.value && (!isMobile.value || mobileNav.onConversation.value)\n')
    // A watcher reads its sources as it is made.
    const declared = source.indexOf('const inView = ')
    expect(declared).toBeLessThan(source.indexOf('const incomingCall = '))
    expect(declared).toBeLessThan(source.indexOf('watch([currentCall, activeCalls, '))
  })
})
