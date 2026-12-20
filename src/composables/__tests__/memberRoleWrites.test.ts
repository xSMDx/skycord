import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const setMemberRolesApi = vi.fn()
vi.mock('../useApi', () => ({ useApi: () => ({ setMemberRolesApi, listRolesApi: vi.fn() }) }))

const membersByServer = ref<Record<string, any[]>>({})
const applyMemberRoles = vi.fn((sid: string, uid: string, roles: string[], hp: number) => {
  const m = membersByServer.value[sid]?.find(x => x.id === uid)
  if (m) { m.roles = [...roles]; m.highestPosition = hp }
})
vi.mock('../useServers', () => ({ useServers: () => ({ membersByServer, applyMemberRoles }) }))

const { useServerRoles } = await import('../serverRoles')
const mrw = await import('../memberRoleWrites')
const { setMemberRolesOptimistic } = mrw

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

describe('setMemberRolesOptimistic, with the member:roles echo', () => {
  const deferred = () => {
    let resolve!: (v: any) => void
    const p = new Promise<any>(a => { resolve = a })
    return { p, resolve }
  }
  const flush = () => new Promise(r => setTimeout(r, 0))
  const state = () => ({ ...membersByServer.value.s1[0] })
  beforeEach(() => { useServerRoles().rolesByServer.value = { s1: [r('admin', 5), r('mod', 3), r('vip', 1), r('dj', 0)] } })

  /** What ChatApp's onMemberRoles does with an event. */
  const echo = (roles: string[], hp: number) => {
    if (mrw.memberRoleWritePending('s1', 'u1')) return
    applyMemberRoles('s1', 'u1', roles, hp)
  }

  it('an echo of an earlier write does not undo the queued ticks, and a third tick builds on all of them', async () => {
    const a = deferred(), b = deferred(), c = deferred()
    setMemberRolesApi.mockReturnValueOnce(a.p).mockReturnValueOnce(b.p).mockReturnValueOnce(c.p)
    const pa = setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin'])
    const pb = setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin', 'vip'])
    // The server emits before it answers: A's echo lands while B is queued.
    echo(['mod', 'admin'], 5)
    // The third tick is built from what the store shows now.
    const pc = setMemberRolesOptimistic('s1', 'u1', [...state().roles, 'dj'])
    a.resolve({ ok: true, roles: ['mod', 'admin'], highestPosition: 5 }); await pa; await flush()
    echo(['mod', 'admin', 'vip'], 5)
    b.resolve({ ok: true, roles: ['mod', 'admin', 'vip'], highestPosition: 5 }); await pb; await flush()
    c.resolve({ ok: true, roles: ['mod', 'admin', 'vip', 'dj'], highestPosition: 5 }); await pc
    expect(setMemberRolesApi).toHaveBeenLastCalledWith('s1', 'u1', ['mod', 'admin', 'vip', 'dj'])
    expect(state().roles).toEqual(['mod', 'admin', 'vip', 'dj'])
  })

  it('reports a write as pending until its chain drains', async () => {
    const a = deferred()
    setMemberRolesApi.mockReturnValueOnce(a.p)
    expect(mrw.memberRoleWritePending('s1', 'u1')).toBeFalsy()
    const pa = setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin'])
    expect(mrw.memberRoleWritePending('s1', 'u1')).toBe(true)
    expect(mrw.memberRoleWritePending('s1', 'other')).toBe(false)
    a.resolve({ ok: true }); await pa
    expect(mrw.memberRoleWritePending('s1', 'u1')).toBe(false)
  })

  it('ends on the confirmed set the server returned, not the optimistic one', async () => {
    setMemberRolesApi.mockResolvedValue({ ok: true, roles: ['mod', 'vip'], highestPosition: 3 })
    await setMemberRolesOptimistic('s1', 'u1', ['mod', 'admin'])
    expect(state().roles).toEqual(['mod', 'vip'])
    expect(state().highestPosition).toBe(3)
  })

  it('has ChatApp ignore the echo while a write is pending', () => {
    const src = readFileSync(resolve(__dirname, '../../views/ChatApp.vue'), 'utf8')
    const at = src.indexOf("socketOn('onMemberRoles'")
    expect(at).toBeGreaterThan(-1)
    expect(src.slice(at, at + 400)).toMatch(/memberRoleWritePending\(p\.serverId, p\.userId\)\)\s*return/)
  })
})
