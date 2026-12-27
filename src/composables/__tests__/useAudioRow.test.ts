import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { useAudioRow, formatTime } from '../useAudioRow'

/** A stand-in for Audio that records what was done to it, in order. */
class FakeAudio {
  static made: FakeAudio[] = []
  log: string[] = []
  paused = true
  duration = NaN
  currentTime = 0
  rejectWith: ((e: unknown) => void) | null = null
  private on = new Map<string, Set<() => void>>()
  constructor() { FakeAudio.made.push(this) }
  set preload(v: string) { this.log.push(`preload=${v}`) }
  set src(v: string) { this.log.push(`src=${v}`) }
  addEventListener(t: string, f: () => void) { (this.on.get(t) ?? this.on.set(t, new Set()).get(t)!).add(f) }
  removeEventListener(t: string, f: () => void) { this.on.get(t)?.delete(f) }
  emit(t: string) { this.on.get(t)?.forEach(f => f()) }
  play() { this.paused = false; this.log.push('play'); return new Promise<void>((_, no) => { this.rejectWith = no }) }
  pause() { this.paused = true; this.log.push('pause') }
  removeAttribute(n: string) { this.log.push(`remove ${n}`) }
  load() { this.log.push('load'); this.emit('error') }
}

const scopes: ReturnType<typeof effectScope>[] = []
const make = (url: string | null = '/api/attachments/a/song.mp3') => {
  const scope = effectScope()
  scopes.push(scope)
  return { scope, player: scope.run(() => useAudioRow(() => url))! }
}
const tick = () => new Promise(r => setTimeout(r, 0))

beforeEach(() => { FakeAudio.made = []; vi.stubGlobal('Audio', FakeAudio) })
afterEach(() => { scopes.splice(0).forEach(s => s.stop()); vi.unstubAllGlobals() })

describe('useAudioRow', () => {
  it('loads nothing before the first press, and turns preload off before the address', () => {
    const { player } = make()
    expect(FakeAudio.made).toHaveLength(0)
    expect(player.state.value).toBe('idle')
    player.toggle()
    expect(FakeAudio.made).toHaveLength(1)
    expect(FakeAudio.made[0].log).toEqual(['preload=none', 'src=/api/attachments/a/song.mp3', 'play'])
    expect(player.state.value).toBe('loading')
  })

  it('does nothing without an address', () => {
    const { player } = make(null)
    player.toggle()
    expect(FakeAudio.made).toHaveLength(0)
    expect(player.state.value).toBe('idle')
  })

  it('plays, pauses and keeps the same Audio', () => {
    const { player } = make()
    player.toggle()
    FakeAudio.made[0].emit('playing')
    expect(player.state.value).toBe('playing')
    player.toggle()
    expect(player.state.value).toBe('paused')
    player.toggle()
    expect(FakeAudio.made).toHaveLength(1)
  })

  it('pauses the other row when one starts, even while it is still loading', async () => {
    const a = make(), b = make('/b.mp3')
    a.player.toggle()
    b.player.toggle()
    FakeAudio.made[0].rejectWith!(Object.assign(new Error('stopped'), { name: 'AbortError' }))
    await tick()
    expect(FakeAudio.made[0].paused).toBe(true)
    expect(a.player.state.value).toBe('paused')
    expect(b.player.state.value).toBe('loading')
  })

  it('is not put back to paused by the rejection of an earlier press', async () => {
    const { player } = make()
    player.toggle()
    const first = FakeAudio.made[0].rejectWith!
    player.toggle()
    player.toggle()
    first(Object.assign(new Error('stopped'), { name: 'AbortError' }))
    await tick()
    expect(player.state.value).toBe('loading')
  })

  it('becomes failed when the file cannot play, and stays so', async () => {
    const { player } = make()
    player.toggle()
    FakeAudio.made[0].emit('error')
    expect(player.state.value).toBe('failed')
    player.toggle()
    expect(FakeAudio.made).toHaveLength(1)
    const other = make()
    other.player.toggle()
    FakeAudio.made[1].rejectWith!(Object.assign(new Error('no'), { name: 'NotSupportedError' }))
    await tick()
    expect(other.player.state.value).toBe('failed')
  })

  it('follows the time and length, and ignores a length that is not a number', () => {
    const { player } = make()
    player.toggle()
    const a = FakeAudio.made[0]
    a.duration = Infinity
    a.emit('durationchange')
    expect(player.length.value).toBe(0)
    player.seek(10)
    expect(a.currentTime).toBe(0)
    a.duration = 195
    a.emit('durationchange')
    a.currentTime = 42
    a.emit('timeupdate')
    expect([player.at.value, player.length.value]).toEqual([42, 195])
    player.seek(500)
    expect([a.currentTime, player.at.value]).toEqual([195, 195])
    player.seek(-1)
    expect(a.currentTime).toBe(0)
  })

  it('goes back to the start when it ends', () => {
    const { player } = make()
    player.toggle()
    const a = FakeAudio.made[0]
    a.currentTime = 30
    a.paused = true
    a.emit('ended')
    expect([player.state.value, player.at.value, a.currentTime]).toEqual(['paused', 0, 0])
  })

  it('stops downloading when the row goes away', () => {
    const { scope, player } = make()
    player.toggle()
    scope.stop()
    expect(FakeAudio.made[0].log.slice(-3)).toEqual(['pause', 'remove src', 'load'])
    expect(player.state.value).not.toBe('failed')
    player.toggle()
    expect(FakeAudio.made).toHaveLength(1)
  })

  it('writes times as minutes, and hours only when there are some', () => {
    expect([formatTime(0), formatTime(42.9), formatTime(195), formatTime(3723), formatTime(NaN)])
      .toEqual(['0:00', '0:42', '3:15', '1:02:03', '0:00'])
  })
})
