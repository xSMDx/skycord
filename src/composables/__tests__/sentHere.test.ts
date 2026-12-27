/**
 * What was sent from this device. Each case loads the module again, because it
 * remembers ids and sends that are under way.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

let sentFromHere: typeof import('../sentHere').sentFromHere
let wasSentHere: typeof import('../sentHere').wasSentHere
let resetSentHere: typeof import('../sentHere').resetSentHere

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  ;({ sentFromHere, wasSentHere, resetSentHere } = await import('../sentHere'))
})
afterEach(() => vi.useRealTimers())

const sent = (id: string) => Promise.resolve({ message: { _id: id } })
const never = () => new Promise<{ message: { _id: string } }>(() => {})
const later = (id: string, ms: number) =>
  new Promise<{ message: { _id: string } }>(done => setTimeout(() => done({ message: { _id: id } }), ms))
/** The answer so far, without waiting for it. */
const watch = (p: Promise<boolean>) => {
  const seen: boolean[] = []
  p.then(v => seen.push(v))
  return seen
}

describe('sentHere', () => {
  it('hands the same promise back', () => {
    const p = sent('m1')
    expect(sentFromHere(p)).toBe(p)
  })

  it('knows a message at once after its send returned', async () => {
    await sentFromHere(sent('m1'))
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('knows a message when the question comes before the send returns', async () => {
    sentFromHere(later('m1', 50))
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(49)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says no at once when nothing is being sent', async () => {
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says no after 5 seconds when a send never returns', async () => {
    sentFromHere(never())
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(4999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits as long as it is told', async () => {
    sentFromHere(never())
    const seen = watch(wasSentHere('m1', 100))
    await vi.advanceTimersByTimeAsync(100)
    expect(seen).toEqual([false])
  })

  it('still recognises a later message when an earlier send never returns', async () => {
    sentFromHere(never())
    sentFromHere(later('other', 10))
    sentFromHere(later('m2', 50))
    const seen = watch(wasSentHere('m2'))
    await vi.advanceTimersByTimeAsync(50)
    expect(seen).toEqual([true])
    const again = watch(wasSentHere('m2'))
    await vi.advanceTimersByTimeAsync(0)
    expect(again).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says no as soon as the last send has returned', async () => {
    sentFromHere(later('other', 50))
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(50)
    expect(seen).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves a rejected send rejecting for the caller, and waits no longer for it', async () => {
    const failed = sentFromHere(Promise.reject(new Error('no')))
    await expect(failed).rejects.toThrow('no')
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([false])
  })

  it('learns nothing from a send that was refused', async () => {
    await sentFromHere(Promise.resolve({ ok: false, error: 'Not connected' }))
    await sentFromHere(Promise.resolve(null))
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([false])
  })

  it('knows an edit before it returns', async () => {
    sentFromHere(new Promise(() => {}), 'm1')
    const seen = watch(wasSentHere('m1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([true])
  })

  it('wakes a question that was waiting when the edit of that message starts', async () => {
    sentFromHere(never())
    const seen = watch(wasSentHere('m1'))
    sentFromHere(new Promise(() => {}), 'm1')
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual([true])
  })

  describe('signing out', () => {
    it('forgets what was sent', async () => {
      await sentFromHere(sent('m1'))
      resetSentHere()
      expect(await wasSentHere('m1')).toBe(false)
    })

    it('says no at once to a question that was waiting', async () => {
      void sentFromHere(never())
      const seen = watch(wasSentHere('m1'))
      await vi.advanceTimersByTimeAsync(100)
      expect(seen).toEqual([])
      resetSentHere()
      await vi.advanceTimersByTimeAsync(0)
      expect(seen).toEqual([false])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('leaves a send that never returned behind: the next account does not wait for it', async () => {
      void sentFromHere(never())
      resetSentHere()
      const seen = watch(wasSentHere('m2'))
      await vi.advanceTimersByTimeAsync(0)
      expect(seen).toEqual([false])
    })

    it('learns nothing from an old send that returns later, nor counts it as one of the new', async () => {
      const old = sentFromHere(later('m1', 100))
      resetSentHere()
      void sentFromHere(later('m2', 200))
      const seen = watch(wasSentHere('m2'))
      await vi.advanceTimersByTimeAsync(150)
      await old
      expect(seen).toEqual([])
      await vi.advanceTimersByTimeAsync(100)
      expect(seen).toEqual([true])
      expect(await wasSentHere('m1')).toBe(false)
    })
  })

  it('keeps only the newest 100', async () => {
    for (let i = 0; i <= 100; i++) await sentFromHere(sent(`m${i}`))
    expect(await wasSentHere('m0')).toBe(false)
    expect(await wasSentHere('m1')).toBe(true)
    expect(await wasSentHere('m100')).toBe(true)
  })
})
