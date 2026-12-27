import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RECONNECT_SPREAD_MS, createConnectCatchUp, createLatestAnswer } from '../connectCatchUp'

describe('createConnectCatchUp: what to ask the server when the socket connects', () => {
  const catchUp = vi.fn()
  let roll = 0.5
  const make = () => createConnectCatchUp({ catchUp, random: () => roll })

  beforeEach(() => { vi.useFakeTimers(); catchUp.mockReset(); roll = 0.5 })
  afterEach(() => vi.useRealTimers())

  it('asks at once on the first connect, and says it is the first', () => {
    make().connected()
    expect(catchUp).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('spreads a reconnect over three seconds, so a restart does not bring everybody at once', () => {
    const c = make()
    c.connected()
    catchUp.mockReset()
    c.connected()
    expect(RECONNECT_SPREAD_MS).toBe(3000)
    vi.advanceTimersByTime(1499)
    expect(catchUp).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(catchUp).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('does not wait after a rest the page chose: somebody is looking', () => {
    const c = make()
    c.connected()
    catchUp.mockReset()
    c.woke()
    c.connected()
    // Still a reconnect: the chat lists have to be loaded again.
    expect(catchUp).toHaveBeenCalledExactlyOnceWith(false)
    // And only that once.
    catchUp.mockReset()
    c.connected()
    expect(catchUp).not.toHaveBeenCalled()
  })

  it('a newer connect replaces the one still waiting', () => {
    const c = make()
    c.connected()
    catchUp.mockReset()
    c.connected()
    vi.advanceTimersByTime(1000)
    c.connected()
    vi.advanceTimersByTime(RECONNECT_SPREAD_MS)
    expect(catchUp).toHaveBeenCalledTimes(1)
  })

  it('a connect that asks at once drops the one still waiting', () => {
    const c = make()
    c.connected()
    c.connected()
    catchUp.mockReset()
    c.woke()
    c.connected()
    vi.advanceTimersByTime(RECONNECT_SPREAD_MS)
    expect(catchUp).toHaveBeenCalledTimes(1)
  })

  it('asks for nothing after stop', () => {
    const c = make()
    c.connected()
    c.connected()
    catchUp.mockReset()
    c.stop()
    vi.advanceTimersByTime(RECONNECT_SPREAD_MS)
    expect(catchUp).not.toHaveBeenCalled()
  })

  it('wants a channel nobody knows asked about once per connection', () => {
    const c = make()
    expect(c.firstAskAbout('c1')).toBe(true)
    expect(c.firstAskAbout('c1')).toBe(false)
    expect(c.firstAskAbout('c2')).toBe(true)
    c.connected()
    expect(c.firstAskAbout('c1')).toBe(true)
  })
})

describe('createLatestAnswer: two requests for one list', () => {
  it('uses the answer of a request that nothing has followed', () => {
    const ask = createLatestAnswer()
    expect(ask()()).toBe(true)
    expect(ask()()).toBe(true)
  })

  it('drops an overtaken answer, whether it arrives first or last', () => {
    const ask = createLatestAnswer()
    const one = ask()
    const two = ask()
    expect(one()).toBe(false)
    expect(two()).toBe(true)
    expect(one()).toBe(false)
  })
})
