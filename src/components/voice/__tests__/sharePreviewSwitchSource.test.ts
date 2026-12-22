/**
 * "Let others see a preview of my screen": how the switch is wired.
 *
 * The behaviour that can be run without a DOM is tested directly
 * (snapshotWanted, isPreviewOff, shareTip, the settings store, and the server's
 * streamPreviewSwitch.test.ts). What remains is wiring that only components
 * can show, pinned from their source as the rest of this folder does: the
 * sharer's app reports the switch and stops taking pictures, the Settings row
 * exists with the agreed words, and the hover card shows a placeholder and asks
 * for no picture while the sharer has it off. A headless browser run covers
 * what these cannot (stacking, real clicks).
 */
import { describe, it, expect } from 'vitest'
import voiceSrc from '@/composables/useVoice.ts?raw'
import settingsSrc from '../VoiceVideoSettings.vue?raw'
import cardSrc from '../LiveStreamCard.vue?raw'
import callBarSrc from '../CallBar.vue?raw'
import panelSrc from '../VoiceConnectedPanel.vue?raw'
import chatSrc from '@/views/ChatApp.vue?raw'

const between = (src: string, from: string, to: string): string => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a + from.length)
  return a < 0 || b < 0 ? '' : src.slice(a, b)
}

describe('the sharer: the app reports the switch and stops taking pictures', () => {
  it('sends it with the voice state, and re-sends when it changes', () => {
    const report = between(voiceSrc, 'const reportVoiceState = () => {', '\n}\n')
    expect(report).toMatch(/preview: voiceSettings\.sharePreview/)
    const watcher = between(voiceSrc, 'watch(\n  () => [voice.connected, voice.localMuted', '{ immediate: true }')
    expect(watcher).toMatch(/voiceSettings\.sharePreview/)
  })

  it('takes pictures only when snapshotWanted says so, with the switch as one of its inputs', () => {
    const w = between(voiceSrc, 'const snapshots = createSnapshotScheduler(', '{ immediate: true },\n)')
    expect(w).toMatch(/media\.localScreenOn, voiceSettings\.sharePreview\] as const/)
    expect(w).toMatch(/\(\[connected, kind, sharing, previewOn\]\) => \{\s*\n\s*if \(snapshotWanted\(\{ connected, kind, sharing, previewOn \}\)\) snapshots\.start\(\)/)
    expect(w).toMatch(/snapshots\.start\(\)/)
    expect(w).toMatch(/snapshots\.stop\(\)/)
  })
})

describe('Settings › Voice & Video', () => {
  it('has the row, in the Screen share section beside the bitrate, with the agreed words', () => {
    expect(settingsSrc).toMatch(/<h2 class="vv-h">Screen share<\/h2>/)
    expect(settingsSrc).toContain('Let others see a preview of my screen')
    expect(settingsSrc).toContain(
      'People who hover you in the voice list see a small still picture of your screen, refreshed about every 20 seconds. '
      + 'Turn this off to share without it. People can still watch your share.')
  })

  it('is a switch bound to the setting, like the other rows', () => {
    expect(settingsSrc).toMatch(/<ToggleSwitch[^>]*:model-value="voiceSettings\.sharePreview"[^>]*@update:model-value="setVoiceSettings\(\{ sharePreview: !voiceSettings\.sharePreview \}\)"/)
  })

  it('sits after the camera and the bitrate, before the reset row, with one heading', () => {
    const at = (s: string) => settingsSrc.indexOf(s)
    expect(at('<h2 class="vv-h">Camera</h2>')).toBeLessThan(at('<h2 class="vv-h">Screen share</h2>'))
    expect(at('<h2 class="vv-h">Screen share</h2>')).toBeLessThan(at('<span class="vv-label">Bitrate</span>'))
    expect(at('<span class="vv-label">Bitrate</span>')).toBeLessThan(at('Let others see a preview of my screen'))
    expect(at('Let others see a preview of my screen')).toBeLessThan(at('Reset all Voice &amp; Video settings'))
    expect(settingsSrc.match(/<h2 class="vv-h">Screen/g)).toHaveLength(1)
  })
})

describe('the Share button tooltip follows the switch', () => {
  it('the call bar and the connected panel pass it on', () => {
    expect(callBarSrc).toMatch(/shareTip\(kind, media\.localScreenOn, voiceSettings\.sharePreview\)/)
    expect(panelSrc).toMatch(/shareTip\(voice\.activeKind, media\.localScreenOn, voiceSettings\.sharePreview\)/)
  })
})

describe('the hover card for a sharer who has it off', () => {
  it('takes a previewOff prop and shows a plain placeholder instead of the picture', () => {
    expect(cardSrc).toMatch(/previewOff: boolean/)
    expect(cardSrc).toContain('Preview is off')
    expect(cardSrc).toMatch(/MonitorOff/)
  })

  it('shows no skeleton while it is off (nothing is loading), and keeps the placeholder\'s own classes', () => {
    const pic = between(cardSrc, '<div class="lsc-pic"', '<div v-if="shown.watchers.length"')
    expect(pic).toMatch(/<Skeleton v-if="shown\.loading && !shown\.previewOff"/)
    expect(pic).toMatch(/class="lsc-none"/)
  })

  it('still shows who is streaming, who is watching, and the Watch button', () => {
    expect(cardSrc).toContain('Streaming now')
    expect(cardSrc).toMatch(/v-if="shown\.watchers\.length" class="lsc-watch"/)
    expect(cardSrc).toMatch(/shown\.watching \? 'Go to stream' : 'Watch stream'/)
  })

  it('ChatApp tells it, and asks for no picture while it is off', () => {
    expect(chatSrc).toMatch(/:preview-off="livePreviewOff"/)
    expect(chatSrc).toMatch(/const livePreviewOff = computed\(\(\) => \{[^}]*isPreviewOff\(voiceStates\.value, t\.channelId, t\.o\.id\)/)
    const open = between(chatSrc, 'const liveCard = createHoverCard<string>({', 'const closeLiveCard')
    expect(open).toMatch(/if \(!isPreviewOff\(voiceStates\.value, t\.channelId, t\.o\.id\)\) previewFetcher\.open\(/)
  })

  it('and follows the switch while the card is open: off stops the fetch, on starts it again', () => {
    const w = between(chatSrc, 'watch(livePreviewOff,', '\n})\n')
    expect(w).toMatch(/previewFetcher\.close\(\)/)
    expect(w).toMatch(/previewFetcher\.open\(/)
  })
})
