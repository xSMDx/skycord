/**
 * Server Settings' navigation as data, and the rule for who sees what.
 *
 * Pulled out of ServerSettingsModal so the filter can be tested without
 * mounting the modal.
 *
 * `ready: false` means the screen has no backend yet, so the nav does not list it.
 *
 * The list is deliberately NOT a copy of the reference. Server Tag, Boost
 * Perks, Engagement, App Directory, Enable Community, Server Template, AutoMod
 * and Integrations are Discord *platform* features — Nitro monetisation, their
 * bot marketplace, their moderation service. Cloning the chrome without the
 * thing behind it is how you get a settings screen full of rows that do
 * nothing, which is what this whole pass has been removing.
 *
 * `perm` hides an entry from people who could not use its page. Presentation
 * only: the page's own requests are checked again by the server.
 */
import type { PermissionName } from '@/composables/permissionMeta'

export interface NavItem { id: string; label: string; ready: boolean; perm?: PermissionName }
export interface NavGroup { label?: string; items: NavItem[] }

export const SERVER_SETTINGS_NAV: NavGroup[] = [
  { items: [
    { id: 'profile', label: 'Server Profile', ready: true },
    { id: 'access',  label: 'Access',         ready: false },
  ] },
  { label: 'Expression', items: [
    { id: 'emoji',      label: 'Emoji',      ready: false },
    { id: 'stickers',   label: 'Stickers',   ready: false },
    { id: 'soundboard', label: 'Soundboard', ready: false },
    { id: 'music',      label: 'Music',      ready: true, perm: 'ManageServer' },
  ] },
  { label: 'People', items: [
    { id: 'members', label: 'Members', ready: true },
    { id: 'roles',   label: 'Roles',   ready: true },
    { id: 'invites', label: 'Invites', ready: false },
  ] },
  { label: 'Moderation', items: [
    { id: 'audit', label: 'Audit Log', ready: false },
    { id: 'bans',  label: 'Bans',      ready: true, perm: 'BanMembers' },
  ] },
]

/**
 * What the nav lists. A section with no screen behind it is not offered: a row
 * that opens a page saying "not built yet" is a note to the developers, not
 * something for the person who opened settings to read. The entries stay in NAV
 * with `ready: false`, so turning one on later is a one-word change, and a group
 * whose entries are all hidden disappears with them rather than leaving its
 * heading over nothing.
 */
export const visibleNavFor = (
  nav: NavGroup[],
  who: { isOwner: boolean; can: (perm: PermissionName) => boolean },
): NavGroup[] =>
  nav
    .map(g => ({
      ...g,
      items: g.items.filter(i => i.ready && (!i.perm || who.isOwner || who.can(i.perm))),
    }))
    .filter(g => g.items.length)
