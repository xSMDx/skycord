import { describe, expect, it } from 'vitest'
import { endsMyCall, videoWasTaken } from '../voiceEviction'

const me = { id: 'me', kind: 'channel', convId: 'c1', joiningId: null }

describe('endsMyCall', () => {
  it('is true for the channel this app is in', () => {
    expect(endsMyCall({ userId: 'me', channelId: 'c1' }, me)).toBe(true)
  })

  // The channel may already be gone from the sidebar by now: the call is what
  // counts, not the list.
  it('asks only the call, not what is in the sidebar', () => {
    expect(endsMyCall({ userId: 'me', channelId: 'c1' }, { ...me })).toBe(true)
  })

  it('leaves other calls and other people alone', () => {
    expect(endsMyCall({ userId: 'you', channelId: 'c1' }, me)).toBe(false)
    expect(endsMyCall({ userId: 'me', channelId: 'c2' }, me)).toBe(false)
    expect(endsMyCall({ userId: 'me', channelId: 'c1' }, { ...me, kind: 'group' })).toBe(false)
    expect(endsMyCall({ userId: 'me', channelId: 'c1' }, { id: 'me', kind: null, convId: null, joiningId: null })).toBe(false)
  })

  // On a first join nothing is "active" yet, and the join must still be called off.
  it('is true for a channel still being joined', () => {
    const joining = { id: 'me', kind: null, convId: null, joiningId: 'c1' }
    expect(endsMyCall({ userId: 'me', channelId: 'c1' }, joining)).toBe(true)
    expect(endsMyCall({ userId: 'me', channelId: 'c2' }, joining)).toBe(false)
    expect(endsMyCall({ userId: 'you', channelId: 'c1' }, joining)).toBe(false)
  })
})

describe('videoWasTaken', () => {
  it('is true only when video was allowed and no longer is', () => {
    expect(videoWasTaken(true, false)).toBe(true)
    expect(videoWasTaken(false, false)).toBe(false)
    expect(videoWasTaken(false, true)).toBe(false)
    expect(videoWasTaken(true, true)).toBe(false)
  })
})
