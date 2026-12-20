import { describe, it, expect, vi } from 'vitest'
import { PERMISSION_BIT } from '../../permissionMeta'
import type { WireRole } from '../../useApi'
import {
  memberRolesItems, nextRoleSet, canEditMemberRoles, colorDotIcon,
} from '../memberRolesMenu'
import type { MenuItem, MenuAction } from '../../useContextMenu'

const role = (id: string, position: number, extra: Partial<WireRole> = {}): WireRole => ({
  id, name: id.toUpperCase(), color: null, position, permissions: '0',
  hoist: false, mentionable: false, isEveryone: false, ...extra,
})
const everyone = role('everyone', 0, { isEveryone: true })
// Already in rank order, as serverRoles keeps them: highest first, @everyone last.
const roles = [role('admin', 5), role('mod', 3), role('vip', 1), everyone]

const owner = { isOwner: true, permissions: '0', highestPosition: -1 }
const mod = { isOwner: false, permissions: String(PERMISSION_BIT.ManageRoles), highestPosition: 3 }
const actions = (items: MenuItem[]) => items as MenuAction[]

describe('memberRolesItems', () => {
  const build = (viewer: any, held: string[] = [], onToggle = vi.fn()) =>
    actions(memberRolesItems({ roles, held, viewer, onToggle }))

  it('lists non-@everyone roles in the order given (rank order)', () => {
    expect(build(owner).map(i => i.label)).toEqual(['ADMIN', 'MOD', 'VIP'])
  })

  it('ticks the roles the member holds', () => {
    expect(build(owner, ['mod']).map(i => i.check)).toEqual([false, true, false])
  })

  it('disables roles at or above the viewer rank, enables those below', () => {
    expect(build(mod).map(i => i.disabled)).toEqual([true, true, false])
  })

  it('never disables for the owner', () => {
    expect(build(owner).every(i => !i.disabled)).toBe(true)
  })

  it('keeps the menu open on every row', () => {
    expect(build(owner).every(i => i.keepOpen === true)).toBe(true)
  })

  it('selecting a row asks to flip it', () => {
    const onToggle = vi.fn()
    const items = build(owner, ['mod'], onToggle)
    items[0].onSelect!(); items[1].onSelect!()
    expect(onToggle).toHaveBeenNthCalledWith(1, 'admin', true)
    expect(onToggle).toHaveBeenNthCalledWith(2, 'mod', false)
  })

  it('gives a coloured role a dot icon and a colourless one none', () => {
    const items = actions(memberRolesItems({
      roles: [role('a', 2, { color: '#3498db' }), role('b', 1)],
      held: [], viewer: owner, onToggle: vi.fn(),
    }))
    expect(items[0].icon).toBeTruthy()
    expect(items[1].icon).toBeUndefined()
  })
})

describe('colorDotIcon', () => {
  it('is undefined without a colour or with a non-hex one', () => {
    expect(colorDotIcon(null)).toBeUndefined()
    expect(colorDotIcon('red; background:url(x)')).toBeUndefined()
    expect(colorDotIcon('#12345')).toBeUndefined()
  })
  it('caches one component per colour', () => {
    expect(colorDotIcon('#3498DB')).toBe(colorDotIcon('#3498DB'))
    expect(colorDotIcon('#3498db')).not.toBe(colorDotIcon('#e74c3c'))
  })
})

describe('nextRoleSet', () => {
  it('adds without duplicating', () => {
    expect(nextRoleSet(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(nextRoleSet(['a', 'b'], 'b', true)).toEqual(['a', 'b'])
  })
  it('removes, and tolerates a role not held', () => {
    expect(nextRoleSet(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(nextRoleSet(['a'], 'z', false)).toEqual(['a'])
  })
  it('does not mutate its input', () => {
    const cur = ['a']
    nextRoleSet(cur, 'b', true)
    expect(cur).toEqual(['a'])
  })
})

describe('canEditMemberRoles (same rule as RolesPage canEditMember)', () => {
  const member = (o: Partial<{ isOwner: boolean; highestPosition: number }> = {}) =>
    ({ isOwner: false, highestPosition: 1, ...o })

  it('is false without a viewer', () => {
    expect(canEditMemberRoles(null, member())).toBe(false)
  })
  it('lets the owner edit anyone, themselves included', () => {
    expect(canEditMemberRoles(owner, member())).toBe(true)
    expect(canEditMemberRoles(owner, member({ isOwner: true }))).toBe(true)
  })
  it('lets a moderator edit someone they outrank', () => {
    expect(canEditMemberRoles(mod, member({ highestPosition: 1 }))).toBe(true)
  })
  it('refuses a moderator on an equal-rank member', () => {
    expect(canEditMemberRoles(mod, member({ highestPosition: 3 }))).toBe(false)
  })
  it('refuses a moderator on the owner', () => {
    expect(canEditMemberRoles(mod, member({ isOwner: true, highestPosition: 99 }))).toBe(false)
  })
  it('refuses someone without Manage Roles', () => {
    expect(canEditMemberRoles({ ...mod, permissions: '0' }, member())).toBe(false)
  })
})
