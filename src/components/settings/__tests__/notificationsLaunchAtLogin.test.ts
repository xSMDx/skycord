import { describe, it, expect } from 'vitest'
import source from '../NotificationsPage.vue?raw'

/**
 * The "open at sign-in" switch in the desktop notification card.
 *
 * Read from the source, like the other views that cannot be mounted here.
 */
const LABEL = 'Open Skycord when you sign in to Windows'

describe('the open-at-sign-in switch', () => {
  it("uses the owner's words", () => {
    expect(source.split(LABEL)).toHaveLength(3)
    expect(source.split(
      'Skycord opens by itself after you sign in, so calls and messages reach you without opening it.')).toHaveLength(2)
  })

  it('is hidden unless the shell offers it', () => {
    expect(source).toMatch(/v-if="opensAtLogin !== null"/)
    expect(source).toMatch(/notifications\?\.opensAtLogin/)
    expect(source).toMatch(/try \{ opensAtLogin\.value = await notifications\.opensAtLogin\(\) \} catch/)
  })

  it('sits above the tray switch, in the same card', () => {
    const at = source.indexOf(LABEL)
    const tray = source.indexOf('Keep Skycord running in the tray when closed')
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(tray)
    expect(source.slice(at, tray)).not.toContain('</div>\n  </div>')
  })
})
