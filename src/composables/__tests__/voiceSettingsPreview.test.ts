import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * "Let others see a preview of my screen": a per-device Voice & Video setting,
 * on by default, saved with the rest of them in localStorage. A reload is a
 * fresh import of the module over what was saved.
 */
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.resetModules()
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
  } as unknown as Storage
})
const fresh = async () => (await import('../useVoiceSettings'))

describe('sharePreview', () => {
  it('is on by default, so nothing changes until someone turns it off', async () => {
    const { voiceSettings } = await fresh()
    expect(voiceSettings.sharePreview).toBe(true)
  })

  it('is saved when it is turned off, and still off after a reload', async () => {
    const first = await fresh()
    first.setVoiceSettings({ sharePreview: false })
    expect(JSON.parse(store.get('sykord_voice') ?? '{}').sharePreview).toBe(false)

    vi.resetModules()
    const reloaded = await fresh()
    expect(reloaded.voiceSettings.sharePreview).toBe(false)
  })

  it('settings saved before this switch existed read as on', async () => {
    store.set('sykord_voice', JSON.stringify({ screenAudio: false, inputVolume: 80 }))
    const { voiceSettings } = await fresh()
    expect(voiceSettings.sharePreview).toBe(true)
    expect(voiceSettings.screenAudio).toBe(false)      // the rest of what was saved is untouched
  })

  it('"Reset all Voice & Video settings" turns it back on', async () => {
    const m = await fresh()
    m.setVoiceSettings({ sharePreview: false })
    m.resetVoiceSettings()
    expect(m.voiceSettings.sharePreview).toBe(true)
  })
})
