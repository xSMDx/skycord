import { describe, it, expect } from 'vitest'
import { shareOptions, pickerHints } from '../shareOptions'

describe('shareOptions', () => {
  it('Gaming: 720p at 60 fps, told to keep the motion', () => {
    const { capture, publish } = shareOptions({ kind: 'window', resolution: 720, frameRate: 60, audio: false })
    expect(capture.resolution).toEqual({ width: 1280, height: 720, frameRate: 60 })
    expect(capture.contentHint).toBe('motion')
    expect(publish.screenShareEncoding).toEqual({ maxBitrate: 4_000_000, maxFramerate: 60 })
    expect(publish.simulcast).toBe(false)
    expect(publish.degradationPreference).toBe('maintain-resolution')
  })

  it('Screenshare: no size cap at 15 fps, told to keep the detail', () => {
    const { capture, publish } = shareOptions({ kind: 'screen', resolution: 'source', frameRate: 15, audio: false })
    expect(capture.resolution).toBeUndefined()
    expect(capture.video).toEqual({ frameRate: 15 })
    expect(capture.contentHint).toBe('detail')
    expect(publish.screenShareEncoding).toEqual({ maxBitrate: 4_800_000, maxFramerate: 15 })
  })

  it('sends the frame rate chosen, not LiveKit’s 15 fps default for 1080p', () => {
    expect(shareOptions({ kind: 'screen', resolution: 1080, frameRate: 60, audio: false }).publish.screenShareEncoding?.maxFramerate).toBe(60)
  })

  it('asks for audio only when it was chosen', () => {
    expect(shareOptions({ kind: 'screen', resolution: 1080, frameRate: 30, audio: true }).capture.audio).toBe(true)
    expect(shareOptions({ kind: 'screen', resolution: 1080, frameRate: 30, audio: false }).capture.audio).toBe(false)
  })

  it('treats values it does not know as 30 fps with no size cap, rather than failing the share', () => {
    const { capture, publish } = shareOptions({ kind: 'screen', resolution: 'huge' as never, frameRate: 144, audio: false })
    expect(capture.video).toEqual({ frameRate: 30 })
    expect(publish.screenShareEncoding).toEqual({ maxBitrate: 8_000_000, maxFramerate: 30 })
  })
})

describe('pickerHints', () => {
  const root = (theme?: string) => ({ dataset: theme ? { theme } : {} }) as HTMLElement

  it('opens the picker light only in a light theme', () => {
    expect(pickerHints(root('light')).dark).toBe(false)
    expect(pickerHints(root('light-dim')).dark).toBe(false)
  })

  it('opens it dark in the default, the dark variants and the studio themes', () => {
    for (const t of [undefined, 'midnight', 'amoled', 'discord']) expect(pickerHints(root(t)).dark, String(t)).toBe(true)
  })
})

describe('the share that stopped going blurry', () => {
  it('calls a 30 fps share detail, not motion — motion is what scaled the picture down', () => {
    expect(shareOptions({ kind: 'screen', resolution: 1080, frameRate: 30, audio: false }).capture.contentHint).toBe('detail')
  })

  it('keeps motion for the 60 fps case, which is only ever a game', () => {
    expect(shareOptions({ kind: 'window', resolution: 720, frameRate: 60, audio: false }).capture.contentHint).toBe('motion')
  })

  it('publishes one layer, so no viewer can be served a smaller one', () => {
    for (const frameRate of [15, 30, 60] as const) {
      const { publish } = shareOptions({ kind: 'screen', resolution: 1080, frameRate, audio: false })
      expect(publish.simulcast).toBe(false)
      expect(publish.degradationPreference).toBe('maintain-resolution')
    }
  })
})

