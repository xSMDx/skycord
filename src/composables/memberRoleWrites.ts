import { useApi } from './useApi'
import { useServers } from './useServers'
import { useServerRoles } from './serverRoles'

/**
 * One member's write chain. `confirmed` is what the server last accepted (or
 * what the store held when the chain went from idle to busy); `pending` counts
 * writes issued and not yet settled.
 */
interface Chain {
  tail:          Promise<void>
  pending:       number
  confirmed:     string[]
  confirmedRank: number
}
const chains = new Map<string, Chain>()

/**
 * True while writes for this member are still in flight or queued. The server
 * emits `member:roles` before it answers the PUT, so an echo of an earlier
 * write lands while a later one is queued; applying it would put the member
 * back to a set the user has already moved past. ChatApp skips such events,
 * and the chain applies the confirmed set itself once it drains.
 */
export const memberRoleWritePending = (sid: string, uid: string): boolean =>
  (chains.get(`${sid}:${uid}`)?.pending ?? 0) > 0

/**
 * Set a member's whole role list: show it at once, save, put it back if refused.
 *
 * `next` is the FULL list because setMemberRoles replaces rather than merges,
 * so two requests out of order would be last-writer-wins on the server. Writes
 * for one member therefore go out one at a time, in click order. Each call
 * still shows its own set immediately.
 *
 * A refusal is re-thrown so the caller can toast it. The store is put back to
 * the last CONFIRMED set, and only once the chain has drained: while a later
 * write is queued, that write settles the state, and restoring here would wipe
 * its optimistic change (or bring back a role the server already refused).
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

  const key = `${sid}:${uid}`
  let chain = chains.get(key)
  if (!chain) {
    const m = membersByServer.value[sid]?.find(x => x.id === uid)
    chain = {
      tail: Promise.resolve(), pending: 0,
      confirmed: m ? [...m.roles] : [], confirmedRank: m ? m.highestPosition : -1,
    }
    chains.set(key, chain)
  }
  const c = chain

  c.pending++
  applyMemberRoles(sid, uid, next, rankOf(next))

  const run = c.tail.then(async () => {
    let ok = false
    try {
      const res = await setMemberRolesApi(sid, uid, next)
      c.confirmed = Array.isArray(res?.roles) ? [...res.roles] : [...next]
      c.confirmedRank = typeof res?.highestPosition === 'number' ? res.highestPosition : rankOf(c.confirmed)
      ok = true
    } catch (e) {
      if (c.pending === 1) applyMemberRoles(sid, uid, c.confirmed, c.confirmedRank)
      throw e
    } finally {
      c.pending--
      if (c.pending === 0) {
        // Ends on the server's confirmed truth: echoes were ignored while the
        // chain was busy, so this is where the store learns the final answer.
        if (ok) applyMemberRoles(sid, uid, c.confirmed, c.confirmedRank)
        if (chains.get(key) === c) chains.delete(key)
      }
    }
  })
  c.tail = run.catch(() => {})
  return run
}
