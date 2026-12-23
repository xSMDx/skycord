// Pure rules for shared music channels: turn order, skip votes and who may
// control playback. No I/O; the music state machine and socket handlers call in.

export type LoopMode = 'off' | 'song' | 'queue'

export interface MusicSettings {
  autoplay: boolean
  takeTurns: boolean
  perPerson: number
  control: 'listeners' | 'call'
  voteSkip: boolean
}

export const DEFAULT_MUSIC_SETTINGS: MusicSettings = {
  autoplay: true,
  takeTurns: true,
  perPerson: 10,
  control: 'listeners',
  voteSkip: true,
}

/** Votes a skip needs for this many listeners. 0 means skip instantly. */
export function votesNeeded(listeners: number): number {
  return listeners <= 2 ? 0 : Math.ceil(listeners / 2)
}

/**
 * Up-next order when people take turns. Pinned entries keep their slots; the
 * rest are dealt out round-robin across people, whoever played longest ago
 * first (never played = first, ties by who added earliest). Returns a new array.
 */
export function orderUpNext<T extends { entryId: string; addedBy: string | null; addedAt: number; pinned: boolean }>(
  queue: T[],
  lastPlayed: ReadonlyMap<string, number>,
): T[] {
  // Songs nobody added (Autoplay's) are one more "person" with no turn behind them.
  const groups = new Map<string | null, T[]>()
  for (const entry of queue) {
    if (entry.pinned) continue
    const list = groups.get(entry.addedBy)
    if (list) list.push(entry)
    else groups.set(entry.addedBy, [entry])
  }
  const people = [...groups.entries()]
  for (const [, list] of people) list.sort((a, b) => a.addedAt - b.addedAt)
  const played = (who: string | null) => (who === null ? undefined : lastPlayed.get(who)) ?? -Infinity
  people.sort(([whoA, a], [whoB, b]) => {
    const pa = played(whoA)
    const pb = played(whoB)
    if (pa !== pb) return pa < pb ? -1 : 1
    return a[0].addedAt - b[0].addedAt
  })

  const dealt: T[] = []
  for (let round = 0; dealt.length < queue.length; round++) {
    let any = false
    for (const [, list] of people) {
      if (round < list.length) {
        dealt.push(list[round])
        any = true
      }
    }
    if (!any) break
  }

  let next = 0
  return queue.map((entry) => (entry.pinned ? entry : dealt[next++]))
}

/** Whether someone already in the call may control this channel. */
export function canControl(i: { control: 'listeners' | 'call'; listening: boolean; manageMusic: boolean }): boolean {
  return i.manageMusic || i.control === 'call' || i.listening
}

/** Skip straight away, or open a vote. */
export function decideSkip(i: { listeners: number; voteSkip: boolean; bypass: boolean }): 'now' | 'vote' {
  if (i.bypass || !i.voteSkip || votesNeeded(i.listeners) === 0) return 'now'
  return 'vote'
}

export function nextLoop(mode: LoopMode): LoopMode {
  return mode === 'off' ? 'song' : mode === 'song' ? 'queue' : 'off'
}

/** A song Autoplay may go on from: who sings it, as well as is known. Nothing about who added it. */
export interface Seed {
  artist: string
  /** Their name in Latin letters, when the source has it. */
  latinArtist: string | null
  /** The source's own id for them. */
  artistId: string | null
}
