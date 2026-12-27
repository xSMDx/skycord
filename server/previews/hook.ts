/**
 * The one seam between the Message model and the preview service. The model
 * calls messageSaved; whoever makes previews registers a listener. It imports
 * only types, so the model pulls in no network code, no socket and no cycle,
 * and with previews off nothing is registered at all.
 */

import type { IMessage } from '../models/Message'

export type SavedMessage = Pick<IMessage, '_id' | 'conversationId' | 'kind' | 'authorId' | 'content' | 'attachments'>
type Listener = (msg: SavedMessage, how: 'new' | 'edit') => void

let current: Listener | null = null

export const onMessageSaved = (listener: Listener | null): void => { current = listener }

/** Never throws: a preview must not turn a saved message into an error. */
export const messageSaved = (msg: SavedMessage, how: 'new' | 'edit'): void => {
  try {
    current?.(msg, how)
  } catch (err) {
    console.error('[previews] could not start:', (err as Error).name)
  }
}
