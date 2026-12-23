import type { WireRole } from './useApi'

/**
 * The Roles page's save queue: every edit is a PATCH, debounced per role.
 *
 * Three properties, each of which the page relied on and the inline version it
 * replaces did not have:
 *
 *   1. **Edits MERGE.** Edits to one role inside the debounce are folded into
 *      one body, field by field, the later value winning per field. Keeping
 *      only the last body dropped a permission toggle whenever a rename
 *      followed it inside 400 ms — and the screen kept showing it as saved.
 *   2. **One role's PATCHes go out in order.** A save that fires while the
 *      previous one for the same role is still in flight waits for it.
 *      Otherwise a slow request could land after a newer one and put the older
 *      value back on the server, with nothing on screen to say so.
 *   3. **A refusal names what it refused.** `onError` receives the body that
 *      did not save, so the page can put exactly those fields back to what the
 *      server last confirmed rather than leaving a refused change on screen.
 */
export type RoleBody = Partial<Pick<WireRole, 'name' | 'color' | 'permissions' | 'hoist' | 'mentionable'>>
export type RoleField = keyof RoleBody

export interface RoleSaverOptions {
  delay: number
  send: (roleId: string, body: RoleBody) => Promise<{ role: WireRole }>
  /** The server's copy after a save that went through. */
  onSaved?: (role: WireRole) => void
  /** A save that did not go through, with the body it carried. */
  onError: (roleId: string, body: RoleBody, error: unknown) => void
}

export const createRoleSaver = ({ delay, send, onSaved, onError }: RoleSaverOptions) => {
  const timers   = new Map<string, ReturnType<typeof setTimeout>>()
  const pending  = new Map<string, RoleBody>()
  const inFlight = new Map<string, { body: RoleBody; done: Promise<void> }>()

  const fire = async (roleId: string) => {
    timers.delete(roleId)
    // Wait out the previous request for this role before sending the next,
    // and read the pending body only then, so it carries everything typed
    // while the earlier one was on the wire.
    while (inFlight.has(roleId)) await inFlight.get(roleId)!.done
    const body = pending.get(roleId)
    if (!body) return
    pending.delete(roleId)

    const done = (async () => {
      try {
        const { role } = await send(roleId, body)
        onSaved?.(role)
      } catch (e) {
        onError(roleId, body, e)
      }
    })()
    inFlight.set(roleId, { body, done })
    await done
    inFlight.delete(roleId)
  }

  const save = (roleId: string, body: RoleBody) => {
    pending.set(roleId, { ...pending.get(roleId), ...body })
    clearTimeout(timers.get(roleId))
    timers.set(roleId, setTimeout(() => { void fire(roleId) }, delay))
  }

  /**
   * Fields of this role the server has not confirmed yet — waiting out the
   * debounce or on the wire. A live update from somebody else must not
   * overwrite these on screen, or it would undo what the person is typing.
   */
  const unsettled = (roleId: string): Set<RoleField> => new Set([
    ...Object.keys(pending.get(roleId) ?? {}),
    ...Object.keys(inFlight.get(roleId)?.body ?? {}),
  ] as RoleField[])

  /** Drop everything queued for a role — it was deleted. */
  const forget = (roleId: string) => {
    clearTimeout(timers.get(roleId))
    timers.delete(roleId)
    pending.delete(roleId)
  }

  /** Leaving the page. Queued edits still go out; nothing is lost on close. */
  const flushAll = () => {
    for (const roleId of [...timers.keys()]) {
      clearTimeout(timers.get(roleId))
      void fire(roleId)
    }
  }

  return { save, unsettled, forget, flushAll }
}
