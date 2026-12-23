import { describe, it, expect, vi } from 'vitest'
import { userMenu, type UserMenuHandlers } from '../userMenu'
import { isAction, isSeparator, resolveSubmenu, type MenuItem, type MenuAction } from '../../useContextMenu'

describe('userMenu moderation rows', () => {
  const u = { id: 'u2', username: 'bob', displayName: 'Bob' }
  const handlers = () => ({
    openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), copyId: vi.fn(),
    kick: vi.fn(), ban: vi.fn(),
  })
  const rows = (i: MenuItem[]) => i.map(x => (isSeparator(x) ? '—' : isAction(x) ? x.label : '(other)'))
  const find = (i: MenuItem[], label: string) => i.find(x => isAction(x) && x.label === label)

  it('shows red Kick ${name} and Ban ${name} after a separator when allowed', () => {
    const h = handlers()
    const items = userMenu(u, h, { moderation: { canKick: true, canBan: true } })
    expect(rows(items)).toEqual([
      'Profile', 'Message', 'Call', '—', 'Copy User ID', '—', 'Kick Bob', 'Ban Bob',
    ])
    const kick = find(items, 'Kick Bob') as any
    const ban = find(items, 'Ban Bob') as any
    expect(kick.danger).toBe(true)
    expect(ban.danger).toBe(true)
    kick.onSelect(); ban.onSelect()
    expect(h.kick).toHaveBeenCalledWith(u)
    expect(h.ban).toHaveBeenCalledWith(u)
  })

  it('shows only the row the viewer may use', () => {
    const items = userMenu(u, handlers(), { moderation: { canKick: false, canBan: true } })
    expect(rows(items)).toContain('Ban Bob')
    expect(rows(items)).not.toContain('Kick Bob')
  })

  it('hides them when not allowed or when moderation is absent', () => {
    expect(rows(userMenu(u, handlers(), { moderation: { canKick: false, canBan: false } })))
      .toEqual(['Profile', 'Message', 'Call', '—', 'Copy User ID'])
    expect(rows(userMenu(u, handlers()))).toEqual(['Profile', 'Message', 'Call', '—', 'Copy User ID'])
  })

  it('hides them when the handlers are missing', () => {
    const h = { openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), copyId: vi.fn() }
    expect(rows(userMenu(u, h, { moderation: { canKick: true, canBan: true } })))
      .toEqual(['Profile', 'Message', 'Call', '—', 'Copy User ID'])
  })

  it('never shows them on yourself', () => {
    const items = userMenu(u, handlers(), { isSelf: true, moderation: { canKick: true, canBan: true } })
    expect(rows(items)).toEqual(['Profile', '—', 'Copy User ID'])
  })

  it('falls back to the username when there is no display name', () => {
    const items = userMenu({ id: 'u3', username: 'carol' }, handlers(), { moderation: { canKick: true, canBan: false } })
    expect(rows(items)).toContain('Kick carol')
  })
})

describe('userMenu Roles entry', () => {
  const base: UserMenuHandlers = {
    openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), copyId: vi.fn(),
  }
  const u = { id: 'u1' }
  const labels = (items: MenuItem[]) => items.map(i => ('sep' in i ? '---' : (i as MenuAction).label))
  const sub: MenuItem[] = [{ label: 'Mod', check: true }]

  it('is absent by default', () => {
    expect(labels(userMenu(u, { ...base, roles: () => sub }))).not.toContain('Roles')
  })
  it('is absent when the flag is set but there is no handler', () => {
    expect(labels(userMenu(u, base, { roles: true }))).not.toContain('Roles')
  })
  it('is absent when the handler exists but the flag does not', () => {
    expect(labels(userMenu(u, { ...base, roles: () => sub }, { roles: false }))).not.toContain('Roles')
  })
  it('hands the submenu over unevaluated, so it follows live state', () => {
    let n = 0
    const live = () => { n++; return [{ label: 'Mod', check: n > 1 }] as MenuItem[] }
    const items = userMenu(u, { ...base, roles: live }, { roles: true })
    expect(n).toBe(0)
    const roles = items.find(i => (i as MenuAction).label === 'Roles') as MenuAction
    expect((resolveSubmenu(roles)[0] as MenuAction).check).toBe(false)
    expect((resolveSubmenu(roles)[0] as MenuAction).check).toBe(true)
  })
  it('appears with flag and handler, before the separator and Copy User ID', () => {
    const items = userMenu(u, { ...base, roles: () => sub }, { roles: true })
    const l = labels(items)
    expect(l).toContain('Roles')
    expect(l.indexOf('Roles')).toBeLessThan(l.indexOf('---'))
    expect(l[l.length - 1]).toBe('Copy User ID')
    const roles = items.find(i => (i as MenuAction).label === 'Roles') as MenuAction
    // The function itself, not its result: the flyout re-reads it while it is open.
    expect(typeof roles.submenu).toBe('function')
    expect(resolveSubmenu(roles)).toBe(sub)
    expect(roles.icon).toBeTruthy()
  })
})
