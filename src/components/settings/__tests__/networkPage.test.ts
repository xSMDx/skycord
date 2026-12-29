import { describe, it, expect } from 'vitest'
import source from '../NetworkPage.vue?raw'
import modal from '@/components/modals/SettingsModal.vue?raw'
import bridge from '@/composables/desktopBridge.ts?raw'

/**
 * Settings › Network, in the Windows app only. The choices themselves live in the
 * app's own Network window, so no server's page can read or change them; this
 * page only says what they do and opens that window.
 *
 * Read from the source, like the other views that cannot be mounted here.
 */
describe('Settings › Network', () => {
  it('is offered only where the app has a Network window', () => {
    expect(modal).toMatch(/appBridge\(\)\?\.network \? \[\{ id: 'network', label: 'Network' \}\] : \[\]/)
    expect(modal).toContain("import NetworkPage from '@/components/settings/NetworkPage.vue'")
    expect(modal).toMatch(/page === 'network'[\s\S]{0,80}<NetworkPage \/>/)
  })

  it('the bridge offers an open call and nothing that reads or writes the choices', () => {
    expect(bridge).toMatch(/network\?: \{\s*open\(hints: \{ dark: boolean \}\): Promise<void>\s*\} \| null/)
    expect(bridge).not.toMatch(/network\?: \{[^}]*(save|set|get|state|adapters)/)
  })

  it('opens the window with the theme hint, and only when the app has one', () => {
    expect(source).toMatch(/desktop\?\.network\?\.open\(pickerHints\(\)\)/)
    expect(source).toMatch(/v-if="desktop\?\.network"/)
  })

  it('says what is and is not covered, in plain words', () => {
    const words = source.replace(/\s+/g, ' ')
    expect(words).toContain('the voice and video itself')
    expect(words).toContain('that adapter\'s own DNS first')
    expect(words).toContain('so no server can read or change them')
  })

  it('promises nothing it does not do', () => {
    expect(source).not.toMatch(/all (of )?(your )?traffic|every connection|kill ?switch|anonymous|private/i)
  })
})
