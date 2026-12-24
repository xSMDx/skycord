/**
 * Saving an edit to a message.
 */
import type { Message } from '@/types'

type Ack = { ok: boolean; error?: string }

const MAY_NOT_SEND = 'You cannot send messages here'

/**
 * Show an edit at once and take it back if the server refuses it: an edit that
 * only looks saved stays on the author's screen until the next reload.
 *
 * `send` is null when there is nothing to send it to. Resolves to what to tell
 * the person when it was refused, otherwise null.
 */
export const saveEdit = async (
  list: Message[],
  msg: { id: number; content: string },
  send: (() => Promise<Ack>) | null,
): Promise<string | null> => {
  const shown = list.find(m => m.id === msg.id)
  const before = shown && { content: shown.content, edited: shown.edited }
  if (shown) { shown.content = msg.content; shown.edited = true }
  if (!send) return null
  const ack = await send()
  if (ack.ok) return null
  // Only while it still shows what was typed: a newer text is left alone.
  if (shown && before && shown.content === msg.content) Object.assign(shown, before)
  return ack.error === MAY_NOT_SEND
    ? 'Your edit was not saved: you cannot send messages here'
    : 'Your edit was not saved'
}
