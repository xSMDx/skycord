import { describe, it, expect, vi } from 'vitest'
import { userMenu, type UserMenuHandlers } from '../userMenu'
import { resolveSubmenu, type MenuItem, type MenuAction } from '../../useContextMenu'

const base: UserMenuHandlers = {
  openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), copyId: vi.fn(),
}
const u = { id: 'u1' }
const labels = (items: MenuItem[]) => items.map(i => ('sep' in i ? '---' : (i as MenuAction).label))
const sub: MenuItem[] = [{ label: 'Mod', check: true }]

describe('userMenu Roles entry', () => {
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
