import { describe, it, expect, vi } from 'vitest'
import { userMenu } from '../userMenu'
import { isAction, isSeparator, type MenuItem } from '../../useContextMenu'

const u = { id: 'u2', username: 'bob', displayName: 'Bob' }
const handlers = () => ({
  openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), copyId: vi.fn(),
  kick: vi.fn(), ban: vi.fn(),
})
const rows = (i: MenuItem[]) => i.map(x => (isSeparator(x) ? '—' : isAction(x) ? x.label : '(other)'))
const find = (i: MenuItem[], label: string) => i.find(x => isAction(x) && x.label === label)

describe('userMenu moderation rows', () => {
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
