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

  // With "Let others see a preview of my screen" off there is no preview to warn
  // about, so the button must not claim one.
  it('with the preview switched off, a voice channel keeps the plain words too', () => {
    expect(shareTip('channel', false, false)).toBe('Share your screen')
    expect(shareTip('channel', true, false)).toBe('Stop sharing')
  })
  it('with the preview on (the default argument), nothing changes', () => {
    expect(shareTip('channel', false, true)).toBe('Share your screen · people who can see this channel see a small preview')
    expect(shareTip('channel', false)).toBe('Share your screen · people who can see this channel see a small preview')
  })
})
