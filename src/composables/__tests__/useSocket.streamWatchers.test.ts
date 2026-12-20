/**
 * `stream:watchers` reaches the page's state, and logging out forgets what was there (the next person to log in on this page
 * must not inherit somebody else's call).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

class FakeSocket {
  connected = true
  handlers: Record<string, ((...a: any[]) => void)[]> = {}
  io = { on() { return this }, removeAllListeners() { return this } }
  on(ev: string, fn: (...a: any[]) => void) { (this.handlers[ev] ||= []).push(fn); return this }
  emit() { return this }
  connect() { return this }
  removeAllListeners() { this.handlers = {}; return this }
  disconnect() { this.connected = false; return this }
  fire(ev: string, ...args: any[]) { (this.handlers[ev] || []).forEach(h => h(...args)) }
}

const made: FakeSocket[] = []
vi.mock('socket.io-client', () => ({
  io: () => { const s = new FakeSocket(); made.push(s); return s },
  Socket: class {},
}))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {} }))

const { useSocket, streamWatchers, resetCalls } = await import('../useSocket')

const live = () => {
  made.length = 0
  useSocket().disconnect()
  useSocket().connect()
  return made[0]
}

describe('stream:watchers', () => {
  beforeEach(() => { streamWatchers.value = {} })

  it('replaces the room it names', () => {
    const sock = live()
    streamWatchers.value = { 'voice:c1': { a: ['old'] } }
    sock.fire('stream:watchers', { room: 'voice:c1', streams: { a: ['b', 'c'] } })
    expect(streamWatchers.value).toEqual({ 'voice:c1': { a: ['b', 'c'] } })
  })

  it('is forgotten with every other call on log out', () => {
    streamWatchers.value = { 'voice:c1': { a: ['b'] } }
    resetCalls()
    expect(streamWatchers.value).toEqual({})
  })
})
