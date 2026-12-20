import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, type Mock } from 'vitest'

// The picker page is a classic script and cannot import, so the retry's timing lives in
// its own small script that leaves `createPickerRetry` on the global. These tests run it
// on a fake clock: the page itself only supplies what "try" and "busy" mean.
interface Deps { attempt(): Promise<boolean>; busy(): boolean; giveUp(): void }
interface Retry { start(): void; stop(): void; active(): boolean }
interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
interface OpenLog { recent(): number; tooMany(): boolean; record(): void }
let create: (deps: Deps) => Retry
let createLog: (store: Store, now?: () => number) => OpenLog

beforeAll(async () => {
  await import('../pickerRetry')
  const g = globalThis as unknown as { createPickerRetry: typeof create; createPickerOpenLog: typeof createLog }
  create = g.createPickerRetry
  createLog = g.createPickerOpenLog
})

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const s = (n: number) => n * 1000
interface Mocked { attempt: Mock<Deps['attempt']>; busy: Mock<Deps['busy']>; giveUp: Mock<Deps['giveUp']> }
const make = (over: Partial<Mocked> = {}) => {
  const deps: Mocked = {
    attempt: vi.fn<Deps['attempt']>(async () => false),
    busy: vi.fn<Deps['busy']>(() => false),
    giveUp: vi.fn<Deps['giveUp']>(),
    ...over,
  }
  return { deps, retry: create(deps) }
}

describe('picker retry: when it tries', () => {
  it('waits before the first try, and does nothing until started', async () => {
    const { deps, retry } = make()
    await vi.advanceTimersByTimeAsync(s(60))
    expect(deps.attempt).not.toHaveBeenCalled()
    retry.start()
    await vi.advanceTimersByTimeAsync(s(2) - 1)
    expect(deps.attempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(deps.attempt).toHaveBeenCalledTimes(1)
  })

  it('backs off 2, 4, 8, 15 then every 30 seconds', async () => {
    const { deps, retry } = make()
    retry.start()
    const at: number[] = []
    deps.attempt.mockImplementation(async () => { at.push(Date.now() - t0); return false })
    const t0 = Date.now()
    await vi.advanceTimersByTimeAsync(s(2 + 4 + 8 + 15 + 30 + 30))
    expect(at).toEqual([s(2), s(6), s(14), s(29), s(59), s(89)])
  })

  it('does not run two starts at once', async () => {
    const { deps, retry } = make()
    retry.start()
    retry.start()
    await vi.advanceTimersByTimeAsync(s(2))
    expect(deps.attempt).toHaveBeenCalledTimes(1)
  })
})

describe('picker retry: when it stops', () => {
  it('stops after a try that worked', async () => {
    const { deps, retry } = make({ attempt: vi.fn(async () => true) })
    retry.start()
    await vi.advanceTimersByTimeAsync(s(120))
    expect(deps.attempt).toHaveBeenCalledTimes(1)
    expect(deps.giveUp).not.toHaveBeenCalled()
    expect(retry.active()).toBe(false)
  })

  it('stop() cancels the try that is waiting', async () => {
    const { deps, retry } = make()
    retry.start()
    await vi.advanceTimersByTimeAsync(s(1))
    retry.stop()
    await vi.advanceTimersByTimeAsync(s(120))
    expect(deps.attempt).not.toHaveBeenCalled()
    expect(deps.giveUp).not.toHaveBeenCalled()
    expect(retry.active()).toBe(false)
  })

  it('stop() during a try in flight lets it end without scheduling another', async () => {
    let finish: (ok: boolean) => void = () => {}
    const { deps, retry } = make({ attempt: vi.fn(() => new Promise<boolean>(r => { finish = r })) })
    retry.start()
    await vi.advanceTimersByTimeAsync(s(2))
    expect(deps.attempt).toHaveBeenCalledTimes(1)
    retry.stop()
    finish(false)
    await vi.advanceTimersByTimeAsync(s(120))
    expect(deps.attempt).toHaveBeenCalledTimes(1)
    expect(deps.giveUp).not.toHaveBeenCalled()
  })

  it('gives up once after 40 tries, about twenty minutes', async () => {
    const { deps, retry } = make()
    retry.start()
    await vi.advanceTimersByTimeAsync(s(60 * 60))
    expect(deps.attempt).toHaveBeenCalledTimes(40)
    expect(deps.giveUp).toHaveBeenCalledTimes(1)
    expect(retry.active()).toBe(false)
  })

  it('a try that throws counts as a miss, and the next one still comes', async () => {
    const attempt = vi.fn<() => Promise<boolean>>()
    attempt.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(true)
    const { retry } = make({ attempt })
    retry.start()
    await vi.advanceTimersByTimeAsync(s(2 + 4))
    expect(attempt).toHaveBeenCalledTimes(2)
    expect(retry.active()).toBe(false)
  })
})

describe('picker retry: when the person is busy', () => {
  it('holds the try without counting it, and goes at the same pace once they are done', async () => {
    let busy = true
    const { deps, retry } = make({ busy: vi.fn(() => busy) })
    retry.start()
    await vi.advanceTimersByTimeAsync(s(10))
    expect(deps.attempt).not.toHaveBeenCalled()
    busy = false
    await vi.advanceTimersByTimeAsync(s(2))
    expect(deps.attempt).toHaveBeenCalledTimes(1)
    // That was still the first try, so the next waits 4 seconds, not 8.
    await vi.advanceTimersByTimeAsync(s(4))
    expect(deps.attempt).toHaveBeenCalledTimes(2)
  })
})

describe('picker retry: the bounce guard', () => {
  const memory = (): Store & { raw: Map<string, string> } => {
    const raw = new Map<string, string>()
    return { raw, getItem: k => raw.get(k) ?? null, setItem: (k, v) => { raw.set(k, v) } }
  }

  it('is fine until three opens have landed back here within two minutes', () => {
    let now = 1_000_000
    const log = createLog(memory(), () => now)
    expect(log.tooMany()).toBe(false)
    log.record(); now += s(10)
    log.record(); now += s(10)
    expect(log.recent()).toBe(2)
    expect(log.tooMany()).toBe(false)
    log.record()
    expect(log.recent()).toBe(3)
    expect(log.tooMany()).toBe(true)
  })

  it('forgets an open after two minutes, so a later outage retries again', () => {
    let now = 1_000_000
    const log = createLog(memory(), () => now)
    log.record(); log.record(); log.record()
    expect(log.tooMany()).toBe(true)
    now += s(120)
    expect(log.recent()).toBe(0)
    expect(log.tooMany()).toBe(false)
  })

  it('shrugs off storage that is missing, full or holds nonsense', () => {
    const broken: Store = { getItem: () => { throw new Error('no storage') }, setItem: () => { throw new Error('full') } }
    const log = createLog(broken)
    expect(() => log.record()).not.toThrow()
    expect(log.tooMany()).toBe(false)
    const junk = memory()
    junk.raw.set('skycordAutoOpens', '{"not":"a list"}')
    expect(createLog(junk).recent()).toBe(0)
    junk.raw.set('skycordAutoOpens', 'not json')
    expect(createLog(junk).recent()).toBe(0)
  })
})
