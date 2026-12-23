/**
 * When Autoplay looks for a song, and what happens to the one it finds.
 *
 * `check` is called after every broadcast of a room, so it sees every change a
 * channel can go through, and works out from the channel as it is now whether a
 * song is wanted. What to play is autoplayPick.ts's question; the channel's own
 * facts are musicState.ts's.
 */
import type { AutoplayContext, AutoplayNote, MusicRooms, Source, Track } from './musicState'
import { MusicHistory } from '../models/MusicHistory'
import { NoAnswer, pickNext } from '../utils/autoplayPick'
import { capsFromEnv } from '../utils/musicLimits'
import { autoplaySearch, autoplaySong, autoplayTop, singerMemory } from '../utils/musicSearch'
import { similarSingers } from '../utils/similarMusic'
import { songKey } from '../utils/songNames'

/** How long a channel may be silent before it says why. */
export const LATE_MS = 15_000
/** When to ask again after a question the source did not answer: while a song plays, and in silence. */
export const AGAIN_MS = 30_000
export const AGAIN_SILENT_MS = 4_000

export interface AutoplayDeps {
  rooms: MusicRooms
  /** Whether the source can be asked right now. */
  ready(): boolean
  /** A song to go on with, null for none, or 'no-answer' when the source could not be asked. Ended early, its answer is not used. */
  pick(room: string, ctx: AutoplayContext, signal: AbortSignal): Promise<Source | null | 'no-answer'>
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
  /** Runs after a question the source did not answer, until it is asked again. */
  again: ReturnType<typeof setTimeout> | null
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
    if (w.again) clearTimeout(w.again)
    w.again = null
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
      w = { room, channelId, song, asking: null, done: false, again: null, clock: null }
      this.wants.set(k, w)
      if (song === null) {
        const mine = w
        mine.clock = setTimeout(() => this.giveUp(mine, 'no-answer'), LATE_MS)
        mine.clock.unref?.()
      }
    }
    if (!this.d.ready()) {
      w.asking?.abort()
      w.asking = null
      return
    }
    if (!w.asking && !w.done && !w.again) void this.ask(w)
  }

  private async ask(w: Want): Promise<void> {
    const asking = w.asking = new AbortController()
    let found: Source | null | 'no-answer' = null
    try {
      found = await this.d.pick(w.room, this.d.rooms.autoplayContext(w.room, w.channelId)!, asking.signal)
    } catch {
      // Not the reason: it can carry an address or a member's search.
      console.warn('[music] Autoplay could not choose a song')
    }
    // Dropped, or asked again, while this one was being answered.
    if (w.asking !== asking) return
    w.asking = null
    // Nothing is known yet, so nothing is over: a silent channel's clock runs on.
    if (found === 'no-answer') {
      w.again = setTimeout(() => { w.again = null; this.look(w.room, w.channelId) }, w.song === null ? AGAIN_SILENT_MS : AGAIN_MS)
      w.again.unref?.()
      return
    }
    w.done = true
    const given = found && this.d.rooms.givePick(w.room, w.channelId, found)
    if (given?.ok) {
      this.drop(w)
      if (!given.now) return
      this.d.changed(w.room)
      this.d.start(w.room, w.channelId, given.now)
    } else if (w.song === null) {
      this.giveUp(w, 'ran-out')
    }
  }

  /** The channel is silent and stays so: say why. */
  private giveUp(w: Want, why: AutoplayNote): void {
    this.drop(w)
    this.d.rooms.endAutoplay(w.room, w.channelId, why)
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
const playedBefore = async (room: string): Promise<{ ids: string[]; songs: string[] }> => {
  if (!room.startsWith('voice:')) return { ids: [], songs: [] }
  try {
    const doc = await MusicHistory.findOne({ voiceChannelId: room.slice('voice:'.length) }).select('entries').lean()
    const entries = (doc?.entries ?? []).filter(e => e.kind !== 'link')
    return {
      ids: entries.flatMap(e => (e.kind === 'catalog' && e.ref ? [e.ref] : [])),
      songs: entries.map(e => songKey(e.title ?? '', e.artist ?? '')).filter(Boolean),
    }
  } catch {
    return { ids: [], songs: [] }
  }
}

/** Choose a song for a channel, with the real services. */
export const pickForRoom: AutoplayDeps['pick'] = async (room, ctx, signal) => {
  // One wait for all the starting songs together, not one each.
  const until = Date.now() + waitFor(ctx.remainingMs)
  const before = await playedBefore(room)
  try {
    const track = await pickNext(
      {
        ...ctx,
        playedIds: new Set([...ctx.playedIds, ...before.ids]),
        playedSongs: new Set([...ctx.playedSongs, ...before.songs]),
        maxDurationSec: capsFromEnv().maxDurationSec,
      },
      {
        similar: seed => similarSingers(seed, Math.max(0, until - Date.now()), signal),
        search: q => autoplaySearch(q, signal),
        top: artistId => autoplayTop(artistId, signal),
        memory: singerMemory,
        random: Math.random,
      },
    )
    return track && !signal.aborted ? autoplaySong(track) : null
  } catch (e) {
    if (e instanceof NoAnswer) return 'no-answer'
    throw e
  }
}
