/** A History row's replay and heart, and the person drawn beside a song. */
import { heartPlan, type HeartPlan } from './musicSearchLogic'
import { avatarFor } from '@/composables/useAvatar'
import type { CallPerson } from '@/composables/callMusic'
import type { HistoryEntry } from '@/composables/musicControl'
import type { MusicSource } from '@/composables/useMusic'

/**
 * What puts a played song back in the queue, or null when nothing can: a
 * link's address is never kept, and the server queues a library track only for
 * its owner (who is the one that added it).
 */
export const replaySource = (e: Pick<HistoryEntry, 'kind' | 'ref' | 'addedBy'>, me: string): MusicSource | null => {
  if (!e.ref) return null
  if (e.kind === 'catalog') return { source: { kind: 'catalog', id: e.ref } }
  return e.kind === 'library' && e.addedBy === me ? { trackId: e.ref } : null
}

/** The heart a played song can have, by the card's own rule. A link's address is never kept, so none. */
export const historyHeart = (e: Pick<HistoryEntry, 'kind' | 'ref' | 'addedBy'>, me: string): HeartPlan | null => heartPlan(e, me)

/** The heart's name, on the card and on a History row. */
export const heartName = (title: string, liked: boolean): string =>
  `${liked ? 'Remove' : 'Save'} ${title} ${liked ? 'from' : 'to'} Liked songs`

/** Their name and picture, or null for someone no longer in the call: the card knows only those in it. */
export const personOf = (id: string | null | undefined, people: readonly CallPerson[]): { name: string; src: string } | null => {
  const name = people.find(p => p.id === id)?.name
  return name ? { name, src: avatarFor(name) } : null
}
