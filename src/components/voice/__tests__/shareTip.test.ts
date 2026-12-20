import { describe, it, expect } from 'vitest'
import { shareTip } from '../shareTip'

describe('shareTip: what the Share button says', () => {
  it('in a voice channel it says that people who can see the channel see a small preview', () => {
    expect(shareTip('channel', false)).toBe('Share your screen · people who can see this channel see a small preview')
  })

  it('DM and group calls keep the plain words: only the people in the call see anything there', () => {
    expect(shareTip('dm', false)).toBe('Share your screen')
    expect(shareTip('group', false)).toBe('Share your screen')
  })

  it('says Stop sharing while you share, in every kind of call, with no privacy line', () => {
    for (const kind of ['channel', 'dm', 'group'] as const) expect(shareTip(kind, true)).toBe('Stop sharing')
  })

  it('with no call kind yet (connecting) it does not promise anything about previews', () => {
    expect(shareTip(null, false)).toBe('Share your screen')
    expect(shareTip(undefined, false)).toBe('Share your screen')
  })
})
