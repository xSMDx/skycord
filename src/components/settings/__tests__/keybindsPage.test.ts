/**
 * Settings › Keybinds. Read from the source, like the other views that cannot
 * be mounted here; the recording itself is tested in keybindEditor.test.ts.
 */
import { describe, it, expect } from 'vitest'
import source from '../KeybindsPage.vue?raw'
import modal from '../../modals/SettingsModal.vue?raw'
import shortcuts from '@/composables/useShortcuts.ts?raw'

describe('the keybinds page', () => {
  it('is what Settings shows, in place of the fixed list', () => {
    expect(modal).toMatch(/<template v-else-if="page === 'keybinds'">\s*<KeybindsPage \/>\s*<\/template>/)
    expect(modal).not.toContain('KEYBINDS')
    expect(modal).not.toContain('not built yet')
  })

  it('records through the editor, and lets go of it when it leaves', () => {
    expect(source).toContain('createKeybindEditor(window)')
    expect(source).toMatch(/onBeforeUnmount\(editor\.dispose\)/)
    expect(source).toMatch(/onMounted\(loadKeybinds\)/)
  })

  it('prompts, names its buttons for their action, and offers to clear', () => {
    expect(source).toContain('Press a key or a mouse side button. Esc cancels.')
    expect(source).toContain('`Record a keybind for ${a.label}`')
    expect(source).toContain('`Change the keybind for ${a.label}`')
    expect(source).toContain('`Clear the keybind for ${a.label}`')
    expect(source).toContain('`Cancel recording for ${a.label}`')
    expect(source).toContain('Not set')
  })

  it('says why a key cannot be used, out loud', () => {
    expect(source).toMatch(/v-if="errors\[a\.id\]"[^>]*role="alert"/)
    expect(source).toContain('problem(a.id)')
    // The warning is announced too: its region is there before the words are.
    expect(source).toMatch(/<div role="status">\s*<p v-if="!errors\[a\.id\]/)
  })

  it('offers a mouse button only where one can be used', () => {
    expect(source).toContain("keybindView.mouse ? 'Press a key or a mouse side button. Esc cancels.' : 'Press a key. Esc cancels.'")
    expect(source).toContain('set them again there')
  })

  it('says where the keys work, for each way Skycord runs', () => {
    expect(source).toContain('in the background, minimised or in the tray, and in games')
    expect(source).toContain('runs as administrator')
    expect(source).toContain('still goes Back or Forward in other apps')
    expect(source).toContain('Other programs stop receiving that key')
    expect(source).toContain('Update the desktop app')
    expect(source).toContain('only while this tab is focused')
  })

  it('still lists the built-in shortcuts, and they say where they live', () => {
    for (const label of ['Quick switcher', 'Toggle mute', 'Toggle deafen', 'Previous channel', 'Next channel', 'Close what is open']) {
      expect(source).toContain(`'${label}'`)
    }
    expect(shortcuts).toContain('BUILT_IN in KeybindsPage.vue')
  })
})
