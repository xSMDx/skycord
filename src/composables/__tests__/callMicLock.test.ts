import { describe, it, expect } from 'vitest'
import { callMicLock } from '../callMicLock'

const open = { serverMuted: false, audioPermitted: true, pushToTalk: false, mic: 'live' as const }

describe('what shuts a call’s microphone button, on the screen and on the bar', () => {
  it('nothing, ordinarily', () => {
    expect(callMicLock(open)).toBeNull()
    expect(callMicLock({ ...open, mic: 'muted' })).toBeNull()
  })

  it('a server mute, from the flag or from the grant', () => {
    expect(callMicLock({ ...open, serverMuted: true })).toBe('Muted by the server')
    expect(callMicLock({ ...open, audioPermitted: false })).toBe('Muted by the server')
  })

  it('push to talk, where the channel asks for it', () => {
    expect(callMicLock({ ...open, pushToTalk: true })).toBe('This channel uses push to talk')
  })

  it('a page that can have no microphone at all; a refused or busy one can be tried again', () => {
    expect(callMicLock({ ...open, mic: 'insecure' })).toBe('No microphone')
    for (const mic of ['denied', 'missing', 'busy'] as const) expect(callMicLock({ ...open, mic })).toBeNull()
  })
})
