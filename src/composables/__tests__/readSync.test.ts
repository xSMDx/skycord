import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createReadSync } from '../readSync'
import { createSeenIds } from '../seenIds'

describe('createReadSync: telling the server what has been read', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('now() sends at once, for the conversation just opened', () => {
    const send = vi.fn(async () => {})
    createReadSync(send).now('dm', 'u1')
    expect(send).toHaveBeenCalledExactlyOnceWith('dm', 'u1')
  })

  it('soon() waits, so a burst of messages while you read is one request', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('group', 'g1'); await vi.advanceTimersByTimeAsync(200)
    sync.soon('group', 'g1'); await vi.advanceTimersByTimeAsync(200)
    sync.soon('group', 'g1')
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(send).toHaveBeenCalledExactlyOnceWith('group', 'g1')
    // The next message starts a new window rather than being lost.
    sync.soon('group', 'g1'); await vi.advanceTimersByTimeAsync(600)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('keeps each conversation on its own clock', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('dm', 'a'); sync.soon('dm', 'b'); sync.soon('group', 'a')
    await vi.advanceTimersByTimeAsync(600)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('now() takes over a pending soon(): one request, not two', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('dm', 'u1')
    sync.now('dm', 'u1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a channel is sent as a channel', () => {
    const send = vi.fn(async () => {})
    createReadSync(send).now('channel', 'c1')
    expect(send).toHaveBeenCalledExactlyOnceWith('channel', 'c1')
  })

  it('now() takes over a pending soon() for a channel too', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('channel', 'c1')
    sync.now('channel', 'c1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledExactlyOnceWith('channel', 'c1')
  })

  it('flush() sends a waiting soon() at once, and only once', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('channel', 'c1')
    sync.flush('channel', 'c1')
    expect(send).toHaveBeenCalledExactlyOnceWith('channel', 'c1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)
    // What arrives next starts a new window.
    sync.soon('channel', 'c1'); await vi.advanceTimersByTimeAsync(600)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('flush() does nothing when nothing is waiting, and leaves the others be', async () => {
    const send = vi.fn(async () => {})
    const sync = createReadSync(send, 600)
    sync.soon('dm', 'a')
    sync.flush('dm', 'b'); sync.flush('group', 'a')
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(600)
    expect(send).toHaveBeenCalledExactlyOnceWith('dm', 'a')
  })

  it('a failed request never throws into the caller (the marker just lags until the next one)', async () => {
    const send = vi.fn(async () => { throw new Error('offline') })
    const sync = createReadSync(send, 600)
    expect(() => sync.now('dm', 'u1')).not.toThrow()
    sync.soon('dm', 'u2'); await vi.advanceTimersByTimeAsync(600)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('createSeenIds: one message, one sound and one count', () => {
  it('is true the first time an id is seen and false after', () => {
    const first = createSeenIds()
    expect(first('m1')).toBe(true)
    expect(first('m1')).toBe(false)
    expect(first('m2')).toBe(true)
  })

  it('never blocks a message that has no id (there is nothing to match it on)', () => {
    const first = createSeenIds()
    expect(first(undefined)).toBe(true)
    expect(first('')).toBe(true)
    expect(first(undefined)).toBe(true)
  })

  it('forgets the oldest ids past its limit, so it cannot grow for ever', () => {
    const first = createSeenIds(3)
    for (const id of ['a', 'b', 'c', 'd']) first(id)
    expect(first('d')).toBe(false)
    expect(first('a')).toBe(true)
  })
})
