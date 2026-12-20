/**
 * The Roles page's editing rules.
 *
 * Server Settings opens for every member, and the Roles page used to offer
 * every control to all of them: Create, Delete, the name field, the colour
 * swatches and every permission switch — on roles above the viewer, and for
 * permissions the viewer does not hold. Each refusal came back as a toast while
 * the screen went on showing the refused change.
 */
import { describe, it, expect } from 'vitest'
import type { WireRole } from '../useApi'
import {
  fromWire, mergeRemoteRoles, revertFields,
  canEditRole, canTogglePermission, canCreateRole,
} from '../roleEditing'
import { PERMISSION_BIT } from '../permissionMeta'

const wire = (id: string, position: number, extra: Partial<WireRole> = {}): WireRole => ({
  id, name: id, color: null, position, permissions: '0',
  hoist: false, mentionable: false, isEveryone: false, ...extra,
})
const bits = (...names: (keyof typeof PERMISSION_BIT)[]) =>
  names.reduce((a, n) => a | PERMISSION_BIT[n], 0n).toString()

const owner  = { isOwner: true,  permissions: '0', highestPosition: -1 }
const mod    = { isOwner: false, permissions: bits('ManageRoles', 'SendMessages'), highestPosition: 5 }
const member = { isOwner: false, permissions: bits('SendMessages'), highestPosition: 5 }
const rankless = { isOwner: false, permissions: bits('ManageRoles'), highestPosition: -1 }

describe('who may edit a role', () => {
  it('lets the owner edit any role', () => {
    expect(canEditRole(owner, { position: 99 })).toBe(true)
  })
  it('lets a Manage Roles holder edit a role below them', () => {
    expect(canEditRole(mod, { position: 3 })).toBe(true)
  })
  it('refuses a role at or above them', () => {
    expect(canEditRole(mod, { position: 5 })).toBe(false)
    expect(canEditRole(mod, { position: 7 })).toBe(false)
  })
  it('refuses anyone without Manage Roles', () => {
    expect(canEditRole(member, { position: 1 })).toBe(false)
    expect(canEditRole(null, { position: 1 })).toBe(false)
  })
  it('lets a ranked holder set @everyone’s switches', () => {
    expect(canEditRole(mod, { position: 0 })).toBe(true)
    expect(canEditRole(rankless, { position: 0 })).toBe(false)
  })
})

describe('which switches a viewer may flip', () => {
  it('offers only permissions the viewer holds', () => {
    expect(canTogglePermission(mod, { position: 3 }, 'SendMessages')).toBe(true)
    expect(canTogglePermission(mod, { position: 3 }, 'Administrator')).toBe(false)
    expect(canTogglePermission(mod, { position: 3 }, 'KickMembers')).toBe(false)
  })
  it('offers every permission to the owner', () => {
    expect(canTogglePermission(owner, { position: 3 }, 'Administrator')).toBe(true)
  })
  it('offers nothing on a role the viewer may not edit', () => {
    expect(canTogglePermission(mod, { position: 6 }, 'SendMessages')).toBe(false)
  })
})

describe('who may create a role', () => {
  it('owner yes, ranked Manage Roles holder yes', () => {
    expect(canCreateRole(owner)).toBe(true)
    expect(canCreateRole(mod)).toBe(true)
  })
  it('no for a member without Manage Roles, or with no role to put it under', () => {
    expect(canCreateRole(member)).toBe(false)
    expect(canCreateRole(rankless)).toBe(false)
    expect(canCreateRole(null)).toBe(false)
  })
})

describe('mergeRemoteRoles', () => {
  it('follows the server for settled fields and keeps unsaved ones', () => {
    const local = [fromWire(wire('a', 1, { name: 'typing…', color: '#3498db' }))]
    const remote = [wire('a', 2, { name: 'Mods', color: '#e74c3c', permissions: bits('Speak') })]
    const [a] = mergeRemoteRoles(local, remote, () => new Set(['name']))
    expect(a.name).toBe('typing…')
    expect(a.color).toBe('#e74c3c')
    expect([...a.perms]).toEqual(['Speak'])
    expect(a.position).toBe(2)
  })
  it('drops deleted roles, adds new ones, and keeps rank order', () => {
    const local = [fromWire(wire('a', 1)), fromWire(wire('gone', 2))]
    const remote = [wire('everyone', 0, { isEveryone: true }), wire('a', 1), wire('new', 3)]
    const next = mergeRemoteRoles(local, remote, () => new Set())
    expect(next.map(r => r.id)).toEqual(['new', 'a', 'everyone'])
    expect(next[2].base).toBe(true)
  })
})

describe('revertFields', () => {
  it('puts refused fields back to the confirmed copy, except ones edited since', () => {
    const r = fromWire(wire('a', 1, { name: 'New name', hoist: true }))
    r.perms = new Set(['Administrator'])
    const confirmed = wire('a', 1, { name: 'Old name', hoist: false, permissions: bits('Speak') })
    revertFields(r, confirmed, ['permissions', 'hoist', 'name'], new Set(['name']))
    expect([...r.perms]).toEqual(['Speak'])
    expect(r.hoist).toBe(false)
    expect(r.name).toBe('New name')
  })
})
