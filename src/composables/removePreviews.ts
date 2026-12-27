/**
 * Takes link previews off a message, for the card's X and the message menu.
 *
 * The card stays until the server has answered: the server also sends everyone
 * a `message:previews` event, and dropping the card here as well means it
 * leaves even when this device's socket is down. Both are safe to apply twice.
 */
import type { Message } from '@/types'
import { useApi } from './useApi'
import { useMessages } from './useMessages'
import { pushToast } from './useToasts'

const drop = (messageId: string, previewId: string): void => {
  const { dmMessages, groupMessages, serverMessages } = useMessages()
  for (const store of [dmMessages, groupMessages, serverMessages]) {
    for (const list of Object.values(store.value)) {
      for (const message of list) {
        if (message.dbId !== messageId || !message.previews) continue
        const left = message.previews.filter(p => p.id !== previewId)
        if (left.length) message.previews = left
        else delete message.previews
      }
    }
  }
}

const ask = async (messageId: string, previewId: string): Promise<boolean> => {
  try { await useApi().removePreview(messageId, previewId) } catch { return false }
  drop(messageId, previewId)
  return true
}

const failed = () => pushToast("Couldn't remove the preview.", { tone: 'warn' })

export const removePreview = async (messageId: string, previewId: string): Promise<boolean> => {
  const ok = await ask(messageId, previewId)
  if (!ok) failed()
  return ok
}

/** Every preview of a message, one request at a time, and one toast at most. */
export const removePreviewsOf = async (msg: Message): Promise<void> => {
  const { dbId } = msg
  if (!dbId) return
  let ok = true
  for (const id of (msg.previews ?? []).map(p => p.id)) ok = await ask(dbId, id) && ok
  if (!ok) failed()
}
