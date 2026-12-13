import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'

const setMemberRolesApi = vi.fn()
vi.mock('../useApi', () => ({ useApi: () => ({ setMemberRolesApi, listRolesApi: vi.fn() }) }))

const membersByServer = ref<Record<string, any[]>>({})
const applyMemberRoles = vi.fn((sid: string, uid: string, roles: string[], hp: number) => {
  const m = membersByServer.value[sid]?.find(x => x.id === uid)
  if (m) { m.roles = [...roles]; m.highestPosition = hp }
})
vi.mock('../useServers', () => ({ useServers: () => ({ membersByServer, applyMemberRoles }) }))

const { useServerRoles } = await import('../serverRoles')
const { setMemberRolesOptimistic } = await import('../memberRoleWrites')

const r = (id: string, position: number) => ({
  id, name: id, color: null, position, permissions: '0', hoist: false, mentionable: false, isEveryone: false,
})

beforeEach(() => {
  setMemberRolesApi.mockReset(); applyMemberRoles.mockClear()
  useServerRoles().rolesByServer.value = { s1: [r('admin', 5), r('mod', 3)] }
  membersByServer.value = { s1: [{ id: 'u1', roles: ['mod'], highestPosition: 3 }] }
})

describe('setMemberRolesOptimistic', () => {
  it('applies the new roles and their rank at once, then calls the API', async () => {
    let seenDuringCall: any
    setMemberRolesApi.mockImplementation(async () => { seenDuringCall = { ...membersByServer.value.s1[0] }; return { ok: true } })
    await setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin'])
    expect(setMemberRolesApi).toHaveBeenCalledWith('s1', 'u1', ['mod', 'admin'])
    expect(seenDuringCall.roles).toEqual(['mod', 'admin'])
    expect(seenDuringCall.highestPosition).toBe(5)
  })

  it('ranks -1 for an empty set', async () => {
    setMemberRolesApi.mockResolvedValue({ ok: true })
    await setMemberRolesOptimistic('s1', 'u1', [])
    expect(applyMemberRoles).toHaveBeenCalledWith('s1', 'u1', [], -1)
  })

  it('restores the previous roles and rank on failure, and re-throws', async () => {
    setMemberRolesApi.mockRejectedValue(new Error('nope'))
    await expect(setMemberRolesOptimistic('s1', 'u1', ['admin'])).rejects.toThrow('nope')
    expect(membersByServer.value.s1[0].roles).toEqual(['mod'])
    expect(membersByServer.value.s1[0].highestPosition).toBe(3)
  })
})

describe('setMemberRolesOptimistic, overlapping ticks', () => {
  const deferred = () => {
    let resolve!: (v: any) => void, reject!: (e: any) => void
    const p = new Promise<any>((a, b) => { resolve = a; reject = b })
    return { p, resolve, reject }
  }
  const flush = () => new Promise(r => setTimeout(r, 0))
  const state = () => ({ ...membersByServer.value.s1[0] })

  const twoTicks = () => {
    const a = deferred(), b = deferred()
    setMemberRolesApi.mockReturnValueOnce(a.p).mockReturnValueOnce(b.p)
    const pa = setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin'])
    const pb = setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin', 'vip'])
    return { a, b, pa, pb }
  }
  beforeEach(() => { useServerRoles().rolesByServer.value = { s1: [r('admin', 5), r('mod', 3), r('vip', 1)] } })

  it('(a) A fails, B succeeds: ends on B', async () => {
    const { a, b, pa, pb } = twoTicks()
    a.reject(new Error('no'))
    await expect(pa).rejects.toThrow('no')
    await flush()
    b.resolve({ ok: true })
    await pb
    expect(state().roles).toEqual(['mod', 'admin', 'vip'])
    expect(state().highestPosition).toBe(5)
  })

  it('(b) A succeeds, B fails: ends on A', async () => {
    const { a, b, pa, pb } = twoTicks()
    a.resolve({ ok: true })
    await pa
    await flush()
    b.reject(new Error('no'))
    await expect(pb).rejects.toThrow('no')
    expect(state().roles).toEqual(['mod', 'admin'])
    expect(state().highestPosition).toBe(5)
  })

  it('(c) both fail: ends on the original', async () => {
    const { a, b, pa, pb } = twoTicks()
    a.reject(new Error('x'))
    await expect(pa).rejects.toThrow('x')
    await flush()
    b.reject(new Error('y'))
    await expect(pb).rejects.toThrow('y')
    expect(state().roles).toEqual(['mod'])
    expect(state().highestPosition).toBe(3)
  })

  it('(d) sends in click order: B waits for A to settle', async () => {
    const { a, b, pa, pb } = twoTicks()
    await flush()
    expect(setMemberRolesApi).toHaveBeenCalledTimes(1)
    expect(setMemberRolesApi).toHaveBeenLastCalledWith('s1', 'u1', ['mod', 'admin'])
    a.resolve({ ok: true })
    await pa
    await flush()
    expect(setMemberRolesApi).toHaveBeenCalledTimes(2)
    expect(setMemberRolesApi).toHaveBeenLastCalledWith('s1', 'u1', ['mod', 'admin', 'vip'])
    b.resolve({ ok: true })
    await pb
  })

  it('(e) rank ignores a role id the store does not know', async () => {
    setMemberRolesApi.mockResolvedValue({ ok: true })
    await setMemberRolesOptimistic('s1', 'u1', ['vip', 'ghost'])
    expect(applyMemberRoles).toHaveBeenCalledWith('s1', 'u1', ['vip', 'ghost'], 1)
    await setMemberRolesOptimistic('s1', 'u1', ['ghost'])
    expect(applyMemberRoles).toHaveBeenLastCalledWith('s1', 'u1', ['ghost'], -1)
  })
})
