/**
 * Asks the devices of a message's author what YouTube says about its links. The
 * question goes over the connections they already have and the answer comes back
 * in the acknowledgement, so there is no address anyone else could send one to.
 * The first usable answer counts. It never rejects.
 */

import type { Socket } from 'socket.io'
import { getIO } from '../sockets/chatSocket'
import type { SavedMessage } from './hook'
import { readPosterAnswer, type PosterAnswer } from './poster'
import type { YouTubeLink } from './youtube'

const ANSWER_MS = 20_000

export const askPoster = async (
  msg: SavedMessage, links: readonly YouTubeLink[], ms = ANSWER_MS,
): Promise<(PosterAnswer | null)[] | null> => {
  try {
    const sockets = await getIO()!.in(`user:${msg.authorId}`).fetchSockets()
    const ask = {
      messageId: msg._id.toString(),
      links: links.map(({ videoId, listId }) => ({ videoId, listId })),
    }
    return await new Promise(done => {
      let waiting = sockets.length
      if (!waiting) done(null)
      for (const socket of sockets) {
        // With one process these are the sockets themselves, so one answer each, not a list.
        (socket as unknown as Socket).timeout(ms).emitWithAck('message:previews:ask', ask)
          .then(raw => readPosterAnswer(raw, links.length), () => null)
          .then(answer => { if (answer || --waiting === 0) done(answer) })
      }
    })
  } catch {
    return null
  }
}
