import { describe, it, expect } from 'vitest'
import rows from '../VoiceOccupantList.vue?raw'
import faces from '../VoiceAvatarGroup.vue?raw'
import stage from '../CallStage.vue?raw'
import phoneStage from '../phone/PhoneStage.vue?raw'
import phoneSheet from '../phone/PhoneCallSheet.vue?raw'
import bar from '../CallBar.vue?raw'
import chat from '../../../views/ChatApp.vue?raw'

/**
 * A server mute or deafen is red wherever a mute icon is drawn; muting yourself
 * is not (owner, 2026-12-26). The components cannot be mounted here (vitest runs
 * in node), so this reads the source; scripts/voice-silence.e2e.mjs reads the
 * colours in a real browser.
 */
const rule = (src: string, selector: string): string =>
  new RegExp(`${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(src)?.[1] ?? ''

describe('server mute and deafen are red', () => {
  it.each([
    ['the sidebar rows', rows, '.vc-occ-ic.by-server'],
    ['the folded faces', faces, '.vag-state.by-server'],
    ['the call screen, faces', stage, '.s-mute.by-server'],
    ['the call screen, grid', stage, '.g-mute.by-server'],
    ['the phone call screen, one person', phoneStage, '.ps-av-mute.by-server'],
    ['the phone call screen, the row of tiles', phoneStage, '.ps-tile-mute.by-server'],
    ['the phone sheet', phoneSheet, '.pcsh-state.muted.by-server'],
  ])('%s', (_where, src, selector) => {
    expect(rule(src, selector)).toContain('var(--danger)')
  })

  it('draws the face badge above the next face, which overlaps it', () => {
    expect(rule(faces, '.vag-state')).toContain('z-index')
    expect(rule(faces, '.vag-faces')).toContain('isolation: isolate')
  })

  it('leaves a mute of your own out of the red on the phone sheet', () => {
    expect(rule(phoneSheet, '.pcsh-state.muted')).not.toContain('--danger')
  })

  it('takes the server part from its list of restrictions, for the rows and for the call', () => {
    expect(chat).toContain('voiceRestrictionOf(')
    expect(bar).toContain('voiceRestrictionOf(')
  })
})
