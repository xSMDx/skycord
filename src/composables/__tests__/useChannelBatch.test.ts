import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { music, setMusicTarget, onMusicState, onMusicError, type MusicChannelView } from '../useMusic'
import { queueToChannel, QUEUE_ANSWER_MS } from '../useChannelBatch'

const emit = vi.fn()
vi.mock('../useSocket', () => ({ getSocket: () => ({ emit }) }))

// Entry ids are claimed for the whole session, so each test uses its own.
let n = 0
const fresh = (): string => `e${++n}`
const entry = (id: string, ref: string, kind: 'library' | 'catalog' = 'library') =>
  ({ id, kind, ref, title: ref, artist: null, durationSec: 60, addedBy: 'me' })
const channel = (queue: ReturnType<typeof entry>[]): MusicChannelView =>
  ({ id: 'ch', name: 'Chill', now: null, queue, queued: queue.length, listeners: [], previous: false, createdBy: 'me', shuffle: false, loop: 'off', fairOrder: true, control: 'listeners', vote: null, lastChange: null } as unknown as MusicChannelView)
const show = (queue: ReturnType<typeof entry>[]): void => onMusicState({ channels: [channel(queue)] } as never)

beforeEach(() => {
  vi.useFakeTimers()
  emit.mockClear()
  music.channels = []; music.error = ''; music.errorChannelId = null
  setMusicTarget(null)
  setMusicTarget({ conversationId: 'c1', kind: 'channel' })
  show([])
})
afterEach(() => { vi.useRealTimers() })

describe('queueToChannel', () => {
  it('sends the song to the end of the channel the way a click does, and says ok once the channel shows it', async () => {
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    expect(emit).toHaveBeenCalledWith('music:queue', expect.objectContaining({ channelId: 'ch', trackId: 't1', at: 'end' }))
    show([entry(fresh(), 't1')])
    await expect(p).resolves.toMatchObject({ ok: true })
  })

  it('says where the song went: its place in Up next, or null when it went straight to now', async () => {
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't2' }, want: { ref: 't2', kind: 'library' }, me: 'me' })
    show([entry(fresh(), 'x'), entry(fresh(), 't2')])
    await expect(p).resolves.toMatchObject({ ok: true, position: 2 })
    const q = queueToChannel({ channelId: 'ch', source: { trackId: 't3' }, want: { ref: 't3', kind: 'library' }, me: 'me' })
    onMusicState({ channels: [{ ...channel([]), now: { ...entry(fresh(), 't3'), startedAt: 0 } }] } as never)
    await expect(q).resolves.toMatchObject({ ok: true, position: null })
  })

  it('a song that takes over from Autoplay has landed, and Autoplay\'s own copy of it has not', async () => {
    const auto = (id: string, ref: string) => ({ ...entry(id, ref), addedBy: null, startedAt: 0 })
    const playing = auto(fresh(), 'a1')
    onMusicState({ channels: [{ ...channel([]), now: playing }] } as never)
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't4' }, want: { ref: 't4', kind: 'library' }, me: 'me' })
    let settled = false
    void p.then(() => { settled = true })
    onMusicState({ channels: [{ ...channel([auto(fresh(), 't4') as never]), now: playing }] } as never)
    await Promise.resolve()
    expect(settled).toBe(false)
    onMusicState({ channels: [{ ...channel([]), now: { ...entry(fresh(), 't4'), startedAt: 0 } }] } as never)
    await expect(p).resolves.toMatchObject({ ok: true, position: null })
  })

  it('answers with the refusal\'s own reason, and clears the error it was waiting on', async () => {
    music.error = 'an old refusal'
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    // The old one is not this send's answer.
    expect(music.error).toBe('')
    onMusicError({ reason: 'You have 10 songs waiting in Chill.', channelId: 'ch' })
    await expect(p).resolves.toEqual({ ok: false, reason: 'You have 10 songs waiting in Chill.' })
  })

  it('a refusal about another channel is not its answer', async () => {
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    onMusicError({ reason: 'Elsewhere', channelId: 'other' })
    show([entry(fresh(), 't1')])
    await expect(p).resolves.toMatchObject({ ok: true })
  })

  it('does not take an entry another send already claimed (the same song twice in a batch)', async () => {
    const first = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    const e1 = fresh()
    show([entry(e1, 't1')])
    await first
    const second = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    let settled = false
    void second.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    show([entry(e1, 't1'), entry(fresh(), 't1')])
    await expect(second).resolves.toMatchObject({ ok: true })
  })

  it('with no answer in time, stops the run with a reason rather than waiting forever', async () => {
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    vi.advanceTimersByTime(QUEUE_ANSWER_MS + 1)
    await expect(p).resolves.toEqual({ ok: false, reason: 'The channel did not answer.' })
  })

  it('a channel that is gone ends the wait', async () => {
    const p = queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me' })
    onMusicState({ channels: [] } as never)
    await expect(p).resolves.toEqual({ ok: false, reason: 'That music channel is gone.' })
  })

  it('calls onSend just before it sends, for whoever owns the refusal', () => {
    const order: string[] = []
    emit.mockImplementationOnce(() => { order.push('emit') })
    void queueToChannel({ channelId: 'ch', source: { trackId: 't1' }, want: { ref: 't1', kind: 'library' }, me: 'me', onSend: () => order.push('onSend') })
    expect(order).toEqual(['onSend', 'emit'])
  })
})
