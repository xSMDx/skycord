import { describe, it, expect } from 'vitest'
import { createSnapshotScheduler, snapshotWanted } from '../streamSnapshot'

/**
 * The sharer's preview picture, on a schedule: the first soon after the share
 * starts (so a hover card has something to show), then every twenty seconds.
 * The timers are injected, so every rule is checked without waiting.
 */
const rig = (capture: () => Promise<Blob | null> = async () => new Blob(['x'])) => {
  let next = 1
  const timers = new Map<number, { fn: () => void; ms: number }>()
  const asked: number[] = []
  const uploads: Blob[] = []
  let uploadFails = false
  const sched = createSnapshotScheduler({
    capture,
    upload: async b => { uploads.push(b); if (uploadFails) throw new Error('refused') },
    setTimer: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); asked.push(ms); return id },
    clearTimer: t => { timers.delete(t as number) },
  })
  /** Fire whatever is waiting, then let the capture and the upload finish. */
  const fire = async () => {
    const [id, t] = [...timers.entries()][0] ?? []
    if (id === undefined) throw new Error('no timer waiting')
    timers.delete(id)
    t!.fn()
    await new Promise(r => setTimeout(r, 0))
  }
  return { sched, timers, asked, uploads, fire, failUploads: (v: boolean) => { uploadFails = v } }
}

describe('createSnapshotScheduler', () => {
  it('starts with one timer for the first picture after two seconds, then one every twenty', async () => {
    const r = rig()
    r.sched.start()
    expect(r.asked).toEqual([2000])
    await r.fire()
    expect(r.uploads).toHaveLength(1)
    expect(r.asked).toEqual([2000, 20000])
    await r.fire()
    expect(r.uploads).toHaveLength(2)
    expect(r.asked).toEqual([2000, 20000, 20000])
  })

  it('has one timer waiting at a time, whatever has happened', async () => {
    const r = rig()
    r.sched.start()
    await r.fire()
    expect(r.timers.size).toBe(1)
  })

  it('uploads nothing when there is no frame, and tries again at the next beat', async () => {
    let frames = 0
    const r = rig(async () => (frames++ === 0 ? null : new Blob(['x'])))
    r.sched.start()
    await r.fire()
    expect(r.uploads).toHaveLength(0)
    expect(r.timers.size).toBe(1)
    await r.fire()
    expect(r.uploads).toHaveLength(1)
  })

  it('keeps going when the capture itself throws', async () => {
    let n = 0
    const r = rig(async () => { if (n++ === 0) throw new Error('no frame'); return new Blob(['x']) })
    r.sched.start()
    await r.fire()
    expect(r.uploads).toHaveLength(0)
    expect(r.timers.size).toBe(1)
    await r.fire()
    expect(r.uploads).toHaveLength(1)
  })

  it('keeps the schedule when an upload is refused', async () => {
    const r = rig()
    r.failUploads(true)
    r.sched.start()
    await r.fire()
    expect(r.uploads).toHaveLength(1)
    expect(r.timers.size).toBe(1)
    expect(r.asked).toEqual([2000, 20000])
  })

  it('stops: the timer is cleared and nothing more is sent', async () => {
    const r = rig()
    r.sched.start()
    expect(r.sched.running()).toBe(true)
    r.sched.stop()
    expect(r.sched.running()).toBe(false)
    expect(r.timers.size).toBe(0)
  })

  it('a picture still being taken when it stops is not sent', async () => {
    let release: (b: Blob | null) => void = () => {}
    const r = rig(() => new Promise<Blob | null>(res => { release = res }))
    r.sched.start()
    await r.fire()                       // capture begins and waits
    r.sched.stop()
    release(new Blob(['late']))
    await new Promise(res => setTimeout(res, 0))
    expect(r.uploads).toHaveLength(0)
    expect(r.timers.size).toBe(0)        // and it does not schedule another
  })

  it('a second start does not double the timers', () => {
    const r = rig()
    r.sched.start()
    r.sched.start()
    expect(r.timers.size).toBe(1)
    expect(r.asked).toEqual([2000])
  })

  it('stopping when it never started is fine', () => {
    const r = rig()
    expect(() => r.sched.stop()).not.toThrow()
    expect(r.sched.running()).toBe(false)
  })

  it('can start again after a stop, from the beginning', async () => {
    const r = rig()
    r.sched.start()
    await r.fire()
    r.sched.stop()
    r.sched.start()
    expect(r.asked).toEqual([2000, 20000, 2000])
    expect(r.timers.size).toBe(1)
  })

  it('a picture from before a stop-and-start does not slip through as the new share\'s', async () => {
    let release: (b: Blob | null) => void = () => {}
    const r = rig(() => new Promise<Blob | null>(res => { release = res }))
    r.sched.start()
    await r.fire()
    r.sched.stop()
    r.sched.start()
    release(new Blob(['old']))
    await new Promise(res => setTimeout(res, 0))
    expect(r.uploads).toHaveLength(0)
    expect(r.timers.size).toBe(1)        // only the new share's first timer
  })

  it('honours the beats it is given', () => {
    const asked: number[] = []
    const s = createSnapshotScheduler(
      { capture: async () => null, upload: async () => {}, setTimer: (_f, ms) => { asked.push(ms); return 1 }, clearTimer: () => {} },
      { firstMs: 10, everyMs: 50 },
    )
    s.start()
    expect(asked).toEqual([10])
  })
})

