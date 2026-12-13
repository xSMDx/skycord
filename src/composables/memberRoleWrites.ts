import { useApi } from './useApi'
import { useServers } from './useServers'
import { useServerRoles } from './serverRoles'

/**
 * Set a member's whole role list: show it at once, save, put it back if refused.
 *
 * `next` is the FULL list because setMemberRoles replaces rather than merges.
 * What is restored on failure is captured BEFORE the optimistic write, then
 * the error is re-thrown so the caller can toast it.
 */
export const setMemberRolesOptimistic = async (sid: string, uid: string, next: string[]): Promise<void> => {
  const { setMemberRolesApi } = useApi()
  const { membersByServer, applyMemberRoles } = useServers()
  const { rolesByServer } = useServerRoles()

  const rankOf = (ids: string[]) => {
    const list = rolesByServer.value[sid] ?? []
    const ps = ids
      .map(id => list.find(r => r.id === id)?.position)
      .filter((p): p is number => p !== undefined)
    return ps.length ? Math.max(...ps) : -1
  }

  const m = membersByServer.value[sid]?.find(x => x.id === uid)
  const before = m ? [...m.roles] : []
  const beforeRank = m ? m.highestPosition : -1

  applyMemberRoles(sid, uid, next, rankOf(next))
  try {
    await setMemberRolesApi(sid, uid, next)
  } catch (e) {
    applyMemberRoles(sid, uid, before, beforeRank)
    throw e
  }
}
