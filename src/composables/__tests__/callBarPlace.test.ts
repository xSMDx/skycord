import { describe, it, expect } from 'vitest'
import { callBarBottom, callPlace, barTakesPress } from '../callBarPlace'

describe('how high the call bar rests', () => {
  it('on the tabs on a list, on the composer in a conversation', () => {
    expect(callBarBottom(0, 60, 64)).toBe(60)
    expect(callBarBottom(1, 60, 64)).toBe(64)
  })

  it('in between while the pane is dragged', () => {
    expect(callBarBottom(.5, 60, 100)).toBe(80)
    expect(callBarBottom(.5, 60, 0)).toBe(30)
  })

  it('never past either end', () => {
    expect(callBarBottom(-.3, 60, 100)).toBe(60)
    expect(callBarBottom(1.4, 60, 100)).toBe(100)
  })
})

describe('which of the two stands in for the call', () => {
  it('none when the call screen is up or there is no call', () => {
    expect(callPlace({ shown: false, keyboard: false, onConversation: true })).toBe('none')
    expect(callPlace({ shown: false, keyboard: true, onConversation: true })).toBe('none')
  })

  it('the bar, ordinarily', () => {
    expect(callPlace({ shown: true, keyboard: false, onConversation: false })).toBe('bar')
    expect(callPlace({ shown: true, keyboard: false, onConversation: true })).toBe('bar')
  })

  it('the chip in the header when the keyboard is up in a conversation', () => {
    expect(callPlace({ shown: true, keyboard: true, onConversation: true })).toBe('chip')
  })

  it('neither when the keyboard is up over a list, as for a search', () => {
    expect(callPlace({ shown: true, keyboard: true, onConversation: false })).toBe('none')
  })
})

describe('barTakesPress', () => {
  const rest = { shown: true, keyboard: false, moving: false, left: false }

  it('takes a press only when the bar is there and at rest', () => {
    expect(barTakesPress(rest)).toBe(true)
    // Sliding for the keyboard or into place it passes over the composer, and
    // Leave is where Send is.
    expect(barTakesPress({ ...rest, moving: true })).toBe(false)
    expect(barTakesPress({ ...rest, keyboard: true })).toBe(false)
    expect(barTakesPress({ ...rest, shown: false })).toBe(false)
    expect(barTakesPress({ ...rest, left: true })).toBe(false)
  })
})
