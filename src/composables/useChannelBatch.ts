/**
 * One song into a channel's queue, and the answer to it: the app's half of a
 * batch (channelBatch has the loop).
 *
 * It sends the way a click does (`queueMusic`, at the end) and then waits for
 * what the server will say. There is no acknowledgement, so the answer is read
 * from the state: the song shows in the channel, or a refusal arrives for it,
 * or nothing does within QUEUE_ANSWER_MS. Entries are claimed as they are
 * found, so the same song twice in a batch is two entries and not one.
 */
import { watch } from 'vue'
import { music, queueMusic, clearMusicError, type MusicSource } from './useMusic'
import { entryIds, findAdded, claimedEntries } from '@/components/music/musicSearchLogic'
import type { Settled } from './channelBatch'

/** How long a send waits to be seen (my pick: a little over the card's own six). */
export const QUEUE_ANSWER_MS = 8000

export interface QueueToChannel {
  channelId: string
  source: MusicSource
  want: { ref: string | null; kind: string }
  me: string
  /** Called just before the send: whoever owns this refusal says so here. */
  onSend?: () => void
}

export const queueToChannel = (o: QueueToChannel): Promise<Settled & { entryId?: string; position?: number | null }> =>
  new Promise(resolve => {
    const first = music.channels.find(c => c.id === o.channelId)
    if (!first) { resolve({ ok: false, reason: 'That music channel is gone.' }); return }
    const before = entryIds(first)
    const stops: Array<() => void> = []
    let timer: ReturnType<typeof setTimeout> | null = null
    let over = false
    const finish = (r: Settled & { entryId?: string; position?: number | null }): void => {
      if (over) return
      over = true
      stops.forEach(s => s())
      if (timer) clearTimeout(timer)
      resolve(r)
    }
    stops.push(watch(
      () => music.channels.find(c => c.id === o.channelId),
      ch => {
        if (!ch) { finish({ ok: false, reason: 'That music channel is gone.' }); return }
        const found = findAdded(ch, before, o.want, o.me, claimedEntries)
        if (!found) return
        claimedEntries.add(found.entryId)
        setTimeout(() => claimedEntries.delete(found.entryId), 15_000)
        finish({ ok: true, entryId: found.entryId, position: found.position })
      },
      { deep: true, flush: 'sync' },
    ))
    stops.push(watch(() => music.error, e => {
      if (!e) return
      // A refusal about another channel is that channel's.
      if (music.errorChannelId !== null && music.errorChannelId !== o.channelId) return
      finish({ ok: false, reason: e })
    }, { flush: 'sync' }))
    timer = setTimeout(() => finish({ ok: false, reason: 'The channel did not answer.' }), QUEUE_ANSWER_MS)
    // Whatever was refused before is not this send's answer.
    clearMusicError()
    o.onSend?.()
    queueMusic(o.channelId, o.source, 'end')
  })