describe('in the app', () => {
  it('useVoice sends pictures only while you share in a voice channel, and stops with the share, the call or the channel', async () => {
    const src = (await import('../useVoice.ts?raw')).default
    // The four conditions are snapshotWanted's (tested above); the watcher reads
    // all four, the switch included, and starts or stops on its answer.
    expect(src).toMatch(/\(\) => \[voice\.connected, voice\.activeKind, media\.localScreenOn, voiceSettings\.sharePreview\] as const/)
    expect(src).toMatch(/if \(snapshotWanted\(\{ connected, kind, sharing, previewOn \}\)\) snapshots\.start\(\)\s*\n\s*else snapshots\.stop\(\)/)
  })

  it('takes the frame from your own screen track and sends it through the api', async () => {
    const src = (await import('../useVoice.ts?raw')).default
    expect(src).toMatch(/getTrackPublication\(Track\.Source\.ScreenShare\)\?\.track\?\.mediaStreamTrack/)
    expect(src).toMatch(/upload: blob => useApi\(\)\.putStreamPreview\(blob\)/)
  })

  it('the api sends raw JPEG bytes, with the token, to the preview route', async () => {
    const src = (await import('../useApi.ts?raw')).default
    expect(src).toMatch(/fetch\('\/voice\/stream-preview', \{\s*method: 'PUT',\s*headers: \{ 'Content-Type': 'image\/jpeg'/)
    expect(src).toMatch(/moveVoiceCall, putStreamPreview,/)
  })
})

/**
 * Who takes preview pictures at all: only while connected to a voice channel,
 * sharing, and with "Let others see a preview of my screen" on.
 */
describe('snapshotWanted', () => {
  const all = { connected: true, kind: 'channel' as const, sharing: true, previewOn: true }
  it('is wanted while sharing in a voice channel with the switch on (today)', () => {
    expect(snapshotWanted(all)).toBe(true)
  })
  it('is never wanted with the switch off, whatever else is true', () => {
    expect(snapshotWanted({ ...all, previewOn: false })).toBe(false)
  })
  it('is not wanted outside a voice channel, when not sharing, or when not connected', () => {
    expect(snapshotWanted({ ...all, kind: 'dm' })).toBe(false)
    expect(snapshotWanted({ ...all, kind: 'group' })).toBe(false)
    expect(snapshotWanted({ ...all, kind: null })).toBe(false)
    expect(snapshotWanted({ ...all, sharing: false })).toBe(false)
    expect(snapshotWanted({ ...all, connected: false })).toBe(false)
  })
})
