import { describe, it, expect } from 'vitest'
import { sortMembers, filterMembers } from '../membersPage'
import type { ServerMember } from '../useServers'

const m = (id: string, o: Partial<ServerMember> = {}): ServerMember => ({
  id, username: id, displayName: '', avatar: null, avatarCrop: null, status: 'online',
  isOwner: false, highestPosition: -1, roles: [], ...o,
})
const ids = (list: ServerMember[]) => list.map(x => x.id)
const byField = (x: ServerMember) => x.highestPosition

describe('sortMembers', () => {
  it('puts the owner first, even below everyone else in rank', () => {
    const list = [m('mod', { highestPosition: 5 }), m('owner', { isOwner: true }), m('admin', { highestPosition: 9 })]
    expect(ids(sortMembers(list, byField))).toEqual(['owner', 'admin', 'mod'])
  })

  it('orders everyone else by highest rank, highest first', () => {
    const list = [m('none'), m('low', { highestPosition: 1 }), m('high', { highestPosition: 7 })]
    expect(ids(sortMembers(list, byField))).toEqual(['high', 'low', 'none'])
  })

  it('ranks by what rankOf says, not by the stored field', () => {
    // The page derives rank from the live role list; a stale highestPosition
    // must not decide the order.
    const live: Record<string, number> = { a: 1, b: 8 }
    const list = [m('a', { highestPosition: 9 }), m('b', { highestPosition: 0 })]
    expect(ids(sortMembers(list, x => live[x.id]))).toEqual(['b', 'a'])
  })

  it('breaks a rank tie by display name, ignoring case', () => {
    // Code-unit order would put "Bob" and "Carl" before "alice".
    const list = [m('c', { displayName: 'Carl' }), m('a', { displayName: 'alice' }), m('b', { displayName: 'Bob' })]
    expect(ids(sortMembers(list, byField))).toEqual(['a', 'b', 'c'])
  })

  it('uses the username for someone with no display name', () => {
    const list = [m('zed'), m('x', { displayName: 'Anna' }), m('bert')]
    expect(ids(sortMembers(list, byField))).toEqual(['x', 'bert', 'zed'])
  })

  it('returns a new array and leaves the store list as it was', () => {
    const list = [m('b'), m('a')]
    const out = sortMembers(list, byField)
    expect(out).not.toBe(list)
    expect(ids(list)).toEqual(['b', 'a'])
  })
})

describe('filterMembers', () => {
  const list = [
    m('owner', { displayName: 'Sky Owner', isOwner: true, roles: ['mods'] }),
    m('renee', { displayName: 'Renée', roles: ['mods', 'djs'] }),
    m('bob', { roles: ['djs'] }),
    m('alice', { displayName: 'Alice W' }),
  ]

  it('returns everyone for an empty or blank query and no role', () => {
    expect(ids(filterMembers(list, '', null))).toEqual(['owner', 'renee', 'bob', 'alice'])
    expect(ids(filterMembers(list, '   ', null))).toEqual(['owner', 'renee', 'bob', 'alice'])
  })

  it('matches the display name, ignoring case', () => {
    expect(ids(filterMembers(list, 'ALICE w', null))).toEqual(['alice'])
  })

  it('matches the username too', () => {
    expect(ids(filterMembers(list, 'ren', null))).toEqual(['renee'])
    expect(ids(filterMembers(list, 'BOB', null))).toEqual(['bob'])
  })

  it('folds accents, as the member list search does', () => {
    expect(ids(filterMembers(list, 'renée', null))).toEqual(['renee'])
    expect(ids(filterMembers([m('x', { displayName: 'Renée' })], 'renee', null))).toEqual(['x'])
  })

  it('keeps only the holders of the chosen role', () => {
    expect(ids(filterMembers(list, '', 'djs'))).toEqual(['renee', 'bob'])
  })

  it('applies the query and the role together', () => {
    expect(ids(filterMembers(list, 'sky', 'mods'))).toEqual(['owner'])
    expect(ids(filterMembers(list, 'bob', 'mods'))).toEqual([])
  })

  it('returns nobody for a role no one holds', () => {
    expect(filterMembers(list, '', 'nobody-has-this')).toEqual([])
  })
})
