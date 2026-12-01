import { describe, it, expect } from 'vitest'
import { SERVER_SETTINGS_NAV, visibleNavFor, type NavGroup } from '../serverSettingsNav'
import type { PermissionName } from '@/composables/permissionMeta'

const ids = (nav: NavGroup[]) => nav.flatMap(g => g.items.map(i => i.id))
const canOnly = (...held: PermissionName[]) => (p: PermissionName) => held.includes(p)

describe('visibleNavFor', () => {
  it('Bans is visible to the owner', () => {
    expect(ids(visibleNavFor(SERVER_SETTINGS_NAV, { isOwner: true, can: canOnly() }))).toContain('bans')
  })

  it('Bans is visible with BanMembers', () => {
    expect(ids(visibleNavFor(SERVER_SETTINGS_NAV, { isOwner: false, can: canOnly('BanMembers') }))).toContain('bans')
  })

  it('Bans is hidden without it, and so is its Moderation heading', () => {
    const nav = visibleNavFor(SERVER_SETTINGS_NAV, { isOwner: false, can: canOnly('KickMembers', 'ManageRoles') })
    expect(ids(nav)).not.toContain('bans')
    expect(nav.map(g => g.label)).not.toContain('Moderation')
  })

  it('unready entries stay hidden, whoever asks', () => {
    const nav = visibleNavFor(SERVER_SETTINGS_NAV, { isOwner: true, can: () => true })
    expect(ids(nav)).not.toContain('audit')
    expect(ids(nav)).not.toContain('emoji')
  })

  it('entries without a permission stay visible to everyone', () => {
    const nav = visibleNavFor(SERVER_SETTINGS_NAV, { isOwner: false, can: canOnly() })
    expect(ids(nav)).toEqual(expect.arrayContaining(['profile', 'roles']))
  })

  it('declares Bans as ready and gated on BanMembers', () => {
    const bans = SERVER_SETTINGS_NAV.flatMap(g => g.items).find(i => i.id === 'bans')
    expect(bans).toMatchObject({ label: 'Bans', ready: true, perm: 'BanMembers' })
  })
})
