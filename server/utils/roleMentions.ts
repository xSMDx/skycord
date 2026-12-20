import { Types } from 'mongoose'
import { Role } from '../models/Role'
import { Server } from '../models/Server'

/**
 * `<@&Name>` — pinging everyone who holds a role.
 *
 * Two questions, answered once at send: which roles does the text name and may
 * this author ping them (resolveRoleMentions), and who holds them right now
 * (holdersOf). The answer is stored on the message as `mentions`, so the live
 * event, the catch-up and search all read the same people rather than each
 * re-deciding from a role list that has since changed.
 */

/**
 * The roles in this server that `names` refer to and that the author may ping.
 *
 * Matched by name, ignoring case, by a strength-2 collation so it is one query
 * rather than a regex per name. @everyone never matches: it is the one role
 * every member holds, so pinging it is what `@everyone` is for, and that has
 * its own permission and its own flag. A role that is not `mentionable` can
 * still be pinged by someone who may mention everyone — the owner counts, as
 * they hold every permission — which is `canPingAll`.
 */
export const resolveRoleMentions = async (
  serverId: Types.ObjectId | string, names: string[], canPingAll: boolean,
): Promise<Types.ObjectId[]> => {
  if (!names.length) return []
  const roles = await Role
    .find({ server: serverId, isEveryone: { $ne: true }, name: { $in: names } })
    .collation({ locale: 'en', strength: 2 })
    .select('_id mentionable')
    .lean()
  return roles.filter(r => canPingAll || r.mentionable).map(r => r._id)
}

/**
 * Everyone who holds at least one of `roleIds`, as ids. Read from the
 * side-car on the server (`memberRoles`), the same place access is resolved
 * from, so a role deleted since — whose id is still stored on an old message —
 * simply has no holders.
 */
export const holdersOf = async (
  serverId: Types.ObjectId | string, roleIds: (Types.ObjectId | string)[],
): Promise<string[]> => {
  if (!roleIds.length) return []
  const wanted = new Set(roleIds.map(String))
  const server = await Server.findById(serverId).select('memberRoles').lean()
  const out = new Set<string>()
  for (const entry of server?.memberRoles ?? []) {
    if ((entry.roles ?? []).some(r => wanted.has(r.toString()))) out.add(entry.user.toString())
  }
  return [...out]
}
