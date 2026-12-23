/**
 * Server Settings → Members: the order and the search, kept out of the page so
 * they can be tested without mounting it.
 *
 * The search folds names the same way as the member list's own search
 * (memberFilter.ts), so a name typed without its accents finds the same people
 * in both places.
 */
import { fold } from './memberFilter'

type Person = {
  id: string
  username: string
  displayName?: string | null
  isOwner: boolean
  roles: string[]
}

const nameOf = (m: Person) => m.displayName || m.username

/**
 * Owner first, then by highest rank (highest first), then by display name
 * ignoring case and accents, then by id so equal names never swap places.
 *
 * `rankOf` is the caller's: the page reads rank from the live role list, so a
 * reorder made a second ago already counts. Each member's rank is read once.
 * Returns a new array; the store's list is never sorted in place.
 */
export const sortMembers = <T extends Person>(list: T[], rankOf: (m: T) => number): T[] => {
  const rank = new Map(list.map(m => [m, rankOf(m)] as const))
  const key = new Map(list.map(m => [m, fold(nameOf(m))] as const))
  return [...list].sort((a, b) =>
    Number(b.isOwner) - Number(a.isOwner)
    || rank.get(b)! - rank.get(a)!
    || key.get(a)!.localeCompare(key.get(b)!, 'en')
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * The members a search and a role filter leave. The query matches the display
 * name or the username anywhere in it; `roleId` keeps only that role's
 * holders. A blank query and no role keep everyone.
 */
export const filterMembers = <T extends Person>(list: T[], query: string, roleId: string | null): T[] => {
  const q = fold(query.trim())
  return list.filter(m =>
    (!roleId || m.roles.includes(roleId))
    && (!q || fold(m.displayName ?? '').includes(q) || fold(m.username).includes(q)))
}
