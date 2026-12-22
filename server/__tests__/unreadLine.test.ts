import { describe, it, expect } from 'vitest'
import { readLine, mayBeUnread, inBatches, UNREAD_CAP } from '../utils/unread'

const t = (n: number) => new Date(1_700_000_000_000 + n * 1000)

describe('readLine: the moment after which a conversation\'s messages are unread', () => {
  it('is the conversation\'s own marker once there is one', () => {
    const marks = new Map([['c1', t(50)]])
    expect(+readLine(marks, t(10), 'c1')).toBe(+t(50))
  })

  it('is the person\'s baseline when the conversation has never been marked', () => {
    // A missing marker must never mean "everything ever sent is unread": that
    // would put 99+ on every existing account the day this ships.
    expect(+readLine(new Map(), t(10), 'c1')).toBe(+t(10))
  })

  it('never goes before the baseline, even for an older marker', () => {
    const marks = new Map([['c1', t(5)]])
    expect(+readLine(marks, t(10), 'c1')).toBe(+t(10))
  })
})

describe('mayBeUnread: skip the count when nothing newer than the line exists', () => {
  it('is true only when the newest message is after the line', () => {
    expect(mayBeUnread(t(11), t(10))).toBe(true)
    expect(mayBeUnread(t(10), t(10))).toBe(false)
    expect(mayBeUnread(t(9), t(10))).toBe(false)
    expect(mayBeUnread(null, t(10))).toBe(false)
    expect(mayBeUnread(undefined, t(10))).toBe(false)
  })
})

describe('inBatches: bounded parallelism for the per-conversation counts', () => {
  it('runs every item, in order of result, never more than the batch size at once', async () => {
    let live = 0, peak = 0
    const out = await inBatches([1, 2, 3, 4, 5, 6, 7], 3, async n => {
      live++; peak = Math.max(peak, live)
      await new Promise(r => setTimeout(r, 2))
      live--
      return n * 10
    })
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70])
    expect(peak).toBeLessThanOrEqual(3)
  })
})

describe('the cap', () => {
  it('is 100, so a badge can say 99+', () => { expect(UNREAD_CAP).toBe(100) })
})
