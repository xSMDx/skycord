import type { WireRole } from './useApi'
import type { RoleField } from './roleSaver'
import { byRank } from './serverRoles'
import {
  bitsToNames, canManageRoleUI, parseWireBits, PERMISSION_BIT, type PermissionName,
} from './permissionMeta'

/**
 * What the Roles page edits, and the rules for who may edit it.
 *
 * The page holds its own copy of each role — what the person is looking at,
 * including edits the server has not confirmed yet. The roles store holds what
 * the server confirmed. These helpers keep the two honest with each other:
 * a live change from somebody else lands without undoing what is being typed,
 * and a refused edit is put back rather than left on screen as if it saved.
 */
export interface EditableRole {
  id: string
  /** Higher outranks lower; @everyone is 0. */
  position: number
  name: string
  color: string | null
  hoist: boolean
  mentionable: boolean
  perms: Set<PermissionName>
  /** @everyone. Cannot be renamed, recoloured, reordered or deleted. */
  base: boolean
}

export const fromWire = (r: WireRole): EditableRole => ({
  id: r.id,
  position: r.position,
  name: r.name,
  color: r.color,
  hoist: r.hoist,
  mentionable: r.mentionable,
  perms: new Set(bitsToNames(r.permissions)),
  base: r.isEveryone,
})

/** Copy one confirmed field onto the page's role. */
const takeField = (into: EditableRole, from: WireRole, field: RoleField) => {
  if (field === 'permissions') into.perms = new Set(bitsToNames(from.permissions))
  else (into as any)[field] = from[field]
}

const FIELDS: RoleField[] = ['name', 'color', 'hoist', 'mentionable', 'permissions']

/**
 * The page's roles after the confirmed list changed.
 *
 * Roles that are gone are dropped, new ones added, and every field of an
 * existing role follows the server EXCEPT the ones this page has not finished
 * saving — overwriting those would undo what the person just did.
 */
export const mergeRemoteRoles = (
  local: EditableRole[],
  remote: WireRole[],
  unsettled: (roleId: string) => Set<RoleField>,
): EditableRole[] => {
  const mine = new Map(local.map(r => [r.id, r]))
  return [...remote].sort(byRank).map(w => {
    const r = mine.get(w.id)
    if (!r) return fromWire(w)
    const keep = unsettled(w.id)
    const next: EditableRole = { ...r, position: w.position, base: w.isEveryone }
    for (const f of FIELDS) if (!keep.has(f)) takeField(next, w, f)
    return next
  })
}

/**
 * Put the fields of a refused edit back to what the server confirmed.
 *
 * Fields edited again since are left alone: they belong to a newer save that
 * has not been answered yet.
 */
export const revertFields = (
  role: EditableRole,
  confirmed: WireRole,
  refused: RoleField[],
  unsettled: Set<RoleField>,
): void => {
  for (const f of refused) if (!unsettled.has(f)) takeField(role, confirmed, f)
}

export type Viewer = { isOwner: boolean; permissions: string; highestPosition: number } | null

/**
 * May this viewer edit this role at all — rename, recolour, flags, switches,
 * delete? Mirrors updateRole/deleteRole: the owner always; anyone else needs
 * Manage Roles and a role strictly above it. @everyone (position 0) is
 * editable by anyone ranked who has Manage Roles, for its switches only.
 */
export const canEditRole = (me: Viewer, role: Pick<EditableRole, 'position'>): boolean =>
  canManageRoleUI(me, role.position)

/**
 * May this viewer flip this one permission on a role they may edit? The server
 * refuses to grant OR remove a permission the actor does not hold, so a switch
 * for one of those would only ever bounce back.
 */
export const canTogglePermission = (
  me: Viewer, role: Pick<EditableRole, 'position'>, perm: PermissionName,
): boolean => {
  if (!canEditRole(me, role)) return false
  if (me!.isOwner) return true
  const bit = PERMISSION_BIT[perm]
  return (parseWireBits(me!.permissions) & bit) === bit
}

/**
 * May this viewer create a role? Manage Roles, and — for anyone but the owner —
 * a role of their own above @everyone, because a new role is placed BELOW its
 * creator and nothing fits below a member who holds none.
 */
export const canCreateRole = (me: Viewer): boolean => {
  if (!me) return false
  if (me.isOwner) return true
  const bit = PERMISSION_BIT.ManageRoles
  return (parseWireBits(me.permissions) & bit) === bit && me.highestPosition >= 1
}