describe('shareOptions: which sound goes out, and from where', () => {
  const screen = { kind: 'screen' as const, resolution: 1080 as const, frameRate: 30, audio: true }
  const window = { kind: 'window' as const, resolution: 1080 as const, frameRate: 30, audio: true, pid: 913 }

  it('lets LiveKit capture the sound of a whole screen', () => {
    expect(shareOptions(screen).capture.audio).toBe(true)
  })

  it('asks Chromium to leave this app out of a screen share’s sound', () => {
    const capture = shareOptions(screen).capture as { restrictOwnAudio?: boolean }
    expect(capture.restrictOwnAudio).toBe(true)
  })

  it('never lets LiveKit capture a window’s sound: that track is built here', () => {
    expect(shareOptions(window).capture.audio).toBe(false)
  })

  it('does not ask for the restriction when no screen sound was wanted', () => {
    const capture = shareOptions({ ...screen, audio: false }).capture as { restrictOwnAudio?: boolean }
    expect(capture.restrictOwnAudio).toBeUndefined()
  })
})

describe('shareOptions: bitrate', () => {
  /** What Auto has always sent, written out so a change to the table shows up here. */
  const TODAY: Array<[number | 'source', number, number]> = [
    [720, 15, 1_500_000], [720, 30, 2_500_000], [720, 60, 4_000_000],
    [1080, 15, 3_000_000], [1080, 30, 5_000_000], [1080, 60, 8_000_000],
    [1440, 15, 4_800_000], [1440, 30, 8_000_000], [1440, 60, 12_800_000],
    ['source', 15, 4_800_000], ['source', 30, 8_000_000], ['source', 60, 12_800_000],
  ]
  const choice = (resolution: number | 'source', frameRate: number, bitrate?: unknown) =>
    ({ kind: 'screen' as const, resolution, frameRate, audio: false, ...(bitrate === undefined ? {} : { bitrate }) }) as never

  it('Auto is exactly what was sent before, whether the field is missing, "auto" or null', () => {
    for (const [res, fps, bps] of TODAY) {
      const expected = {
        screenShareEncoding: { maxBitrate: bps, maxFramerate: fps },
        simulcast: false,
        degradationPreference: 'maintain-resolution',
      }
      for (const b of [undefined, 'auto', null]) {
        const r = shareOptions(choice(res, fps, b))
        expect(r.publish, `${res}p${fps} ${String(b)}`).toEqual(expected)
        expect(r.raisedTo).toBeUndefined()
      }
    }
  })

  it('a chosen step becomes the encoding’s ceiling, and nothing else about it moves', () => {
    const { publish, capture } = shareOptions(choice(1080, 30, 8000))
    expect(publish.screenShareEncoding).toEqual({ maxBitrate: 8_000_000, maxFramerate: 30 })
    expect(publish.simulcast).toBe(false)
    expect(publish.degradationPreference).toBe('maintain-resolution')
    expect(capture.resolution).toEqual({ width: 1920, height: 1080, frameRate: 30 })
  })

  it('lower than Auto and higher than Auto are both honoured', () => {
    expect(shareOptions(choice(720, 60, 2500)).publish.screenShareEncoding?.maxBitrate).toBe(2_500_000)
    expect(shareOptions(choice(720, 15, 12000)).publish.screenShareEncoding?.maxBitrate).toBe(12_000_000)
  })

  it('raises a step that cannot hold the picture to the least that can, and says so', () => {
    const r = shareOptions(choice(1080, 60, 1000))
    expect(r.publish.screenShareEncoding).toEqual({ maxBitrate: 2_400_000, maxFramerate: 60 })
    expect(r.raisedTo).toBe(2_400_000)
  })

  it('does not call a step "raised" when it was already enough', () => {
    expect(shareOptions(choice(1080, 15, 1000)).raisedTo).toBeUndefined()
  })

  it('takes a value it does not know for Auto, rather than failing the share', () => {
    for (const bad of ['fast', 0, -5, NaN, Infinity, {}]) {
      expect(shareOptions(choice(1080, 30, bad)).publish.screenShareEncoding, String(bad))
        .toEqual({ maxBitrate: 5_000_000, maxFramerate: 30 })
    }
  })
})
