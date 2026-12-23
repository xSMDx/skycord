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

describe('roles follow the open server', () => {
  it('opening a server loads its roles', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../../views/ChatApp.vue', import.meta.url), 'utf8')
    expect(src).toMatch(/loadServerMembers\(srv\.id\)[\s\S]{0,800}loadServerRoles\(srv\.id\)/)
    expect(src).toMatch(/serverRoles\.rolesByServer\.value\[srv\.id\]\s*\? undefined/)
    expect(src).toMatch(/loadServerRoles\(serverId\)/)
    expect(src).toMatch(/serverRoles\.rolesByServer\.value\[serverId\]\s*\? undefined/)
    // Members and roles load side by side, not one round trip after the other.
    expect(src.match(/await Promise\.all\(\[membersLoad, rolesLoad\]\)/g)).toHaveLength(2)
    expect(src).not.toMatch(/await loadServerMembers\(/)
    expect(src).not.toMatch(/await serverRoles\.loadServerRoles\(/)
    // One store handle at script-setup level: openServer and onServerCreated
    // live outside setupSocket, so a handle declared inside it is out of scope.
    const start = src.indexOf('const setupSocket = () => {')
    const inner = src.slice(start, src.indexOf('\n}\n', start))
    expect(inner).not.toContain('useServerRoles(')
    expect(src.indexOf('const serverRoles = useServerRoles()')).toBeLessThan(start)
  })
})

describe('a deleted role’s former holders', () => {
  it('get their new rank from role:deleted itself', async () => {
    // The server sends each holder's remaining roles and rank inside the
    // deletion (one event, not one per holder). ChatApp must apply them, or
    // every member list keeps the deleted role's rank until a reload.
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../../views/ChatApp.vue', import.meta.url), 'utf8')
    const handler = src.slice(src.indexOf("socketOn('onRoleDeleted'"), src.indexOf("socketOn('onRolesReordered'"))
    expect(handler).toMatch(/removeRole\(p\.serverId, p\.roleId\)/)
    expect(handler).toMatch(/p\.holders/)
    expect(handler).toMatch(/applyMemberRoles\(p\.serverId, h\.userId, h\.roles, h\.highestPosition\)/)
  })
})
