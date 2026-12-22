import { describe, it, expect } from 'vitest'
import { heldHeight } from '../callFlyoutHold'
import callFlyout from '../CallFlyout.vue?raw'
import musicFlyout from '../MusicFlyout.vue?raw'
import card from '../../music/MusicChannelCard.vue?raw'

/** While a search has the call panel, the panel keeps one height, so its field does not move as results change. */
const at = { hold: true, dir: 'up' as const, anchorTop: 736, cap: 496, gap: 12, edge: 8 }

describe('the height a held panel takes', () => {
  it('is its cap, when it sits above its anchor', () => {
    expect(heldHeight(at)).toBe(496)
  })
  it('is its own when nothing asks to hold it', () => {
    expect(heldHeight({ ...at, hold: false })).toBeNull()
  })
  it('is its own when it opens downward', () => {
    expect(heldHeight({ ...at, dir: 'down' })).toBeNull()
  })
  it('is its own when the cap does not fit above the anchor', () => {
    expect(heldHeight({ ...at, anchorTop: 515 })).toBeNull()
    expect(heldHeight({ ...at, anchorTop: 516 })).toBe(496)
  })
  it('is its own when no cap is set', () => {
    expect(heldHeight({ ...at, cap: NaN })).toBeNull()
  })
})

describe('who asks for the hold', () => {
  it('the card says when a search has it, and lets go as it leaves', () => {
    expect(card).toMatch(/searching: \[on: boolean\]/)
    expect(card).toMatch(/watch\(searching, on => emit\('searching', on\)\)/)
    expect(card).toMatch(/onBeforeUnmount\(\(\) => emit\('searching', false\)\)/)
  })
  it('the music panel passes it on only while a card is open', () => {
    expect(musicFlyout).toMatch(/:hold="openId !== null && searching"/)
    expect(musicFlyout).toMatch(/@searching="searching = \$event"/)
  })
  it('the panel applies it where it places itself, and again when it changes', () => {
    expect(callFlyout).toMatch(/hold\?: boolean/)
    expect(callFlyout).toMatch(/p\.style\.height = /)
    expect(callFlyout).toMatch(/watch\(\(\) => props\.hold, \(\) => \{ void place\(\) \}, \{ flush: 'post' \}\)/)
    // No new glide: only opacity and transform move on this panel.
    expect(callFlyout).not.toMatch(/transition:[^;}]*height/)
  })
})
