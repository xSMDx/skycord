/**
 * The in-call toasts for a music state change, as a pure function of the
 * state before and after. Only the channel you are listening to speaks, and
 * only when it was already there: a new channel has its own open sound, and
 * the first snapshot of a call is not news.
 *
 * The list is in push order. The toast stack shows the LAST one in front, so
 * the reason a song changed (a failure, a vote) comes after "Now playing".
 */
import type { MusicChannelView } from './useMusic'
import type { CallPerson } from './callMusic'

export interface MusicNotice { text: string; image: string | null }

/** Why Autoplay went quiet. */
const STOPPED: Record<NonNullable<MusicChannelView['autoplayNote']>, string> = {
  'ran-out': 'Autoplay ran out of songs',
  'no-answer': 'Autoplay stopped: no answer from the private music db',
  idle: 'Autoplay stopped: nobody touched the music for 3 hours',
}

const sameChange = (a: MusicChannelView['lastChange'], b: MusicChannelView['lastChange']): boolean =>
  a === b || (!!a && !!b && a.why === b.why && a.votes === b.votes && a.listeners === b.listeners && a.failed === b.failed)

export const musicNotices = (
  prev: readonly MusicChannelView[],
  next: readonly MusicChannelView[],
  listeningTo: string | null,
  people: readonly CallPerson[],
): MusicNotice[] => {
  if (!listeningTo) return []
  const was = prev.find(c => c.id === listeningTo)
  const now = next.find(c => c.id === listeningTo)
  if (!was || !now) return []

  const songChanged = (was.now?.id ?? null) !== (now.now?.id ?? null)
  // A state that repeats the last change (someone queued a song meanwhile)
  // must not announce it twice.
  const fresh = songChanged || !sameChange(was.lastChange, now.lastChange)
  const out: MusicNotice[] = []
  const lc = now.lastChange

  if (songChanged && now.now) {
    const s = now.now
    const adder = people.find(p => p.id === s.addedBy)?.name
    const parts = [`Now playing in ${now.name}`, s.title ?? 'a link']
    if (s.artist) parts.push(s.artist)
    if (adder) parts.push(`added by ${adder}`)
    // The first of its songs says what it goes on from; after that the word is enough.
    if (s.addedBy === null) {
      parts.push(was.now?.addedBy !== null && now.autoplaySeed ? `Autoplay, songs like ${now.autoplaySeed}` : 'Autoplay')
    }
    out.push({ text: parts.join(' · '), image: s.cover ?? null })
  }
  // Last, because the toast stack puts the newest in front and hides the body of
  // every toast behind it: the reason for a change (a failure, a vote) is the
  // one that must stay readable. This is the one place that owns the order;
  // onMusicState pushes the list as it comes.
  if (fresh && lc?.why === 'failed' && lc.failed) out.push({ text: lc.failed, image: null })
  if (fresh && lc?.why === 'vote') {
    out.push({ text: `Skipped by vote · ${lc.votes} of ${lc.listeners}`, image: null })
  }
  if (now.autoplayNote && now.autoplayNote !== was.autoplayNote) out.push({ text: STOPPED[now.autoplayNote], image: null })
  return out
}
