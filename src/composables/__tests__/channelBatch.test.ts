import { describe, it, expect } from 'vitest'
import { runChannelBatch, channelBatchText, type Settled } from '../channelBatch'

const yes: Settled = { ok: true }
const no = (reason: string): Settled => ({ ok: false, reason })

describe('runChannelBatch', () => {
  it('sends one at a time, in order, and waits for each answer before the next', async () => {
    const log: string[] = []
    const out = await runChannelBatch(['a', 'b', 'c'], async x => {
      log.push(`send ${x}`)
      await Promise.resolve()
      log.push(`answer ${x}`)
      return yes
    })
    expect(log).toEqual(['send a', 'answer a', 'send b', 'answer b', 'send c', 'answer c'])
    expect(out).toEqual({ sent: ['a', 'b', 'c'], left: [], reason: null })
  })

  it('stops at the first refusal: the refused one and everything after it are left, and its reason is kept', async () => {
    const seen: string[] = []
    const out = await runChannelBatch(['a', 'b', 'c', 'd'], async x => {
      seen.push(x)
      return x === 'c' ? no('You have 10 songs waiting in Chill.') : yes
    })
    expect(seen).toEqual(['a', 'b', 'c'])
    expect(out).toEqual({ sent: ['a', 'b'], left: ['c', 'd'], reason: 'You have 10 songs waiting in Chill.' })
  })

  it('a stop request lets the song in hand finish and sends no more', async () => {
    const stop = new AbortController()
    const out = await runChannelBatch(['a', 'b', 'c'], async x => {
      if (x === 'a') stop.abort()
      return yes
    }, { signal: stop.signal })
    expect(out).toEqual({ sent: ['a'], left: ['b', 'c'], reason: null })
  })

  it('reports each song as it goes through, so the bar can count', async () => {
    const counts: number[] = []
    await runChannelBatch(['a', 'b'], async () => yes, { onSent: n => counts.push(n) })
    expect(counts).toEqual([1, 2])
  })

  it('with nothing to send, does nothing', async () => {
    let called = false
    const out = await runChannelBatch([], async () => { called = true; return yes })
    expect(called).toBe(false)
    expect(out).toEqual({ sent: [], left: [], reason: null })
  })
})

describe('channelBatchText', () => {
  it('says one sentence when everything went', () => {
    expect(channelBatchText({ sent: 3, total: 3, channel: 'Chill', reason: null })).toBe('Added 3 songs to Chill')
    expect(channelBatchText({ sent: 1, total: 1, channel: 'Chill', reason: null })).toBe('Added 1 song to Chill')
  })
  it('says how far it got and why it stopped, and that the rest stay picked', () => {
    expect(channelBatchText({ sent: 2, total: 5, channel: 'Chill', reason: 'That queue is full — 50 tracks at most.' }))
      .toBe('Added 2 of 5 to Chill. That queue is full — 50 tracks at most. 3 not added — still selected.')
  })
  it('without a reason (stopped by hand) still says what is left', () => {
    expect(channelBatchText({ sent: 1, total: 3, channel: 'Chill', reason: null }))
      .toBe('Added 1 of 3 to Chill. 2 not added — still selected.')
  })
  it('when nothing went, says so with the reason', () => {
    expect(channelBatchText({ sent: 0, total: 2, channel: 'Chill', reason: 'You are doing that too fast. Give it a moment.' }))
      .toBe('Added 0 of 2 to Chill. You are doing that too fast. Give it a moment. 2 not added — still selected.')
  })
})
