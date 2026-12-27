import { ref } from 'vue'
import { useApi, type WireRole } from './useApi'

/**
 * Every server's roles, as the server last said they were.
 *
 * One copy, kept live by `role:created|updated|deleted`, so a screen showing a
 * role cannot keep drawing one that a second moderator has renamed, recoloured
 * or deleted. It holds CONFIRMED state only: the Roles page edits a copy of its
 * own and reads this to put a refused edit back.
 *
 * A server's entry exists only once its list has been fetched. Events for a
 * server nobody has loaded are dropped rather than starting a partial list,
 * which would read as "this server has one role".
 */
export const rolesByServer = ref<Record<string, WireRole[]>>({})

/** Which account the store holds: a list asked for before a reset is not kept. */
let account = 0

/** Forget every server's roles: the account that loaded them signed out. */
export const resetServerRoles = (): void => { account++; rolesByServer.value = {} }

/** Highest first, @everyone last — the order the hierarchy is drawn in. */
export const byRank = (a: WireRole, b: WireRole): number =>
  (a.isEveryone ? 1 : 0) - (b.isEveryone ? 1 : 0) || b.position - a.position
  // Ties by id, as the server sorts ({ position: -1, _id: 1 }): ObjectId hex order is _id order.
  || a.id.localeCompare(b.id)

/** Insert or replace one role by id, keeping the list in rank order. */
export const upsertRole = (list: WireRole[], role: WireRole): WireRole[] =>
  [...list.filter(r => r.id !== role.id), role].sort(byRank)

export const dropRole = (list: WireRole[], roleId: string): WireRole[] =>
  list.filter(r => r.id !== roleId)

export const useServerRoles = () => {
  const { listRolesApi } = useApi()

  const loadServerRoles = async (sid: string) => {
    const asked = account
    const { roles } = await listRolesApi(sid)
    if (asked !== account) return
    rolesByServer.value[sid] = [...roles].sort(byRank)
  }

  const applyRole = (sid: string, role: WireRole) => {
    const list = rolesByServer.value[sid]
    if (!list || !role?.id) return
    rolesByServer.value[sid] = upsertRole(list, role)
  }

  const removeRole = (sid: string, roleId: string) => {
    const list = rolesByServer.value[sid]
    if (!list) return
    rolesByServer.value[sid] = dropRole(list, roleId)
  }

  /** Every role's position, by id, after roles moved. Unknown ids are ignored. */
  const applyPositions = (sid: string, positions: Record<string, number>) => {
    const list = rolesByServer.value[sid]
    if (!list || !positions) return
    rolesByServer.value[sid] = list
      .map(r => (typeof positions[r.id] === 'number' ? { ...r, position: positions[r.id] } : r))
      .sort(byRank)
  }

  /** Replace a server's whole list with the server's answer to a reorder. */
  const setOrder = (sid: string, roles: WireRole[]) => {
    if (!rolesByServer.value[sid]) return
    rolesByServer.value[sid] = [...roles].sort(byRank)
  }

  /** Forget a server — left, removed or deleted. */
  const forgetServerRoles = (sid: string) => { delete rolesByServer.value[sid] }

  return { rolesByServer, loadServerRoles, applyRole, removeRole, applyPositions, setOrder, forgetServerRoles }
}
