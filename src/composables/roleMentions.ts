import type { WireRole } from './useApi'

/**
 * The roles the composer's `@` list may offer.
 *
 * A role is offered when it allows mentions, or when the author holds Mention
 * @everyone (which reaches any role, mentionable or not). @everyone itself is
 * never offered here: it has its own entry. The server decides who is actually
 * pinged; this only keeps the list honest.
 *
 * Order is the order given, which is rank order (highest first).
 */
export const pingableRoles = (roles: WireRole[] | undefined, canPingAll: boolean): WireRole[] =>
  (roles ?? []).filter(r => !r.isEveryone && (canPingAll || r.mentionable))

/** A role by the name written in a `<@&Name>` token, ignoring case. @everyone is not addressable this way. */
export const roleByName = (roles: WireRole[] | undefined, name: string): WireRole | null => {
  const want = name.trim().toLowerCase()
  return (roles ?? []).find(r => !r.isEveryone && r.name.toLowerCase() === want) ?? null
}
