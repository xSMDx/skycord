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
