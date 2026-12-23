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
  for (const e of c.queue) if (e.addedBy !== null && !adders.includes(e.addedBy)) adders.push(e.addedBy)
  if (adders.length < 2) return null
  return `Taking turns: ${adders.map(id => nameOf(id, people)).join(', ')}`
}

/** What Autoplay will do here, under its switch; switched off, what it is for. */
export const autoplayText = (c: MusicChannelView): string =>
  c.autoplay && c.loop !== 'off' ? 'Waits while loop is on'
    : c.autoplay && c.autoplaySeed ? `After the queue: songs like ${c.autoplaySeed}`
    : 'Keeps the music going when the queue runs out'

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

/** Whether to offer "Skip too": a vote is open, I may act, and I have not voted. */
export const showVoteBanner = (c: MusicChannelView, me: string, canControl: boolean): boolean =>
  !!c.vote && canControl && !c.vote.voters.includes(me)

/** The skip button's count while a vote is open: "1/3". Null otherwise. */
export const skipCount = (c: MusicChannelView): { votes: number; needed: number; text: string } | null =>
  c.vote ? { votes: c.vote.voters.length, needed: c.vote.needed, text: `${c.vote.voters.length}/${c.vote.needed}` } : null

/**
 * "Plays when the skip passes": the first song in Up next is held in place and
 * was added by someone who has voted, so it is the one that comes on when the
 * vote carries. Null in every other case.
 */
export const skipPassNote = (c: MusicChannelView): string | null => {
  const first = c.queue[0]
  if (!c.vote || !first?.pinned || first.addedBy === null || !c.vote.voters.includes(first.addedBy)) return null
  return 'Plays when the skip passes'
}

/** One played song, as the History endpoint sends it. A link has no tags and no URL. */
export interface HistoryEntry {
  kind: 'library' | 'catalog' | 'link'
  ref: string | null
  title: string | null
  artist: string | null
  durationSec: number | null
  /** Null for a song Autoplay chose. */
  addedBy: string | null
  playedAt: string
  /** A library song's own small cover; null for anything else. */
  cover?: string | null
  /** A private music db song's cover, when the API knows it has one. */
  coverPath?: string | null
}

/** "4 min ago", "Yesterday": how long ago a song played. Empty for a bad date. */
export const whenText = (iso: string, nowMs: number): string => {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const sec = Math.max(0, Math.floor((nowMs - t) / 1000))
  if (sec < 60) return 'Just now'
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`
  if (sec < 172800) return 'Yesterday'
  return `${Math.floor(sec / 86400)} days ago`
}

/** What a History row says. The adder is left out when they are not in the call; `autoplay` when there was none. */
export const historyRow = (
  e: HistoryEntry, people: readonly CallPerson[], nowMs: number,
): { title: string; artist: string | null; by: string | null; autoplay: boolean; when: string } => ({
  title: e.title ?? 'a link',
  artist: e.artist ?? null,
  by: people.find(p => p.id === e.addedBy)?.name ?? null,
  autoplay: e.addedBy === null,
  when: whenText(e.playedAt, nowMs),
})

/**
 * Whether Skip is live: a song is playing, and I may change the channel or I
 * added that song (whoever added it skips it alone, like Remove).
 */
export const canSkipMusic = (c: MusicChannelView, me: string, canControl: boolean): boolean =>
  !!c.now && (canControl || c.now.addedBy === me)

/**
 * Whether `me` may close the channel: whoever opened it, or anyone who has
 * control. The server's `music:close` rule, so the Close button is disabled
 * exactly where the server would refuse.
 */
export const canCloseMusic = (c: MusicChannelView, me: string, canControl: boolean): boolean =>
  c.createdBy === me || canControl
