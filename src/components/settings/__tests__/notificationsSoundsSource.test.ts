import { describe, it, expect } from 'vitest'
import source from '../NotificationsPage.vue?raw'

/**
 * Settings › Notifications › Sounds › "In calls": the three call sounds, each
 * with its own switch and a Preview, between the ring and "Disable all".
 * Read from the source, like the other pages that cannot be mounted here.
 */
const callRows = (() => {
  const from = source.indexOf('In calls')
  const to = source.indexOf('Disable all notification sounds</span>')
  return from >= 0 && to > from ? source.slice(from, to) : ''
})()

const rows = callRows.split('<div class="st-field nt-pair"').slice(1)

describe('the call sounds in Settings', () => {
  it('has an "In calls" sub-heading inside the Sounds card, before "Disable all"', () => {
    expect(source).toMatch(/<h3 class="nt-sub">In calls<\/h3>/)
    expect(source.indexOf('<h2 class="st-section">Sounds</h2>')).toBeLessThan(source.indexOf('In calls'))
    expect(source.indexOf('In calls')).toBeLessThan(source.indexOf('Disable all notification sounds</span>'))
    expect(source.indexOf('In calls')).toBeGreaterThan(source.indexOf('Incoming call</span>'))
  })

  it('is three rows, in the words the owner approved', () => {
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('Someone starts sharing their screen')
    expect(rows[0]).toContain('When someone in your call starts a screen share.')
    expect(rows[1]).toContain('Someone starts watching your stream')
    expect(rows[1]).toContain('Only while you share.')
    expect(rows[2]).toContain("Messages in your call's chat")
    expect(rows[2]).toContain("Even while it's on screen. Not while you're deafened.")
  })

  it('binds each switch to its own preference', () => {
    expect(rows[0]).toMatch(/:model-value="notificationPrefs\.shareSound"[\s\S]*?@update:model-value="flip\('shareSound'\)"/)
    expect(rows[1]).toMatch(/:model-value="notificationPrefs\.watchSound"[\s\S]*?@update:model-value="flip\('watchSound'\)"/)
    expect(rows[2]).toMatch(/:model-value="notificationPrefs\.callChatSound"[\s\S]*?@update:model-value="flip\('callChatSound'\)"/)
  })

  it('previews each with its own sound, so Preview is heard even deafened', () => {
    expect(rows[0]).toMatch(/@click="soundShareStartOnce"/)
    expect(rows[1]).toMatch(/@click="soundStreamWatcherOnce"/)
    expect(rows[2]).toMatch(/@click="soundMessage"/)
    expect(source).toMatch(/import \{[^}]*soundShareStartOnce[^}]*soundStreamWatcherOnce[^}]*\} from '@\/composables\/useSounds'/)
  })

  it('goes inert, switch and Preview, while every sound is off', () => {
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row).toMatch(/:class="\{ 'nt-off': notificationPrefs\.allSoundsOff \}"/)
      expect(row).toMatch(/<button type="button" class="st-btn st-btn--sm" :disabled="notificationPrefs\.allSoundsOff"/)
      expect(row).toMatch(/:disabled="notificationPrefs\.allSoundsOff"\s*\n\s*@update:model-value/)
    }
  })

  it('gives each switch a label a screen reader can say', () => {
    expect(rows[0]).toMatch(/label="Screen share started sound"/)
    expect(rows[1]).toMatch(/label="Someone watching your stream sound"/)
    expect(rows[2]).toMatch(/label="Call chat message sound"/)
  })
})
