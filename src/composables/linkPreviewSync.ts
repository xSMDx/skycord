/**
 * Puts a `message:previews` event onto the message it belongs to.
 *
 * The previews are made after the message was sent, so they arrive on their
 * own. They can also arrive before the message has its database id (your own
 * message carries a temporary one until the send returns), so an event that
 * finds nothing is tried again for a short while and then dropped: a later
 * history load brings the previews anyway.
 */
import type { LinkPreview } from '@/types'
import { useMessages } from './useMessages'

const RETRY_MS = 250
const GIVE_UP_MS = 10_000

/** One waiting event per message: the newest. */
const waiting = new Map<string, ReturnType<typeof setTimeout>>()

/** Every copy, through the store's own proxies so the change is seen. */
const apply = (messageId: string, previews: LinkPreview[]): boolean => {
  const { dmMessages, groupMessages, serverMessages } = useMessages()
  let found = false
  for (const store of [dmMessages, groupMessages, serverMessages]) {
    for (const list of Object.values(store.value)) {
      for (const message of list) {
        if (message.dbId !== messageId) continue
        found = true
        if (previews.length) message.previews = previews
        else delete message.previews
      }
    }
  }
  return found
}

const attempt = (messageId: string, previews: LinkPreview[], left: number): void => {
  waiting.delete(messageId)
  if (apply(messageId, previews) || left <= 0) return
  waiting.set(messageId, setTimeout(() => attempt(messageId, previews, left - RETRY_MS), RETRY_MS))
}

export const receivePreviews = (event: unknown): void => {
  const { messageId, previews } = (event ?? {}) as { messageId?: unknown; previews?: unknown }
  if (typeof messageId !== 'string' || !messageId || !Array.isArray(previews)) return
  clearTimeout(waiting.get(messageId))
  attempt(messageId, previews.filter(p => !!p && typeof p === 'object') as LinkPreview[], GIVE_UP_MS)
}
