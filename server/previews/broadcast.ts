/**
 * Sends `message:previews` to everyone in the conversation, the author too:
 * their app does not have the previews either. The event carries the whole
 * list, so arriving twice does no harm.
 */

import { getIO } from '../sockets/chatSocket'
import type { SavedMessage } from './hook'
import { wirePreviews, type LinkPreview } from './types'

export const sendPreviews = (msg: SavedMessage, previews: LinkPreview[]): void => {
  const io = getIO()
  if (!io) return
  const rooms = msg.kind === 'channel' ? [`chan:${msg.conversationId}`]
    : msg.kind === 'group' ? [`group:${msg.conversationId}`]
      : msg.conversationId.split('_').map(id => `user:${id}`)
  io.to(rooms).emit('message:previews', { messageId: msg._id.toString(), previews: wirePreviews(previews) })
}
