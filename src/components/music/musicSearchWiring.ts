/**
 * The few things the search panel, the channel card and the call rail share
 * that need the app's state: whose refusal the channel last showed, which links
 * are on their way, and when what was saved or hearted here is forgotten. (The rules themselves are in
 * musicSearchLogic.ts, which stays free of app state so node can run it.)
 */
import { watch } from 'vue'
import { library, libraryEvents } from '@/composables/useMusicLibrary'
import { useAuth } from '@/composables/useAuth'
import { music } from '@/composables/useMusic'
import { refusals, createSendGuard, forgetAll, forgetTrack, snapshotSaves, refreshSaves } from './musicSearchLogic'

export { refusals }
/** Links on their way. Here and not in a panel: closing the search must not let one go twice. */
export const linkSends = createSendGuard()

let searchIds = 0
/** A search panel's own id, taken once when it opens: a new panel never inherits an old refusal. */
export const nextSearchId = (): number => ++searchIds

libraryEvents.deleted.add(id => forgetTrack(id))
libraryEvents.asked.add(q => (q.trim() ? undefined : snapshotSaves()))
watch(() => library.tracks.map(t => `${t.id}:${t.likedAt ?? ''}`).join(), () => refreshSaves(library.tracks))
watch(() => useAuth().user.value?.id, () => { forgetAll(); linkSends.clear() }, { flush: 'sync' })
watch(() => music.error, e => {
  if (!e) { refusals.cleared(); return }
  refusals.arrived()
  const by = refusals.owner.value
  if (typeof by === 'number') linkSends.refused(by)
}, { flush: 'sync' })
