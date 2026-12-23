/**
 * The "a person" menu — the same items wherever a user appears: friend rows,
 * Active Now, the members panel, a message avatar, a call tile.
 *
 * Defined once as data so those surfaces each cost one line, and so the menu
 * can't drift between them. Surface-specific rows arrive through `ctx` rather
 * than by forking the menu.
 */
import {
  User, MessageCircle, Phone, Copy, Shield, UserX, Gavel,
} from 'lucide-vue-next'
import type { MenuItem } from '../useContextMenu'

/** The shape every caller can supply — deliberately loose, since friends,
 *  group members and call participants are all different types today. */
export interface MenuUser {
  id:           string
  username?:    string
  displayName?: string
  avatar?:      string | null
  status?:      string
}

export interface UserMenuHandlers {
  openProfile: (u: MenuUser) => void
  openDM:      (u: MenuUser) => void | Promise<void>
  startCall:   (u: MenuUser) => void | Promise<void>
  copyId:      (id: string) => void
  /** The Roles ▸ submenu rows. Only used when `ctx.roles` is set. Handed to
   *  the menu as a function (not called here), so the open flyout re-reads it
   *  and its ticks follow the store. */
  roles?:      () => MenuItem[]
  /** Moderation. Both open a confirm dialog first; neither acts directly. */
  kick?:       (u: MenuUser) => void
  ban?:        (u: MenuUser) => void
}

export interface UserMenuCtx {
  /** Hide "Message"/"Call" when we're already in that person's DM. */
  isCurrentDM?: boolean
  /** Yourself — no point offering to DM or call yourself. */
  isSelf?:      boolean
  /** Show Roles ▸ — a server member the viewer may edit. Needs `h.roles` too. */
  roles?:       boolean
  /** What THIS viewer may do to this person, resolved in ChatApp from the
   *  permission model plus role position. Absent while the server's access or
   *  the member row is not loaded: unknown rank reads as no rows, not as rank -1. */
  moderation?:  { canKick: boolean; canBan: boolean }
}

export const userMenu = (
  u: MenuUser,
  h: UserMenuHandlers,
  ctx: UserMenuCtx = {},
): MenuItem[] => {
  const items: MenuItem[] = [
    { label: 'Profile', icon: User, onSelect: () => h.openProfile(u) },
  ]

  if (!ctx.isSelf) {
    items.push(
      { label: 'Message', icon: MessageCircle, disabled: ctx.isCurrentDM,
        onSelect: () => void h.openDM(u) },
      { label: 'Call', icon: Phone,
        onSelect: () => void h.startCall(u) },
    )
  }

  if (ctx.roles && h.roles) {
    items.push({ label: 'Roles', icon: Shield, submenu: h.roles })
  }

  items.push(
    { sep: true },
    { label: 'Copy User ID', icon: Copy, onSelect: () => h.copyId(u.id) },
  )

  // Kick and Ban end someone's membership, so they sit apart, last and red.
  // Never on yourself: leaving is its own flow (Leave Server).
  const mod = ctx.isSelf ? undefined : ctx.moderation
  const name = u.displayName || u.username || 'Unknown'
  const kick = mod?.canKick && h.kick
  const ban  = mod?.canBan && h.ban
  if (kick || ban) {
    items.push({ sep: true })
    if (kick) items.push({ label: `Kick ${name}`, icon: UserX, danger: true, onSelect: () => kick(u) })
    if (ban)  items.push({ label: `Ban ${name}`,  icon: Gavel, danger: true, onSelect: () => ban(u) })
  }

  // Block is NOT here: Friendship.status has 'blocked' in the enum but nothing
  // writes or reads it, so the row would lie.
  //
  // Remove Friend is a different case — DELETE /users/friends/:userId exists and
  // callMenu already offers it. It belongs here too; it just needs a confirm
  // step first, since this menu opens on rows people click by accident.
  return items
}
