import { describe, it, expect } from 'vitest'
import { parseChoice, readRemembered, rememberedAfter, pageAnswer, BITRATES, PRESETS, DEFAULT_QUALITY } from '../shareQuality'

const shown = new Map([
  ['screen:1:0', 'Entire screen'],
  ['window:42:0', 'Notepad'],
])

describe('parseChoice', () => {
  it('accepts a shown screen with its quality and audio', () => {
    expect(parseChoice({ sourceId: 'screen:1:0', resolution: 1080, frameRate: 30, audio: true, hidePreview: true }, shown)).toEqual({
      sourceId: 'screen:1:0', name: 'Entire screen', kind: 'screen', resolution: 1080, frameRate: 30, bitrate: 'auto', audio: true, pid: null, hidePreview: true,
    })
  })

  it('refuses a source the picker never showed', () => {
    expect(parseChoice({ sourceId: 'window:99:0', resolution: 720, frameRate: 30 }, shown)).toBeNull()
  })

  it('refuses anything that is not an object with a string id', () => {
    for (const bad of [null, undefined, 'screen:1:0', 7, { sourceId: 5 }]) expect(parseChoice(bad, shown)).toBeNull()
  })

  it('carries audio with a window now that one app can be captured', () => {
    expect(parseChoice({ sourceId: 'window:42:0', resolution: 720, frameRate: 30, audio: true, pid: 913 }, shown))
      .toMatchObject({ kind: 'window', audio: true, pid: 913 })
  })

  it('ignores a pid that is not a positive integer', () => {
    for (const bad of [0, -1, 1.5, '913', null, undefined]) {
      expect(parseChoice({ sourceId: 'window:42:0', resolution: 720, frameRate: 30, audio: true, pid: bad }, shown)?.pid).toBeNull()
    }
  })

  it('never carries a pid for a whole screen: there is no single app to capture', () => {
    expect(parseChoice({ sourceId: 'screen:1:0', resolution: 720, frameRate: 30, audio: true, pid: 913 }, shown)?.pid).toBeNull()
  })

  it('falls back to the default quality for values it does not offer', () => {
    const c = parseChoice({ sourceId: 'screen:1:0', resolution: 4320, frameRate: 5 }, shown)
    expect([c?.resolution, c?.frameRate]).toEqual([DEFAULT_QUALITY.resolution, DEFAULT_QUALITY.frameRate])
  })

  it('keeps "source" as a resolution', () => {
    expect(parseChoice({ sourceId: 'screen:1:0', resolution: 'source', frameRate: 15 }, shown)?.resolution).toBe('source')
  })
})

describe('readRemembered', () => {
  it('reads back a saved choice', () => {
    expect(readRemembered({ resolution: 1440, frameRate: 60, windowAudio: true, screenAudio: false, hidePreview: true }))
      .toEqual({ resolution: 1440, frameRate: 60, bitrate: 'auto', windowAudio: true, screenAudio: false, hidePreview: true })
  })

  it('splits an older single audio flag across both kinds', () => {
    expect(readRemembered({ resolution: 1080, frameRate: 30, audio: true }))
      .toMatchObject({ windowAudio: true, screenAudio: true })
  })

  it('defaults to sound for a window and silence for a screen', () => {
    expect(readRemembered({})).toMatchObject({ windowAudio: true, screenAudio: false })
    expect(readRemembered(undefined)).toMatchObject({ windowAudio: true, screenAudio: false })
  })

  it('prefers the split flags over the old one when both are present', () => {
    expect(readRemembered({ audio: true, windowAudio: false, screenAudio: false }))
      .toMatchObject({ windowAudio: false, screenAudio: false })
  })

  it('gives the default quality for nonsense', () => {
    expect(readRemembered({ resolution: 'huge', frameRate: -1, audio: 'yes' }))
      .toEqual({ ...DEFAULT_QUALITY, bitrate: 'auto', windowAudio: true, screenAudio: false, hidePreview: false })
  })
})

describe('PRESETS', () => {
  it('uses only values the picker offers', () => {
    for (const p of Object.values(PRESETS)) {
      expect(parseChoice({ sourceId: 'screen:1:0', ...p }, shown)).toMatchObject(p)
    }
  })
})

describe('bitrate', () => {
  const screen = { sourceId: 'screen:1:0', resolution: 1080, frameRate: 30, audio: false }

  it('offers a short list of steps, in kbps', () => {
    expect(BITRATES).toEqual([1000, 2500, 4000, 6000, 8000, 12000])
  })

  it('carries a chosen step through the picker’s answer', () => {
    expect(parseChoice({ ...screen, bitrate: 4000 }, shown)?.bitrate).toBe(4000)
  })

  it('treats a missing or unoffered bitrate as Auto, never as a number', () => {
    for (const bad of [undefined, null, 'auto', 0, -1, 3000, '4000', 1e9, NaN]) {
      expect(parseChoice({ ...screen, bitrate: bad }, shown)?.bitrate, String(bad)).toBe('auto')
    }
  })

  it('reads a saved bitrate back, and Auto from a store written before there was one', () => {
    expect(readRemembered({ resolution: 1080, frameRate: 30, bitrate: 6000 }).bitrate).toBe(6000)
    expect(readRemembered({ resolution: 1080, frameRate: 30 }).bitrate).toBe('auto')
    expect(readRemembered({ bitrate: 'lots' }).bitrate).toBe('auto')
    expect(readRemembered(undefined).bitrate).toBe('auto')
  })

  describe('what the app keeps', () => {
    const last = readRemembered({ resolution: 720, frameRate: 60, bitrate: 2500 })
    const choice = parseChoice({ ...screen, bitrate: 8000 }, shown)!

    it('survives a reload: written as JSON, read back, the same step', () => {
      const saved = rememberedAfter(choice, { quality: true, audio: true, bitrate: true }, last)
      expect(readRemembered(JSON.parse(JSON.stringify(saved))).bitrate).toBe(8000)
    })

    it('keeps Auto as a choice too: going back to Auto forgets the number', () => {
      const auto = parseChoice({ ...screen, bitrate: 'auto' }, shown)!
      const saved = rememberedAfter(auto, { quality: true, audio: true, bitrate: true }, last)
      expect(readRemembered(JSON.parse(JSON.stringify(saved))).bitrate).toBe('auto')
    })

    it('leaves it alone when the picker did not show the row', () => {
      expect(rememberedAfter(choice, { quality: true, audio: true, bitrate: false }, last).bitrate).toBe(2500)
      expect(rememberedAfter(choice, { quality: false, audio: true, bitrate: true }, last).bitrate).toBe(2500)
    })

    it('still keeps resolution and frame rate as before', () => {
      expect(rememberedAfter(choice, { quality: true, audio: true, bitrate: true }, last))
        .toMatchObject({ resolution: 1080, frameRate: 30 })
    })
  })

  it('reaches the web page in the answer to pickShare', () => {
    const choice = parseChoice({ ...screen, bitrate: 6000 }, shown)!
    expect(pageAnswer(choice, false)).toEqual({
      kind: 'screen', resolution: 1080, frameRate: 30, bitrate: 6000, audio: false, pid: null, hidePreview: false,
    })
  })
})
