/**
 * An app sends typing:start again and again while somebody types. A repeat only
 * restarts the clock: whatever reads who is typing is not told of a change.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effect, stop } from 'vue'

const made: { fire: (ev: string, d: unknown) => void }[] = []
vi.mock('socket.io-client', () => ({
  io: () => {
    const handlers: Record<string, ((d: unknown) => void)[]> = {}
    const s: any = {
      io: { on() { return this }, removeAllListeners() { return this } },
      on(ev: string, fn: (d: unknown) => void) { (handlers[ev] ||= []).push(fn); return s },
      emit: () => s, connect: () => s, removeAllListeners: () => s, disconnect: () => s,
      fire: (ev: string, d: unknown) => { (handlers[ev] ?? []).forEach(h => h(d)) },
    }
    made.push(s)
    return s
  },
  Socket: class {},
}))
vi.mock('../usePresence', () => ({ applySelfPresence: () => {} }))

const { useSocket, resetTyping } = await import('../useSocket')
const { typingUsers } = useSocket()
const start = (username = 'sam') => made[made.length - 1].fire('typing:start', { userId: 'u1', username })

describe('typing:start again from somebody already typing', () => {
  beforeEach(() => { vi.useFakeTimers(); useSocket().disconnect(); useSocket().connect() })
  afterEach(() => { resetTyping(); useSocket().disconnect(); vi.useRealTimers() })

  const watched = () => {
    const seen = { name: 0, who: 0 }
    const runners = [
      effect(() => { void typingUsers.value.u1?.username; seen.name++ }),
      effect(() => { void Object.keys(typingUsers.value); seen.who++ }),
    ]
    return { seen, done: () => runners.forEach(r => stop(r)) }
  }

  it('tells nothing that reads the name or who is there', () => {
    start()
    const { seen, done } = watched()
    start(); start(); start()
    expect(seen).toEqual({ name: 1, who: 1 })
    done()
  })

  it('a new name is told', () => {
    start()
    const { seen, done } = watched()
    start('Samuel')
    expect(seen.name).toBe(2)
    expect(typingUsers.value.u1.username).toBe('Samuel')
    done()
  })

  it('lasts four seconds past the latest start, not the first', () => {
    start()
    vi.advanceTimersByTime(3000)
    start()
    vi.advanceTimersByTime(3999)
    expect(typingUsers.value.u1?.username).toBe('sam')
    vi.advanceTimersByTime(1)
    expect(typingUsers.value.u1).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })
})
