import { canEditRole, type EditableRole, type Viewer } from './roleEditing'

/**
 * Pure rules for reordering roles on the Roles page. `ids` is every role except
 * @everyone, highest first: the same list PUT /servers/:sid/roles/order takes.
 */

/** The roles this viewer may move: not @everyone, and ones they may edit at all. */
export const movableIds = (me: Viewer, roles: EditableRole[]): Set<string> =>
  new Set(roles.filter(r => !r.base && canEditRole(me, r)).map(r => r.id))

/** `id` taken out and put just above `beforeId`; null puts it last. */
export const moveBefore = (ids: string[], id: string, beforeId: string | null): string[] => {
  const rest = ids.filter(x => x !== id)
  if (beforeId === null) return [...rest, id]
  const at = rest.indexOf(beforeId)
  if (at < 0) return [...ids]
  rest.splice(at, 0, id)
  return rest
}

/** One step up (-1) or down (1), or null when it would leave the list or cross a role the viewer cannot move. */
export const moveBy = (ids: string[], id: string, delta: -1 | 1, movable: Set<string>): string[] | null => {
  const from = ids.indexOf(id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= ids.length) return null
  if (!movable.has(id) || !movable.has(ids[to])) return null
  const next = [...ids]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

/** True when every role the viewer cannot move is still at its own index. */
export const keepsTop = (before: string[], after: string[], movable: Set<string>): boolean =>
  before.length === after.length && before.every((id, i) => movable.has(id) || after[i] === id)
