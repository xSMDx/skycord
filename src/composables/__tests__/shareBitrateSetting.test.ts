import { describe, it, expect, beforeEach, vi } from 'vitest'

/** A localStorage that remembers, so "survives a reload" can be a real reload: a fresh import of the module. */
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.resetModules()
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
  } as unknown as Storage
})

const fresh = () => import('../useVoiceSettings')

describe('the browser share bitrate setting', () => {
  it('is Auto until someone chooses one', async () => {
    expect((await fresh()).voiceSettings.shareBitrate).toBe('auto')
  })

  it('offers the same steps as the app’s picker', async () => {
    expect((await fresh()).SHARE_BITRATES).toEqual([1000, 2500, 4000, 6000, 8000, 12000])
  })

  it('survives a reload', async () => {
    ;(await fresh()).setVoiceSettings({ shareBitrate: 4000 })
    vi.resetModules()
    expect((await fresh()).voiceSettings.shareBitrate).toBe(4000)
  })

  it('goes back to Auto when Auto is chosen again', async () => {
    const m = await fresh()
    m.setVoiceSettings({ shareBitrate: 4000 })
    m.setVoiceSettings({ shareBitrate: 'auto' })
    vi.resetModules()
    expect((await fresh()).voiceSettings.shareBitrate).toBe('auto')
  })

  it('reads anything it does not offer as Auto, so a stale or edited value is never a bitrate', async () => {
    for (const bad of [3000, 0, -1, '4000', 'fast', null, {}]) {
      store.set('sykord_voice', JSON.stringify({ shareBitrate: bad }))
      vi.resetModules()
      expect((await fresh()).voiceSettings.shareBitrate, String(bad)).toBe('auto')
    }
  })

  it('is reset with the other voice and video settings', async () => {
    const m = await fresh()
    m.setVoiceSettings({ shareBitrate: 8000 })
    m.resetVoiceSettings()
    expect(m.voiceSettings.shareBitrate).toBe('auto')
  })
})
