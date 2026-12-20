import { describe, it, expect } from 'vitest'
import type { WireRole } from '../useApi'
import { pingableRoles, roleByName } from '../roleMentions'

const role = (name: string, position: number, extra: Partial<WireRole> = {}): WireRole => ({
  id: name, name, color: null, position, permissions: '0',
  hoist: false, mentionable: false, isEveryone: false, ...extra,
})
const everyone = role('@everyone', 0, { isEveryone: true, mentionable: true })
const mods = role('Mods', 3, { mentionable: true })
const staff = role('Staff', 2)
const dev = role('Dev', 1, { mentionable: true })
const list = [mods, staff, dev, everyone]

describe('pingableRoles', () => {
  it('without the permission, only mentionable roles, in rank order, never @everyone', () => {
    expect(pingableRoles(list, false).map(r => r.name)).toEqual(['Mods', 'Dev'])
  })

  it('with Mention @everyone, every role, even one that does not allow mentions', () => {
    expect(pingableRoles(list, true).map(r => r.name)).toEqual(['Mods', 'Staff', 'Dev'])
  })

  it('keeps the order it was given, which is rank order', () => {
    expect(pingableRoles([dev, mods], true).map(r => r.name)).toEqual(['Dev', 'Mods'])
  })

  it('an unloaded server has no roles to offer', () => {
    expect(pingableRoles(undefined, true)).toEqual([])
    expect(pingableRoles([], true)).toEqual([])
  })
})

describe('roleByName', () => {
  it('finds a role ignoring case', () => {
    expect(roleByName(list, 'mods')).toBe(mods)
    expect(roleByName(list, 'MODS')).toBe(mods)
  })

  it('is null for a name nobody has, and for @everyone', () => {
    expect(roleByName(list, 'Nope')).toBeNull()
    expect(roleByName(list, '@everyone')).toBeNull()
    expect(roleByName(undefined, 'Mods')).toBeNull()
  })
})
