import { describe, it, expect } from 'vitest'
import { nextHighlightAction } from '../useSharedHighlight'

// The shared highlight is one surface that glides to whichever item the
// pointer is over (owner-approved on M-02, O-04, N-09, K-04). Its decisions
// are pure so they can be tested here; the composable only carries them out.
describe('nextHighlightAction', () => {
  it('ignores touch pointers', () => {
    expect(nextHighlightAction({ shown: false }, { type: 'enter', pointerType: 'touch' })).toBe('ignore')
    expect(nextHighlightAction({ shown: true }, { type: 'leave', pointerType: 'touch' })).toBe('ignore')
  })

  it('first item jumps and fades in', () => {
    expect(nextHighlightAction({ shown: false }, { type: 'enter', pointerType: 'mouse' })).toBe('jump-fade-in')
  })

  it('later items spring to their place', () => {
    expect(nextHighlightAction({ shown: true }, { type: 'enter', pointerType: 'mouse' })).toBe('spring')
    expect(nextHighlightAction({ shown: true }, { type: 'enter', pointerType: 'pen' })).toBe('spring')
  })

  it('leaving waits exitDelay then fades', () => {
    expect(nextHighlightAction({ shown: true }, { type: 'leave', pointerType: 'mouse' })).toBe('schedule-fade-out')
    expect(nextHighlightAction({ shown: false }, { type: 'leave', pointerType: 'mouse' })).toBe('ignore')
  })
})
