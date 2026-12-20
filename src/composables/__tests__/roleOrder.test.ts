import { describe, it, expect } from 'vitest'
import { movableIds, moveBefore, moveBy, keepsTop } from '../roleOrder'
import type { EditableRole } from '../roleEditing'

const role = (id: string, position: number, base = false): EditableRole => ({
  id, position, name: id, color: null, hoist: false, mentionable: false, perms: new Set(), base,
})
const roles = [role('a', 4), role('b', 3), role('c', 2), role('d', 1), role('everyone', 0, true)]

const owner = { isOwner: true, permissions: '0', highestPosition: 99 }
// Manage Roles is bit 1<<28 in permissionMeta; read it rather than guess.
import { PERMISSION_BIT } from '../permissionMeta'
const mod = (highestPosition: number) =>
  ({ isOwner: false, permissions: String(PERMISSION_BIT.ManageRoles), highestPosition })

describe('movableIds', () => {
  it('gives the owner every non-base role', () => {
    expect([...movableIds(owner, roles)].sort()).toEqual(['a', 'b', 'c', 'd'])
  })
  it('gives a mod at position 2 only the roles below 2', () => {
    expect([...movableIds(mod(2), roles)]).toEqual(['d'])
  })
  it('gives someone who cannot be resolved nothing', () => {
    expect(movableIds(null, roles).size).toBe(0)
  })
})

describe('moveBefore', () => {
  const ids = ['a', 'b', 'c', 'd']
  it('moves to the top', () => expect(moveBefore(ids, 'c', 'a')).toEqual(['c', 'a', 'b', 'd']))
  it('moves to the middle', () => expect(moveBefore(ids, 'a', 'c')).toEqual(['b', 'a', 'c', 'd']))
  it('moves to the end with null', () => expect(moveBefore(ids, 'a', null)).toEqual(['b', 'c', 'd', 'a']))
  it('does not mutate its input', () => { moveBefore(ids, 'a', null); expect(ids).toEqual(['a', 'b', 'c', 'd']) })
})

describe('moveBy', () => {
  const ids = ['a', 'b', 'c', 'd']
  const movable = new Set(['c', 'd'])
  it('steps up and down inside the movable band', () => {
    expect(moveBy(ids, 'd', -1, movable)).toEqual(['a', 'b', 'd', 'c'])
    expect(moveBy(ids, 'c', 1, movable)).toEqual(['a', 'b', 'd', 'c'])
  })
  it('refuses to cross into an immovable role', () => {
    expect(moveBy(ids, 'c', -1, movable)).toBeNull()
  })
  it('refuses at the ends of the list', () => {
    expect(moveBy(ids, 'd', 1, movable)).toBeNull()
    expect(moveBy(ids, 'a', -1, new Set(ids))).toBeNull()
  })
  it('refuses to move a role that is not movable', () => {
    expect(moveBy(ids, 'a', 1, movable)).toBeNull()
  })
})

describe('keepsTop', () => {
  const movable = new Set(['c', 'd'])
  it('is true for a swap of two movable ids', () => {
    expect(keepsTop(['a', 'b', 'c', 'd'], ['a', 'b', 'd', 'c'], movable)).toBe(true)
  })
  it('is false when a movable id lands above an immovable one', () => {
    expect(keepsTop(['a', 'b', 'c', 'd'], ['c', 'a', 'b', 'd'], movable)).toBe(false)
  })
})
