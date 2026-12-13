/**
 * The "Roles ▸" submenu on a server member: one ticked row per role.
 *
 * Pure data, like the other menus here. The caller supplies the live role list
 * and the member's held roles and re-runs this through openMenu's builder form,
 * so a tick shows up while the menu is still open.
 *
 * Presentation only — setMemberRoles on the server runs the real check.
 */
import { h, type Component, type FunctionalComponent } from 'vue'
import type { WireRole } from '../useApi'
import type { MenuItem } from '../useContextMenu'
import { canActOnMemberUI, canManageRoleUI } from '../permissionMeta'

/** What myAccessIn(sid) returns. */
export type Viewer = {
  isOwner: boolean; permissions: string; highestPosition: number
} | null

const HEX = /^#[0-9a-f]{6}$/i
const dots = new Map<string, Component>()

/**
 * A small round colour dot, as a bare component, because MenuItem.icon is
 * rendered without props. One cached component per colour. The value is checked
 * as hex before it reaches a style, so a hostile colour string never does.
 */
export const colorDotIcon = (color: string | null): Component | undefined => {
  if (!color || !HEX.test(color)) return undefined
  const key = color.toLowerCase()
  let c = dots.get(key)
  if (!c) {
    const Dot: FunctionalComponent = () => h('span', {
      'aria-hidden': 'true',
      style: {
        display: 'inline-block', width: '10px', height: '10px',
        borderRadius: '50%', backgroundColor: key,
      },
    })
    c = Dot
    dots.set(key, c)
  }
  return c
}

/** The member's full role list after ticking or unticking one role. */
export const nextRoleSet = (current: string[], roleId: string, on: boolean): string[] =>
  on
    ? (current.includes(roleId) ? [...current] : [...current, roleId])
    : current.filter(id => id !== roleId)

/**
 * May the viewer change THAT member's roles? Mirrors setMemberRoles.
 *
 * The owner may edit anyone, themselves included. Anyone else needs Manage
 * Roles, must outrank the member, and never reaches the owner — which is
 * exactly canActOnMemberUI, already parity-tested against the server. The owner
 * editing their own roles is the one case it refuses and the server allows,
 * hence the `isOwner ||`.
 */
export const canEditMemberRoles = (
  viewer: Viewer,
  member: { isOwner: boolean; highestPosition?: number },
): boolean =>
  !!viewer && (viewer.isOwner || canActOnMemberUI(viewer, member, 'ManageRoles'))

export const memberRolesItems = (args: {
  /** In rank order, as serverRoles keeps them. */
  roles:    WireRole[]
  held:     string[]
  viewer:   Viewer
  onToggle: (roleId: string, on: boolean) => void
}): MenuItem[] =>
  args.roles
    .filter(r => !r.isEveryone)
    .map(r => {
      const on = args.held.includes(r.id)
      return {
        label:    r.name,
        icon:     colorDotIcon(r.color),
        check:    on,
        disabled: !canManageRoleUI(args.viewer, r.position),
        keepOpen: true,
        onSelect: () => args.onToggle(r.id, !on),
      }
    })
