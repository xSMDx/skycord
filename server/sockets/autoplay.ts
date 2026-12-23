/**
 * When Autoplay looks for a song, and what happens to the one it finds.
 *
 * `check` is called after every broadcast of a room, so it sees every change a
 * channel can go through, and works out from the channel as it is now whether a
 * song is wanted. What to play is autoplayPick.ts's question; the channel's own
 * facts are musicState.ts's.
 */
import type { AutoplayContext, MusicRooms, Source, Track } from './musicState'
import { MusicHistory } from '../models/MusicHistory'
import { pickNext } from '../utils/autoplayPick'
import { capsFromEnv } from '../utils/musicLimits'
import { autoplaySearch, autoplaySong, autoplayTop, singerMemory } from '../utils/musicSearch'
import { similarSingers } from '../utils/similarMusic'

/** How long a channel may be silent before it says there is nothing to play. */
export const LATE_MS = 15_000

export interface AutoplayDeps {
  rooms: MusicRooms
  /** Whether the source can be asked right now. */
  ready(): boolean
  /** A song to go on with, or null for none. Ended early, its answer is not used. */
  pick(room: string, ctx: AutoplayContext, signal: AbortSignal): Promise<Source | null>
  /** The room changed and has to be told. */
  changed(room: string): void
  /** Tell the music service to play the song a silent channel just started. */
  start(room: string, channelId: string, now: Track): void
}

/** One stretch of a channel wanting a song: while this song plays, or in the silence after it. */
interface Want {
  room: string
  channelId: string
  /** The entry that plays, or null in silence. */
  song: string | null
  /** The question being answered. */
  asking: AbortController | null
  /** Asked, and nothing came of it. The next song asks again. */
  done: boolean
  /** Runs in silence only. */
  clock: ReturnType<typeof setTimeout> | null
}

export class Autoplay {
  private readonly wants = new Map<string, Want>()

  constructor(private readonly d: AutoplayDeps) {}

  /** Look at every channel of a room: ask where a song is wanted, stop asking where it no longer is. */
  check(room: string): void {
    const here = new Set(this.d.rooms.channelIds(room))
    for (const w of [...this.wants.values()]) if (w.room === room && !here.has(w.channelId)) this.drop(w)
    for (const channelId of here) this.look(room, channelId)
  }

  /** A channel closed. */
  stop(room: string, channelId: string): void {
    const w = this.wants.get(this.key(room, channelId))
    if (w) this.drop(w)
  }

  clear(): void {
    for (const w of [...this.wants.values()]) this.drop(w)
  }

  private key(room: string, channelId: string): string { return `${room}\u0000${channelId}` }

  private drop(w: Want): void {
    w.asking?.abort()
    w.asking = null
    if (w.clock) clearTimeout(w.clock)
    w.clock = null
    this.wants.delete(this.key(w.room, w.channelId))
  }

  private look(room: string, channelId: string): void {
    const k = this.key(room, channelId)
    let w = this.wants.get(k)
    if (!this.d.rooms.wantsPick(room, channelId)) {
      if (w) this.drop(w)
      return
    }
    const song = this.d.rooms.get(room, channelId)!.now?.entryId ?? null
    // Another song: who was heard last, who was skipped and how long there is
    // to wait have all changed, so the old question is about something else.
    if (w && w.song !== song) { this.drop(w); w = undefined }
    if (!w) {
      w = { room, channelId, song, asking: null, done: false, clock: null }
      this.wants.set(k, w)
      if (song === null) {
        const mine = w
        mine.clock = setTimeout(() => this.giveUp(mine), LATE_MS)
        mine.clock.unref?.()
      }
    }
    if (!this.d.ready()) {
      w.asking?.abort()
      w.asking = null
      return
    }
    if (!w.asking && !w.done) void this.ask(w)
  }

  private async ask(w: Want): Promise<void> {
    const asking = w.asking = new AbortController()
    let found: Source | null = null
    try {
      found = await this.d.pick(w.room, this.d.rooms.autoplayContext(w.room, w.channelId)!, asking.signal)
    } catch {
      // Not the reason: it can carry an address or a member's search.
      console.warn('[music] Autoplay could not choose a song')
    }
    // Dropped, or asked again, while this one was being answered.
    if (w.asking !== asking) return
    w.asking = null
    w.done = true
    const given = found && this.d.rooms.givePick(w.room, w.channelId, found)
    if (given?.ok) {
      this.drop(w)
      if (!given.now) return
      this.d.changed(w.room)
      this.d.start(w.room, w.channelId, given.now)
    } else if (w.song === null) {
      this.giveUp(w)
    }
  }

  /** The channel is silent and stays so: say why. */
  private giveUp(w: Want): void {
    this.drop(w)
    this.d.rooms.endAutoplay(w.room, w.channelId, 'ran-out')
    this.d.changed(w.room)
  }
}

/** Kept back from the song's remaining time, for finding the song once the singers are known. */
const FINDING_MS = 20_000
const SHORTEST_WAIT_MS = 3_000
const LONGEST_WAIT_MS = 5 * 60_000
/** When nobody knows how long the song is. */
const UNKNOWN_WAIT_MS = 30_000

const waitFor = (remainingMs: number | null): number =>
  remainingMs === null ? UNKNOWN_WAIT_MS : Math.min(LONGEST_WAIT_MS, Math.max(SHORTEST_WAIT_MS, remainingMs - FINDING_MS))

/** What the voice channel played lately, from before this music channel was opened. Best effort: without it a song may come round again. */
const playedBefore = async (room: string): Promise<string[]> => {
  if (!room.startsWith('voice:')) return []
  try {
    const doc = await MusicHistory.findOne({ voiceChannelId: room.slice('voice:'.length) }).select('entries').lean()
    return (doc?.entries ?? []).flatMap(e => (e.kind === 'catalog' && e.ref ? [e.ref] : []))
  } catch {
    return []
  }
}

/** Choose a song for a channel, with the real services. */
export const pickForRoom: AutoplayDeps['pick'] = async (room, ctx, signal) => {
  // One wait for all the starting songs together, not one each.
  const until = Date.now() + waitFor(ctx.remainingMs)
  const playedIds = new Set([...ctx.playedIds, ...await playedBefore(room)])
  const track = await pickNext(
    { ...ctx, playedIds, maxDurationSec: capsFromEnv().maxDurationSec },
    {
      similar: seed => similarSingers(seed, Math.max(0, until - Date.now()), signal),
      search: q => autoplaySearch(q, signal),
      top: artistId => autoplayTop(artistId, signal),
      memory: singerMemory,
      random: Math.random,
    },
  )
  return track && !signal.aborted ? autoplaySong(track) : null
}
