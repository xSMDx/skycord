/**
 * Role events reach the client.
 *
 * The server has emitted `role:created`, `role:updated` and `role:deleted`
 * since roles shipped, and nothing listened. A second moderator's open Roles
 * page kept showing a role somebody had just deleted — and saving it 404'd —
 * and a recoloured or renamed role stayed as it was everywhere but on the
 * screen that made the change.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

class FakeSocket {
  connected = false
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

const { useSocket } = await import('../useSocket')

const live = () => {
  made.length = 0
  useSocket().disconnect()
  useSocket().connect()
  return made[0]
}

describe('role events', () => {
  beforeEach(() => { live() })

  it.each([
    ['role:created', 'onRoleCreated'],
    ['role:updated', 'onRoleUpdated'],
    ['role:deleted', 'onRoleDeleted'],
    ['roles:reordered', 'onRolesReordered'],
  ])('%s is handed to %s', (event, handler) => {
    const sock = live()
    const cb = vi.fn()
    useSocket().on(handler, cb)
    const payload = { serverId: 's1', roleId: 'r1' }
    sock.fire(event, payload)
    expect(cb).toHaveBeenCalledWith(payload)
  })
})
