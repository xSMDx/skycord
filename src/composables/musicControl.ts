/**
 * Pure helpers for a shared music channel: who may control it, and the
 * short lines that explain a vote or the turn order. No socket, no state, so
 * they test on their own.
 */
import type { MusicChannelView } from './useMusic'
import type { CallPerson } from './callMusic'

export type LoopMode = 'off' | 'song' | 'queue'

/**
 * Whether `me` may change this channel: Manage music anywhere, anyone in the
 * call when the channel is open to it, otherwise only people listening.
 */
export const canControlMusic = (c: MusicChannelView, me: string, manageMusic: boolean): boolean =>
  manageMusic || c.control === 'call' || c.listeners.includes(me)

const nameOf = (id: string, people: readonly CallPerson[]): string =>
  people.find(p => p.id === id)?.name ?? 'Someone'

const joinNames = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/** "Nima and Sam want to skip · 1 more vote", or null with no vote open. */
export const voteText = (c: MusicChannelView, people: readonly CallPerson[]): string | null => {
  if (!c.vote) return null
  const names = c.vote.voters.map(id => nameOf(id, people))
  const more = Math.max(1, c.vote.needed - c.vote.voters.length)
  const verb = names.length === 1 ? 'wants' : 'want'
  return `${joinNames(names)} ${verb} to skip · ${more} more vote${more === 1 ? '' : 's'}`
}

/**
 * "Taking turns: Nima, Sam, Bea": each person with a song in Up next, once,
 * in the order their first song comes. Null when there is no ordering to
 * explain: turns off, shuffle on, or fewer than two people waiting.
 */
export const turnsText = (c: MusicChannelView, people: readonly CallPerson[]): string | null => {
  if (!c.fairOrder || c.shuffle) return null
  const adders: string[] = []
  for (const e of c.queue) if (!adders.includes(e.addedBy)) adders.push(e.addedBy)
  if (adders.length < 2) return null
  return `Taking turns: ${adders.map(id => nameOf(id, people)).join(', ')}`
}

/** The loop button's cycle: off, then the song, then the queue, then off. */
export const nextLoop = (mode: LoopMode): LoopMode =>
  mode === 'off' ? 'song' : mode === 'song' ? 'queue' : 'off'

/**
 * Where "Play next" moves a queued entry: just after the leading run of
 * pinned entries, so several play-nexts stack in the order they were made.
 * The first loose entry gets `run` too: moving it there keeps it in place and
 * pins it (the server pins every move). Null when the entry is already inside
 * that run, or is not queued.
 */
export const playNextIndex = (queue: readonly { id: string; pinned: boolean }[], entryId: string): number | null => {
  const at = queue.findIndex(e => e.id === entryId)
  if (at < 0) return null
  let run = 0
  while (run < queue.length && queue[run].pinned) run++
  return at < run ? null : run
}
