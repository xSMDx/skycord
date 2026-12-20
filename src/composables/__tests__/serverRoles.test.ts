import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WireRole } from '../useApi'

const listRolesApi = vi.fn()
vi.mock('../useApi', () => ({ useApi: () => ({ listRolesApi }) }))

const { useServerRoles, upsertRole, dropRole, byRank } = await import('../serverRoles')

const role = (id: string, position: number, extra: Partial<WireRole> = {}): WireRole => ({
  id, name: id, color: null, position, permissions: '0',
  hoist: false, mentionable: false, isEveryone: false, ...extra,
})
const everyone = role('everyone', 0, { isEveryone: true })

describe('role list helpers', () => {
  it('orders highest first with @everyone last', () => {
    const list = [everyone, role('a', 1), role('c', 3), role('b', 2)].sort(byRank)
    expect(list.map(r => r.id)).toEqual(['c', 'b', 'a', 'everyone'])
  })

  it('replaces a role by id and keeps rank order', () => {
    const list = [role('b', 2), role('a', 1), everyone]
    const next = upsertRole(list, role('a', 3, { name: 'Mods' }))
    expect(next.map(r => r.id)).toEqual(['a', 'b', 'everyone'])
    expect(next[0].name).toBe('Mods')
    expect(list[1].name).toBe('a')     // the input is not mutated
  })

  it('drops a role by id', () => {
    expect(dropRole([role('a', 1), everyone], 'a').map(r => r.id)).toEqual(['everyone'])
  })
})

describe('useServerRoles', () => {
  const store = useServerRoles()
  beforeEach(() => { store.rolesByServer.value = {} })

  it('loads a server’s roles in rank order', async () => {
    listRolesApi.mockResolvedValueOnce({ roles: [everyone, role('a', 1), role('b', 2)] })
    await store.loadServerRoles('s1')
    expect(store.rolesByServer.value.s1.map(r => r.id)).toEqual(['b', 'a', 'everyone'])
  })

  it('applies a created or updated role to a loaded server', () => {
    store.rolesByServer.value.s1 = [role('a', 1), everyone]
    store.applyRole('s1', role('b', 2))
    store.applyRole('s1', role('a', 1, { color: '#3498db' }))
    expect(store.rolesByServer.value.s1.map(r => r.id)).toEqual(['b', 'a', 'everyone'])
    expect(store.rolesByServer.value.s1[1].color).toBe('#3498db')
  })

  it('removes a deleted role', () => {
    store.rolesByServer.value.s1 = [role('a', 1), everyone]
    store.removeRole('s1', 'a')
    expect(store.rolesByServer.value.s1.map(r => r.id)).toEqual(['everyone'])
  })

  it('moves roles to new positions and keeps rank order', () => {
    store.rolesByServer.value.s1 = [role('b', 2), role('a', 1), everyone]
    store.applyPositions('s1', { a: 3, b: 2, everyone: 0 })
    expect(store.rolesByServer.value.s1.map(r => [r.id, r.position]))
      .toEqual([['a', 3], ['b', 2], ['everyone', 0]])
  })

  it('ignores events for a server whose roles were never loaded', () => {
    store.applyRole('s2', role('a', 1))
    store.removeRole('s2', 'a')
    expect(store.rolesByServer.value.s2).toBeUndefined()
  })
})

describe('byRank ties', () => {
  it('breaks a position tie by id, the way the server sorts', () => {
    const list = [role('b', 2), role('a', 2), role('c', 2), everyone].sort(byRank)
    expect(list.map(r => r.id)).toEqual(['a', 'b', 'c', 'everyone'])
  })
})
