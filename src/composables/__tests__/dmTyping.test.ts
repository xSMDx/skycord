import { describe, it, expect } from 'vitest'
import { typingIn } from '../dmTyping'
import chatApp from '@/views/ChatApp.vue?raw'

/**
 * The server says "typing" to you, not to a chat: whoever writes to you, you
 * are told who. Which chat that belongs in is for the app to work out.
 */
describe('who is typing in a direct chat', () => {
  const typing = { sam: { username: 'sam' }, kim: { username: 'kim' } }

  it('is the person it is with', () => {
    expect(typingIn(typing, 'sam')).toBe('sam')
  })

  it('is not somebody else who is typing to you', () => {
    expect(typingIn({ kim: { username: 'kim' } }, 'sam')).toBeNull()
  })

  it('is nobody once they have stopped', () => {
    expect(typingIn({}, 'sam')).toBeNull()
  })

  // ChatApp cannot be mounted in these tests, so this reads its source.
  it('is what the open chat shows', () => {
    const at = chatApp.indexOf('const currentTypers = computed(')
    expect(at).toBeGreaterThan(-1)
    const body = chatApp.slice(at, chatApp.indexOf('\n})', at))
    expect(body).toContain('typingIn(typingUsers.value, activeDM.value.id)')
    expect(body).not.toContain('Object.entries(typingUsers.value)')
  })
})
