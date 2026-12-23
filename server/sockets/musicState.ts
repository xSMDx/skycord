/**
 * What music is playing in each voice room, and who is listening to what.
 *
 * Kept out of chatSocket.ts and free of any socket, so it can be tested as
 * what it is: a small state machine with awkward edges. The handlers in
 * chatSocket own authorisation and broadcasting; this owns the facts.
 *
 * Shape of the feature it serves: one voice channel holds several music
 * channels at once, and each member tunes into at most one while everyone
 * keeps talking. So "who is listening" is per music channel, not per room,
 * and a member moving between them is the common operation rather than a
 * rare one.
 */
import { randomUUID } from 'crypto'
import type { MusicCaps, Check } from '../utils/musicLimits'
import { canOpenChannel, canQueue } from '../utils/musicLimits'
import { DEFAULT_MUSIC_SETTINGS, orderUpNext, votesNeeded } from './musicRules'
import type { LoopMode, MusicSettings, Seed } from './musicRules'
import { foldName, sameName, singersIn, songKey } from '../utils/songNames'

/**
 * One thing to play, and where it comes from.
 *
 * Tagged, rather than two optional fields with a comment saying exactly one
 * is set. The tag is what makes adding a third source a compile error at
 * every place that has to learn about it — and there are more of those than
 * is obvious, because the branch that decides how playback starts used to
 * exist in three copies and they would have drifted.
 *
 * The difference between them is who chose the address. A pasted link is
 * text a member typed, and every control in music/src/urlGuard.ts exists for
 * it. A library track is an id the API resolves against a collection it
 * owns, and the address is composed by the service from its own
 * configuration, so no member-supplied text reaches the fetcher at all. A
 * private music db song is an id the API looked up for itself: what a
 * member sent is the id and nothing else, and the rest comes from the
 * lookup.
 *
 * A further kind would not necessarily reach the service — see
 * docs/music-providers.md, which is about why a streaming service cannot be
 * one of these in the way people expect.
 */
export type Source =
  | { kind: 'link'; url: string }
  | {
      kind: 'library'
      trackId: string
      title: string
      artist: string
      durationSec: number
      /**
       * Small enough to broadcast, or null. Only the playing track's cover is
       * ever sent — see view() — and resolveSource drops anything large.
       */
      cover: string | null
    }
  | {
      kind: 'catalog'
      id: string
      title: string
      artist: string
      durationSec: number | null
      /** Whether the cover route will serve one: the view gives a path, never the picture. */
      hasCover: boolean
      /**
       * The provider's own token for the song, opaque to everything here. It
       * is kept only so the song can be opened again (a seek, a step back, a
       * loop) and goes to the music service and nowhere else: never into a
       * view, a broadcast, a log line or a database document.
       */
      data: string | null
      /**
       * Who sings it, for Autoplay to go on from: the provider's id for them
       * and their name in Latin letters. Kept from clients like `data`.
       */
      artistId?: string | null
      latinArtist?: string | null
    }

export type Track = Source & {
  /** Addresses this entry for "play now", and survives the queue shifting under a click. */
  entryId: string
  /** Who added it, or null for a song Autoplay chose. */
  addedBy: string | null
  addedAt: number
  /**
   * Placed by hand ("play next", or dragged to a slot). Turn order never moves
   * a pinned entry: it keeps its place and the others are dealt around it.
   */
  pinned: boolean
}

/** Why the playing song last changed. The client words its toast from this. */
export type ChangeWhy = 'start' | 'end' | 'failed' | 'skip' | 'vote' | 'play' | 'previous'

/**
 * Why the playing song last changed, for the room to be told. `votes` and
 * `listeners` are filled only for 'vote'. `failed` is the notice for a song
 * that could not be played ("Couldn't play <title>.", or "Couldn't play that
 * link." when it has no title), and null for every other change.
 */
export interface ChangeNotice { why: ChangeWhy; votes: number; listeners: number; failed: string | null }

/** Why Autoplay is not going on, for the room to be told. With one set it stays quiet until a song is added or the switch is turned on. */
export type AutoplayNote = 'ran-out' | 'idle' | 'no-answer'

export interface MusicChannel {
  id: string
  name: string
  createdBy: string
  now: Track | null
  /** When `now` became the playing track, by this process's clock. */
  startedAt: number | null
  queue: Track[]
  /** What played before `now`, oldest first, for "previous". Capped at HISTORY. */
  history: Track[]
  listeners: Set<string>
  /**
   * When `now` was paused, by this process's clock, or null while it plays.
   * Elapsed time is read against this instead of the clock while it is set,
   * which is the whole of how a pause freezes the position.
   */
  pausedAt: number | null
  /**
   * A seek landed while paused. The music service still holds the song at
   * the old point, so resuming must start it again where the room now is
   * rather than release the hold.
   */
  movedWhilePaused: boolean
  /** Play in random order. Pinned entries still go first, and turn order waits. */
  shuffle: boolean
  loop: LoopMode
  /** Listeners who have asked to skip the playing song. Emptied on every song change. */
  votes: Set<string>
  /** Person -> when a song of theirs last started. What "longest ago" means for turns. */
  lastPlayed: Map<string, number>
  /** Why `now` last changed, for the room to be told. Null before the first song. */
  lastChange: ChangeNotice | null
  autoplay: ChannelAutoplay
}

/** What a channel knows about carrying on by itself once its queue is empty. */
interface ChannelAutoplay {
  on: boolean
  /** The next song, found early and waiting for this one to end. */
  pick: Source | null
  /** Who sang the last songs people played, newest first, with the entry each came from. Links have nobody. */
  seeds: { entryId: string; seed: Seed }[]
  /** Singers of Autoplay songs that somebody skipped here. */
  skipped: string[]
  /** Catalog ids played here, newest last. */
  played: string[]
  /** The songs played here by songKey, uploads too, newest last. */
  playedSongs: string[]
  /** When this run of Autoplay songs began, or null while people's own songs play. */
  since: number | null
  /** When a person last did anything to the channel. */
  touchedAt: number
  /** Autoplay songs that could not be played, in a row. */
  fails: number
  note: AutoplayNote | null
}

/** What a client is told. Sets become counts and arrays; nothing else leaks. */
/** One entry as a listener sees it. A bare link has no title to show. */
export interface MusicEntryView {
  /** Stable for as long as the entry exists. What "play now" names. */
  id: string
  kind: 'link' | 'library' | 'catalog'
  title: string | null
  artist: string | null
  durationSec: number | null
  /**
   * Where a catalog song's cover is fetched from (through this API, with the
   * member's own token), or null: no cover, or a kind with no path to one.
   * A library track's cover is still the inline `cover` of `now`.
   */
  coverPath: string | null
  /**
   * What the entry is, for the client to key on: the catalog id for a catalog
   * song, the library track id for a library track, null for a link (whose
   * address is already in `now.url`).
   */
  ref: string | null
  /** Null for a song Autoplay chose. */
  addedBy: string | null
  pinned: boolean
}

export interface MusicChannelView {
  id: string
  name: string
  /** Who opened it, so the client can offer them Close. */
  createdBy: string
  now: (MusicEntryView & {
    /** The link itself, for a pasted link; null for anything else. */
    url: string | null
    cover: string | null
    /**
     * How far in, in milliseconds, at the moment this view was built.
     *
     * Elapsed rather than a start timestamp, because a timestamp would be
     * read against the CLIENT's clock, and a laptop a minute fast would draw
     * every progress bar a minute ahead. The client adds its own elapsed
     * time since it received this, which is skew-free.
     */
    elapsedMs: number | null
  }) | null
  /**
   * What plays after it, in order. Inline covers are left out: only `now`
   * shows one. A catalog cover is a path, which costs nothing to send, so
   * queue entries keep theirs.
   */
  queue: MusicEntryView[]
  queued: number
  listeners: string[]
  /** Whether there is a song to go back to. */
  previous: boolean
  /** Paused for everyone. `now.elapsedMs` is then the frozen position. */
  paused?: boolean
  /**
   * Present, and true, only when the music service can pause. An older
   * service makes this absent, and a client shows no Pause without it.
   */
  pausable?: boolean
  shuffle: boolean
  loop: LoopMode
  /** The server's Take turns setting. Still true while shuffle suspends the ordering. */
  fairOrder: boolean
  control: 'listeners' | 'call'
  /** Open skip vote, or null. `needed` is how many it takes with today's listeners. */
  vote: { voters: string[]; needed: number } | null
  /** Why the song last changed; `votes` and `listeners` only for 'vote', `failed` (the notice text) only for a song that could not play. */
  lastChange: ChangeNotice | null
  /** Present, and true, only when this instance has a source Autoplay can play from. Without it a client offers no switch. */
  autoplayable?: true
  /** Whether the channel carries on with similar songs when Up next is empty. */
  autoplay: boolean
  /** The singer it would go on from ("songs like …"), or null when nobody played one yet. */
  autoplaySeed: string | null
  autoplayNote: AutoplayNote | null
}

/** What a song is picked from. For the server only. */
export interface AutoplayContext {
  /** Newest first. */
  seeds: Seed[]
  /** Who sang the last two songs, as it is written and in Latin letters. */
  recentArtists: string[]
  skippedArtists: string[]
  playedIds: string[]
  /** The same songs, and uploads, by songKey: another copy of one is no other song. */
  playedSongs: string[]
  /** Until the playing song ends: 0 in a silent channel, null when its length is not known. */
  remainingMs: number | null
}

/**
 * What a pause or resume was checked against.
 *
 * The music service is asked between the check and the commit, and a skip,
 * seek or restart can land in that gap. The commit names the ticket it was
 * checked with and is refused if the song has moved since, so a pause asked
 * for one song never freezes the next.
 */
export type PauseTicket = string

/** No real song is six hours long; past this a position is a typo or an attack. */
export const MAX_SEEK_SEC = 6 * 60 * 60

/** How many played songs a channel remembers for "previous". */
export const HISTORY = 25

/** Songs people played that Autoplay may start from, and songs it does not play again. */
export const AUTOPLAY_SEEDS = 5
export const AUTOPLAY_PLAYED = 50
/** Autoplay songs in a row that could not be played before it gives up. */
export const AUTOPLAY_MAX_FAILS = 3
/** How long it goes on with nobody touching the channel: one person asleep in a call must not play all night. */
export const AUTOPLAY_IDLE_MS = 3 * 60 * 60_000
/** Skipped singers remembered per channel. */
const AUTOPLAY_SKIPPED = 50

/** Past this far in, "previous" restarts the song — the same rule as your own player. */
export const RESTART_AFTER_MS = 3_000

/**
 * Where the cover route serves a catalog song's picture from. Only given for a
 * song whose cover the route will serve: resolveSource decides that, with the
 * same test the search results use, and the id has passed it by now.
 */
const catalogCoverPath = (id: string): string => `/music/cover/catalog/${encodeURIComponent(id)}`

/**
 * One entry as a listener sees it. Every field is named: nothing is spread
 * from the track, so a field a source gains one day (the catalog's opaque
 * `data` is the one that must never travel) cannot ride along.
 */
const entry = (t: Track): MusicEntryView => ({
  id: t.entryId,
  kind: t.kind,
  title: t.kind === 'link' ? null : t.title,
  artist: t.kind === 'link' ? null : (t.artist || null),
  durationSec: t.kind === 'link' ? null : t.durationSec,
  coverPath: t.kind === 'catalog' && t.hasCover ? catalogCoverPath(t.id) : null,
  ref: t.kind === 'catalog' ? t.id : t.kind === 'library' ? t.trackId : null,
  addedBy: t.addedBy,
  pinned: t.pinned,
})

const no = (reason: string): Check => ({ ok: false, reason })

/** Who sings a song, as it is written and in Latin letters. Nothing for a link. */
const artistLines = (s: Source): string[] =>
  s.kind === 'link' ? [] : [s.artist, s.kind === 'catalog' ? s.latinArtist ?? '' : ''].filter(Boolean)

/** Whom Autoplay could go on from after this song: nobody for a link, a nameless upload or a song of its own. */
export const seedOf = (t: Track): Seed | null => {
  if (t.addedBy === null || t.kind === 'link' || !foldName(t.artist)) return null
  return t.kind === 'catalog'
    ? { artist: t.artist, latinArtist: t.latinArtist ?? null, artistId: t.artistId ?? null }
    : { artist: t.artist, latinArtist: null, artistId: null }
}

/** Whether any singer of a song is one of these. */
const sungBy = (s: Source, lines: string[]): boolean => {
  const who = artistLines(s).flatMap(singersIn)
  return lines.flatMap(singersIn).some(a => who.some(b => sameName(a, b)))
}

/**
 * How long a music channel survives with nobody listening.
 *
 * The same reasoning as the call-end grace period: somebody closing a laptop
 * lid, switching channels, or riding out a two-second network blip has not
 * decided the music should stop. Shorter than the call one, because a music
 * channel costs a decode the whole time it exists and a call costs nothing.
 */
export const EMPTY_GRACE_MS = 30_000

export class MusicRooms {
  /** room -> channelId -> channel */
  private readonly rooms = new Map<string, Map<string, MusicChannel>>()
  private readonly pendingClose = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly caps: MusicCaps,
    /** Called when a channel is actually torn down, so the service can stop decoding. */
    private readonly onClosed: (room: string, channelId: string) => void = () => {},
    private readonly now: () => number = Date.now,
    /** Whether the music service can pause. Asked on every view, so it must be cheap. */
    private readonly canPause: () => boolean = () => false,
    private readonly opts: {
      /** Chooses the next song while shuffling. */
      random?: () => number
      /** The server's music settings, asked whenever a rule needs them. */
      settings?: (room: string) => MusicSettings
      /** Whether there is a source Autoplay can play from. Asked on every view, so it must be cheap. */
      canAutoplay?: () => boolean
      /** Called for every song that starts, to record the play, except a loop-song repeat. It does not start the service. */
      onStarted?: (room: string, channelId: string, t: Track) => void
    } = {},
  ) {}

  private settings(room: string): MusicSettings {
    return this.opts.settings?.(room) ?? DEFAULT_MUSIC_SETTINGS
  }

  // ── reading ────────────────────────────────────────────────────────────

  channelsHere(room: string): number { return this.rooms.get(room)?.size ?? 0 }

  channelsEverywhere(): number {
    let n = 0
    for (const m of this.rooms.values()) n += m.size
    return n
  }

  get(room: string, channelId: string): MusicChannel | undefined {
    return this.rooms.get(room)?.get(channelId)
  }

  /** The music channels of one room. */
  channelIds(room: string): string[] { return [...(this.rooms.get(room)?.keys() ?? [])] }

  /** Every room with a music channel, for telling them all when the service changes. */
  roomsWithMusic(): string[] { return [...this.rooms.keys()] }

  /** How far into `now`, frozen while paused. Null with nothing playing. */
  private elapsed(c: MusicChannel): number | null {
    if (c.startedAt === null) return null
    return Math.max(0, (c.pausedAt ?? this.now()) - c.startedAt)
  }

  /**
   * Whether Previous would restart the playing song (it is past three seconds
   * in) rather than step back. A restart ends nothing, so it needs no vote.
   */
  previousRestarts(room: string, channelId: string): boolean {
    const c = this.get(room, channelId)
    if (!c?.now) return false
    return (this.elapsed(c) ?? 0) > RESTART_AFTER_MS
  }

  private ticket(c: MusicChannel): PauseTicket {
    return `${c.now?.entryId ?? ''}|${c.startedAt ?? ''}|${c.pausedAt ?? ''}`
  }

  /** A new song, or the same one from the top: either way it plays. */
  private unpause(c: MusicChannel): void {
    c.pausedAt = null
    c.movedWhilePaused = false
  }

  /**
   * The payload broadcast as `music:state`. Always the FULL list, and it
   * names its room: a voice channel's audience is the whole server, so every
   * member receives every call's state and needs to know which is theirs.
   */
  view(room: string): { room: string; channels: MusicChannelView[] } {
    const here = this.rooms.get(room)
    if (!here) return { room, channels: [] }
    // Asked once per view, not per channel: it is the same service for all.
    const pausable = this.canPause()
    const autoplayable = this.canAutoplay()
    return {
      room,
      channels: [...here.values()].map(c => ({
        id: c.id,
        name: c.name,
        createdBy: c.createdBy,
        now: c.now
          ? {
              ...entry(c.now),
              url: c.now.kind === 'link' ? c.now.url : null,
              cover: c.now.kind === 'library' ? c.now.cover : null,
              elapsedMs: this.elapsed(c),
            }
          : null,
        queue: c.queue.map(entry),
        queued: c.queue.length,
        listeners: [...c.listeners],
        previous: c.history.length > 0,
        paused: c.pausedAt !== null,
        // Absent rather than false for an older service, so the field means
        // one thing: this server can pause here.
        ...(pausable ? { pausable: true } : {}),
        shuffle: c.shuffle,
        loop: c.loop,
        fairOrder: this.settings(room).takeTurns,
        control: this.settings(room).control,
        vote: c.votes.size > 0
          ? { voters: [...c.votes], needed: votesNeeded(c.listeners.size) }
          : null,
        lastChange: c.lastChange,
        ...(autoplayable ? { autoplayable: true as const } : {}),
        autoplay: c.autoplay.on,
        autoplaySeed: c.autoplay.seeds[0]?.seed.artist ?? null,
        autoplayNote: c.autoplay.note,
      })),
    }
  }

  // ── writing ────────────────────────────────────────────────────────────

  create(room: string, name: string, source: Source, by: string): Check & { id?: string } {
    const room_ok = canOpenChannel(
      { channelsHere: this.channelsHere(room), channelsEverywhere: this.channelsEverywhere() },
      this.caps,
    )
    if (!room_ok.ok) return room_ok

    let here = this.rooms.get(room)
    if (!here) { here = new Map(); this.rooms.set(room, here) }

    const id = randomUUID()
    const track: Track = { ...source, entryId: randomUUID(), addedBy: by, addedAt: this.now(), pinned: false }
    const channel: MusicChannel = {
      id, name, createdBy: by, now: null, startedAt: null, queue: [], history: [], listeners: new Set(),
      pausedAt: null, movedWhilePaused: false,
      shuffle: false, loop: 'off', votes: new Set(), lastPlayed: new Map(), lastChange: null,
      autoplay: {
        on: this.settings(room).autoplay, pick: null, seeds: [], skipped: [], played: [], playedSongs: [],
        since: null, touchedAt: this.now(), fails: 0, note: null,
      },
    }
    here.set(id, channel)
    this.setNow(room, channel, track, 'start')

    /*
     * The creator is NOT made a listener.
     *
     * Tempting, and wrong: starting a channel and tuning into it are two
     * decisions, and someone queueing something for the room may not want it
     * in their own ears. Auto-subscribing them would also mean the grace
     * period below never fires for a channel nobody actually chose.
     */
    this.armIfEmpty(room, id)
    return { ok: true, id }
  }

  /**
   * The one place a song change happens, so none of its consequences can be
   * forgotten by one of the many ways a song changes: the clock starts, a
   * pause ends (skipping while paused means "play the next one", not "queue
   * it paused"), the skip vote is over, the adder's turn is stamped, the room
   * learns why, and `onStarted` runs, which is the hook for recording a play.
   * Callers still tell the music service to play the song themselves.
   *
   * `tally` is only kept for a vote, where the toast says how many agreed.
   */
  private setNow(
    room: string,
    channel: MusicChannel,
    track: Track | null,
    why: ChangeWhy,
    tally?: { votes: number; listeners: number },
    failed: string | null = null,
  ): void {
    // A loop-song repeat plays the same entry again. It is not a new line in
    // the history, or an hour of one looped song would wipe the other 49.
    const before = channel.now?.entryId
    channel.now = track
    channel.startedAt = track ? this.now() : null
    this.unpause(channel)
    channel.votes.clear()
    channel.lastChange = {
      why,
      votes: why === 'vote' ? tally?.votes ?? 0 : 0,
      listeners: why === 'vote' ? tally?.listeners ?? 0 : 0,
      failed,
    }
    if (track) {
      if (track.addedBy !== null) channel.lastPlayed.set(track.addedBy, this.now())
      // Someone's turn just came round, so everyone else's moves up.
      this.fairOrder(room, channel)
      this.remember(channel, track)
      if (track.entryId !== before) this.opts.onStarted?.(room, channel.id, track)
    }
  }

  /** Deal Up next out by turns, when that is on and shuffle is not overriding it. */
  private fairOrder(room: string, channel: MusicChannel): void {
    if (!this.settings(room).takeTurns || channel.shuffle) return
    channel.queue = orderUpNext(channel.queue, channel.lastPlayed)
  }

  /**
   * The entry that plays next: the front one, or while shuffling the first
   * pinned one wherever it sits (a pin can be dragged to any slot), and only
   * with no pin waiting a random unpinned one.
   */
  private takeNext(channel: MusicChannel): Track | null {
    if (channel.queue.length === 0) return null
    if (!channel.shuffle) return channel.queue.shift()!
    const pin = channel.queue.findIndex(t => t.pinned)
    if (pin >= 0) return channel.queue.splice(pin, 1)[0]
    const roll = Math.floor((this.opts.random ?? Math.random)() * channel.queue.length)
    return channel.queue.splice(Math.min(channel.queue.length - 1, roll), 1)[0]
  }

  // ── Autoplay ───────────────────────────────────────────────────────────
  //
  // Which song comes next is somebody else's question (see autoplay.ts). Here
  // are only the facts it is asked from, and the place for its answer.

  private canAutoplay(): boolean { return this.opts.canAutoplay?.() ?? false }

  /** The channel, for something a person did to it. Everything a press reaches comes through here, and nothing else does. */
  private touched(room: string, channelId: string): MusicChannel | undefined {
    const channel = this.get(room, channelId)
    if (channel) channel.autoplay.touchedAt = this.now()
    return channel
  }

  /** What a song that starts means for Autoplay: who to go on from, and what not to play again. */
  private remember(channel: MusicChannel, t: Track): void {
    const a = channel.autoplay
    a.pick = null
    a.note = null
    if (t.addedBy === null) a.since ??= this.now()
    else { a.since = null; a.fails = 0 }
    if (t.kind === 'catalog') a.played = [...a.played.filter(id => id !== t.id), t.id].slice(-AUTOPLAY_PLAYED)
    const key = t.kind === 'link' ? '' : songKey(t.title, t.artist)
    if (key) a.playedSongs = [...a.playedSongs.filter(k => k !== key), key].slice(-AUTOPLAY_PLAYED)
    const seed = seedOf(t)
    if (!seed) return
    a.seeds = [{ entryId: t.entryId, seed }, ...a.seeds.filter(s => s.entryId !== t.entryId)].slice(0, AUTOPLAY_SEEDS)
  }

  /** Whether Autoplay songs have played for three hours with nobody touching anything. */
  private idle(a: ChannelAutoplay): boolean {
    return a.since !== null && this.now() - Math.max(a.since, a.touchedAt) >= AUTOPLAY_IDLE_MS
  }

  /** Whether this channel carries on by itself at the end of its queue, as it is set now. */
  private goesOn(c: MusicChannel): boolean {
    return c.autoplay.on && c.queue.length === 0 && c.loop === 'off' && c.listeners.size > 0
  }

  /** A song found for a channel that has changed since is not wanted any more. */
  private dropStalePick(c: MusicChannel): void {
    if (!this.goesOn(c)) c.autoplay.pick = null
  }

  /**
   * What plays after this song: the queue first, then the song Autoplay has
   * waiting. The only place that one becomes a track.
   */
  private nextUp(channel: MusicChannel): Track | null {
    const queued = this.takeNext(channel)
    if (queued) return queued
    const a = channel.autoplay
    const pick = a.pick
    a.pick = null
    if (!this.goesOn(channel)) return null
    if (a.fails >= AUTOPLAY_MAX_FAILS) { a.note = 'ran-out'; a.fails = 0; return null }
    if (this.idle(a)) { a.note = 'idle'; return null }
    return pick && this.ownTrack(pick)
  }

  private ownTrack(source: Source): Track {
    return { ...source, entryId: randomUUID(), addedBy: null, addedAt: this.now(), pinned: false }
  }

  setAutoplay(room: string, channelId: string, on: unknown): Check {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (typeof on !== 'boolean') return no('That is not an Autoplay setting.')
    if (!this.canAutoplay()) return no("Autoplay isn't available on this server.")
    this.touched(room, channelId)
    channel.autoplay.on = on
    channel.autoplay.note = null
    channel.autoplay.fails = 0
    this.dropStalePick(channel)
    return { ok: true }
  }

  /** Whether a song should be looked for: Autoplay would go on here, and has nothing to go on with. */
  wantsPick(room: string, channelId: string): boolean {
    const c = this.get(room, channelId)
    if (!c || !this.goesOn(c) || !this.canAutoplay()) return false
    const a = c.autoplay
    return a.seeds.length > 0 && !a.pick && !a.note && !this.idle(a)
  }

  autoplayContext(room: string, channelId: string): AutoplayContext | null {
    const c = this.get(room, channelId)
    if (!c) return null
    const length = c.now && c.now.kind !== 'link' ? c.now.durationSec : null
    return {
      seeds: c.autoplay.seeds.map(s => s.seed),
      recentArtists: [...c.history, ...(c.now ? [c.now] : [])].slice(-2).flatMap(artistLines),
      skippedArtists: [...c.autoplay.skipped],
      playedIds: [...c.autoplay.played],
      playedSongs: [...c.autoplay.playedSongs],
      remainingMs: !c.now ? 0 : length ? Math.max(0, length * 1000 - (this.elapsed(c) ?? 0)) : null,
    }
  }

  /**
   * A song was found. It waits for the playing one to end; in a silent channel
   * it starts, and `now` says so for the caller to tell the music service.
   */
  givePick(room: string, channelId: string, source: Source): Check & { now?: Track } {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!this.wantsPick(room, channelId) || sungBy(source, channel.autoplay.skipped)) return no('That song is not wanted any more.')
    if (channel.now) { channel.autoplay.pick = source; return { ok: true } }
    const track = this.ownTrack(source)
    this.setNow(room, channel, track, 'end')
    return { ok: true, now: track }
  }

  /** Nothing can be found, or the source does not answer: a silent channel says so and stays quiet. While a song plays there is nothing to say yet. */
  endAutoplay(room: string, channelId: string, note: AutoplayNote): Check {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!channel.now && channel.autoplay.on) channel.autoplay.note = note
    return { ok: true }
  }

  /** Behind the "play next" entries already stacked at the front, so they play in the order made. */
  private playNextSlot(channel: MusicChannel): number {
    let i = 0
    while (i < channel.queue.length && channel.queue[i].pinned) i++
    return i
  }

  queue(room: string, channelId: string, source: Source, by: string, at: 'end' | 'next' = 'end'): Check & { entryId?: string } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    // One of Autoplay's can be waiting here after a step back. A person's song replaces it.
    channel.queue = channel.queue.filter(t => t.addedBy !== null)
    const room_ok = canQueue(channel.queue.length, this.caps)
    if (!room_ok.ok) return room_ok
    const limit = Math.min(this.settings(room).perPerson, this.caps.queuePerChannel)
    if (channel.queue.filter(t => t.addedBy === by).length >= limit) {
      return no(`You have ${limit} song${limit === 1 ? '' : 's'} waiting in ${channel.name}.`)
    }
    const t: Track = { ...source, entryId: randomUUID(), addedBy: by, addedAt: this.now(), pinned: at === 'next' }
    if (at === 'next') {
      channel.queue.splice(this.playNextSlot(channel), 0, t)
    } else {
      channel.queue.push(t)
    }
    this.fairOrder(room, channel)
    this.dropStalePick(channel)
    return { ok: true, entryId: t.entryId }
  }

  /**
   * The service says the song is over: it played out, or it could not be
   * played (`failed`). A song on loop repeats and a loop queue takes it back,
   * but a failed one never does — repeating something that cannot play would
   * be an endless loop of errors.
   */
  ended(room: string, channelId: string, opts: { failed?: boolean } = {}): Check & { now?: Track | null } {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const failed = opts.failed === true
    const done = channel.now
    if (done && !failed && channel.loop === 'song') {
      this.setNow(room, channel, done, 'end')
      return { ok: true, now: channel.now }
    }
    this.retire(channel)
    if (done?.addedBy === null) channel.autoplay.fails = failed ? channel.autoplay.fails + 1 : 0
    let next = this.nextUp(channel)
    if (done && !failed && channel.loop === 'queue' && done.addedBy !== null) {
      /*
       * Returned AFTER the next song is taken, so Up next never grows past
       * where it was, and exempt from the channel cap and the per-person
       * limit: it was counted when it was first added, and a full queue must
       * not make a song drop out of the loop.
       */
      channel.queue.push({ ...done, entryId: randomUUID(), addedAt: this.now(), pinned: false })
      this.fairOrder(room, channel)
      // A queue of one has nothing else to play: the returned song is next.
      next ??= this.takeNext(channel)
    }
    const title = done && 'title' in done ? done.title : ''
    const notice = failed ? (title ? `Couldn't play ${title}.` : "Couldn't play that link.") : null
    this.setNow(room, channel, next, failed ? 'failed' : 'end', undefined, notice)
    return { ok: true, now: channel.now }
  }

  // ── editing the queue ──────────────────────────────────────────────────

  /** Put an entry at an exact slot. Placing it by hand pins it there. */
  move(room: string, channelId: string, entryId: string, toIndex: number): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const i = channel.queue.findIndex(t => t.entryId === entryId)
    if (i < 0) return no('That song is not in the queue any more.')
    const [t] = channel.queue.splice(i, 1)
    const to = Number.isFinite(toIndex) ? Math.trunc(toIndex) : 0
    channel.queue.splice(Math.max(0, Math.min(to, channel.queue.length)), 0, { ...t, pinned: true })
    this.fairOrder(room, channel)
    return { ok: true }
  }

  /** Take one entry out. Says who added it, so the caller can tell them. */
  remove(room: string, channelId: string, entryId: string): Check & { addedBy?: string | null } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const i = channel.queue.findIndex(t => t.entryId === entryId)
    if (i < 0) return no('That song is not in the queue any more.')
    const [t] = channel.queue.splice(i, 1)
    this.fairOrder(room, channel)
    return { ok: true, addedBy: t.addedBy }
  }

  /** Empty Up next. What is playing carries on. */
  clear(room: string, channelId: string): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    channel.queue = []
    return { ok: true }
  }

  setShuffle(room: string, channelId: string, on: boolean): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (typeof on !== 'boolean') return no('That is not a shuffle setting.')
    channel.shuffle = on
    // Turn order resumes the moment shuffle stops overriding it.
    this.fairOrder(room, channel)
    return { ok: true }
  }

  setLoop(room: string, channelId: string, mode: unknown): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (mode !== 'off' && mode !== 'song' && mode !== 'queue') return no('That is not a loop setting.')
    channel.loop = mode
    this.dropStalePick(channel)
    return { ok: true }
  }

  /** Advance to the next track. Returns what is playing now, if anything. */
  skip(room: string, channelId: string): Check & { now?: Track | null } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    // Skipping a channel that was silent is how a song queued into silence starts.
    this.advance(room, channel, channel.now ? 'skip' : 'start')
    /*
     * An empty channel is not closed here.
     *
     * Skipping the last track leaves a channel playing nothing, and that is a
     * state a listener can see and act on — queue something else. Closing it
     * under them because the queue ran dry would take the channel away mid
     * conversation about what to play next.
     */
    return { ok: true, now: channel.now }
  }

  /**
   * Leave the playing song for the next one. A song on loop is skipped like
   * any other; only a natural end repeats it. Shared by a skip and a vote that
   * passes, so the two cannot choose differently.
   */
  private advance(
    room: string,
    channel: MusicChannel,
    why: ChangeWhy,
    tally?: { votes: number; listeners: number },
  ): void {
    const left = channel.now
    this.retire(channel)
    if (left?.addedBy === null) {
      // Nobody asked for that singer: skipping them means not them, here.
      const a = channel.autoplay
      a.fails = 0
      a.skipped = [...new Set([...a.skipped, ...artistLines(left)])].slice(-AUTOPLAY_SKIPPED)
      if (a.pick && sungBy(a.pick, a.skipped)) a.pick = null
    }
    this.setNow(room, channel, this.nextUp(channel), why, tally)
  }

  /** Whether the votes in hand are enough for the people listening. One is always needed. */
  private votePasses(channel: MusicChannel): boolean {
    return channel.votes.size > 0 && channel.votes.size >= Math.max(1, votesNeeded(channel.listeners.size))
  }

  /**
   * Ask to skip the playing song, or take the request back.
   *
   * `entryId` names the song the voter was looking at. A vote that arrives
   * after the song changed is for something nobody is hearing now, so it is
   * dropped quietly rather than counted against the next song.
   */
  vote(
    room: string,
    channelId: string,
    userId: string,
    entryId?: string,
  ): Check & { voted?: boolean; passed?: boolean; now?: Track | null } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!channel.now || (entryId !== undefined && entryId !== channel.now.entryId)) {
      return { ok: true, voted: false }
    }
    if (channel.votes.delete(userId)) return { ok: true, voted: false, passed: false }
    channel.votes.add(userId)
    if (!this.votePasses(channel)) return { ok: true, voted: true, passed: false }
    this.advance(room, channel, 'vote', { votes: channel.votes.size, listeners: channel.listeners.size })
    return { ok: true, voted: true, passed: true, now: channel.now }
  }

  /**
   * Called after something that can change who may control a channel (a
   * setting, a role, someone leaving). A vote lasts only while its voter has
   * control, so the others are dropped, and a channel whose remaining votes
   * now reach the bar skips. Returns the channels that skipped.
   */
  settleVotes(
    room: string,
    eligible: (channelId: string, userId: string) => boolean,
  ): { channelId: string; now: Track | null }[] {
    const passed: { channelId: string; now: Track | null }[] = []
    for (const channel of this.rooms.get(room)?.values() ?? []) {
      for (const u of [...channel.votes]) if (!eligible(channel.id, u)) channel.votes.delete(u)
      if (!this.votePasses(channel)) continue
      this.advance(room, channel, 'vote', { votes: channel.votes.size, listeners: channel.listeners.size })
      passed.push({ channelId: channel.id, now: channel.now })
    }
    return passed
  }

  /** Put a queued song at the front, pinned: "Play now" for someone who can only vote. */
  pinNext(room: string, channelId: string, entryId: string): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const i = channel.queue.findIndex(t => t.entryId === entryId)
    if (i < 0) return no('That song is not in the queue any more.')
    const [t] = channel.queue.splice(i, 1)
    channel.queue.splice(this.playNextSlot(channel), 0, { ...t, pinned: true })
    return { ok: true }
  }

  /** Put the last song that played at the front, pinned: "Previous" for someone who can only vote. */
  pinPrevious(room: string, channelId: string): Check {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const back = channel.history.pop()
    if (!back) return no('There is no song to go back to.')
    channel.queue.splice(this.playNextSlot(channel), 0, {
      ...back, entryId: randomUUID(), addedAt: this.now(), pinned: true,
    })
    this.dropStalePick(channel)
    return { ok: true }
  }

  /**
   * Move the playing song to `sec`, for everyone. Answers with the position
   * actually used, which is what the service is told to start from.
   *
   * Whole seconds, because that is all ffmpeg is ever given (see the music
   * service's startOffset), and clamped short of the end: a seek past the
   * last second would decode nothing, report an end and skip the song,
   * which is not what dragging to the end of a bar means.
   */
  seek(room: string, channelId: string, sec: unknown): Check & { now?: Track; sec?: number; paused?: boolean } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!channel.now) return no('Nothing is playing there.')
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0 || sec > MAX_SEEK_SEC) {
      return no('That is not a point in the song.')
    }
    // A link has no length to stop short of, and a catalog song may not have one either.
    const d = channel.now.kind === 'link' ? null : channel.now.durationSec
    const at = Math.floor(d ? Math.min(sec, Math.max(0, d - 1)) : sec)
    if (channel.pausedAt !== null) {
      /*
       * Paused stays paused, at the new point.
       *
       * Measured back from the pause rather than from the clock, so the
       * frozen position IS the point asked for. Nothing is sent to the
       * service: it keeps holding the old point, and resume starts the song
       * here instead of releasing that hold.
       */
      channel.startedAt = channel.pausedAt - at * 1000
      channel.movedWhilePaused = true
      return { ok: true, now: channel.now, sec: at, paused: true }
    }
    channel.startedAt = this.now() - at * 1000
    return { ok: true, now: channel.now, sec: at, paused: false }
  }

  // ── pausing ────────────────────────────────────────────────────────────
  //
  // Each half is a check and a commit, because the music service has to be
  // asked in between: it is the thing actually holding the audio, and the
  // room is told only once it has. The check hands out a ticket and the
  // commit refuses if the song moved while the service was being asked.

  /** Whether `now` can be paused, without pausing it. */
  pauseCheck(room: string, channelId: string): Check & { ticket?: PauseTicket } {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!channel.now) return no('Nothing is playing there.')
    if (channel.pausedAt !== null) return no('It is already paused.')
    return { ok: true, ticket: this.ticket(channel) }
  }

  /** Freeze `now` where it is. With a ticket, only if nothing moved since the check. */
  pause(room: string, channelId: string, ticket?: PauseTicket): Check {
    const ask = this.pauseCheck(room, channelId)
    if (!ask.ok) return ask
    if (ticket !== undefined && ticket !== ask.ticket) return no('The song changed while pausing it. Try again.')
    this.touched(room, channelId)!.pausedAt = this.now()
    return { ok: true }
  }

  /**
   * Whether `now` can be resumed, and how.
   *
   * `restart` says the service no longer holds the room's point — a seek
   * moved it while paused — so the song has to be started at `sec` rather
   * than released. `sec` is the frozen point in whole seconds, which is also
   * where a service that lost the song (restarted, say) starts it again.
   */
  resumeCheck(room: string, channelId: string): Check & { ticket?: PauseTicket; now?: Track; sec?: number; restart?: boolean } {
    const channel = this.get(room, channelId)
    if (!channel) return no('That music channel is gone.')
    if (!channel.now) return no('Nothing is playing there.')
    if (channel.pausedAt === null) return no('It is not paused.')
    return {
      ok: true,
      ticket: this.ticket(channel),
      now: channel.now,
      sec: Math.floor((this.elapsed(channel) ?? 0) / 1000),
      restart: channel.movedWhilePaused,
    }
  }

  /**
   * Carry on from the frozen point. `fromSec`, when given, is where the song
   * was actually started again — whole seconds — so the clock matches what
   * is heard rather than the sub-second point it was frozen at.
   */
  resume(room: string, channelId: string, ticket?: PauseTicket, fromSec?: number): Check {
    const ask = this.resumeCheck(room, channelId)
    if (!ask.ok) return ask
    if (ticket !== undefined && ticket !== ask.ticket) return no('The song changed while resuming it. Try again.')
    const channel = this.touched(room, channelId)!
    const at = fromSec === undefined ? this.elapsed(channel) ?? 0 : fromSec * 1000
    channel.startedAt = this.now() - at
    this.unpause(channel)
    return { ok: true }
  }

  /**
   * Go back, for everyone.
   *
   * Past three seconds in, that means the start of this song; before it,
   * the song that played before, with this one put back at the front of the
   * queue so going back and then forward again lands where you were.
   */
  previous(room: string, channelId: string): Check & { now?: Track; restart?: boolean } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    // The frozen position while paused: a song paused a second in and left
    // for a minute is still at its start.
    const into = this.elapsed(channel) ?? 0
    if (channel.now && into > RESTART_AFTER_MS) {
      channel.startedAt = this.now()
      this.unpause(channel)
      return { ok: true, now: channel.now, restart: true }
    }
    const back = channel.history.pop()
    if (!back) return no('Nothing played before this.')
    // Pinned, so turn order cannot move it off the front and "forward" lands where you were.
    const left = channel.now
    if (left) channel.queue.unshift({ ...left, pinned: true })
    this.dropStalePick(channel)
    this.setNow(room, channel, back, 'previous')
    return { ok: true, now: back }
  }

  /** The song that was playing goes into history, newest last. */
  private retire(channel: MusicChannel): void {
    if (!channel.now) return
    channel.history.push(channel.now)
    if (channel.history.length > HISTORY) channel.history.shift()
  }

  /**
   * Play one queued entry now. What was playing ends; the rest keep their
   * order. Addressed by id rather than position, so a click on the third
   * row still plays that song if the first one finished in between.
   */
  playNow(room: string, channelId: string, entryId: string): Check & { now?: Track } {
    const channel = this.touched(room, channelId)
    if (!channel) return no('That music channel is gone.')
    const i = channel.queue.findIndex(t => t.entryId === entryId)
    if (i < 0) return no('That song is not in the queue any more.')
    const [t] = channel.queue.splice(i, 1)
    this.retire(channel)
    this.setNow(room, channel, t, 'play')
    return { ok: true, now: t }
  }

  close(room: string, channelId: string): Check {
    const here = this.rooms.get(room)
    if (!here?.has(channelId)) return no('That music channel is gone.')
    this.tearDown(room, channelId)
    return { ok: true }
  }

  /** Tune a member into one channel, or out of all of them with null. */
  listen(room: string, userId: string, channelId: string | null): Check {
    const here = this.rooms.get(room)
    if (channelId !== null && !here?.has(channelId)) return no('That music channel is gone.')

    // At most one at a time: leaving the old one is part of joining a new one.
    if (here) for (const c of here.values()) {
      if (c.id === channelId) continue
      if (c.listeners.delete(userId)) this.armIfEmpty(room, c.id)
    }
    if (channelId !== null) {
      const channel = this.touched(room, channelId)!
      channel.listeners.add(userId)
      this.cancelClose(room, channelId)
    }
    return { ok: true }
  }

  /**
   * A member has gone — a disconnect, or leaving the call.
   *
   * Returns the rooms whose state changed, so the caller knows what to
   * re-broadcast without walking everything itself.
   */
  forget(userId: string): string[] {
    const touched: string[] = []
    for (const [room, here] of this.rooms) {
      let changed = false
      for (const c of here.values()) {
        if (c.listeners.delete(userId)) { changed = true; this.armIfEmpty(room, c.id) }
      }
      if (changed) touched.push(room)
    }
    return touched
  }

  /** Everything in a room is over — the call ended. */
  closeRoom(room: string): void {
    const here = this.rooms.get(room)
    if (!here) return
    for (const id of [...here.keys()]) this.tearDown(room, id)
  }

  // ── teardown ───────────────────────────────────────────────────────────

  private key(room: string, channelId: string): string { return `${room}\u0000${channelId}` }

  /**
   * Nobody is listening: start the clock, do not stop the music yet.
   *
   * Switching between two channels momentarily leaves the first with no
   * listeners, and so does a reconnect. Tearing down on the instant would
   * make both of those destroy a channel somebody is about to come back to —
   * which is the bug the call-end grace period was added for, one layer up.
   */
  private armIfEmpty(room: string, channelId: string): void {
    const channel = this.get(room, channelId)
    if (!channel || channel.listeners.size > 0) return
    this.dropStalePick(channel)
    if (this.pendingClose.has(this.key(room, channelId))) return
    const timer = setTimeout(() => {
      this.pendingClose.delete(this.key(room, channelId))
      const still = this.get(room, channelId)
      if (still && still.listeners.size === 0) this.tearDown(room, channelId)
    }, EMPTY_GRACE_MS)
    // Never hold the process open for a decision about music.
    timer.unref?.()
    this.pendingClose.set(this.key(room, channelId), timer)
  }

  private cancelClose(room: string, channelId: string): void {
    const k = this.key(room, channelId)
    const timer = this.pendingClose.get(k)
    if (!timer) return
    clearTimeout(timer)
    this.pendingClose.delete(k)
  }

  private tearDown(room: string, channelId: string): void {
    this.cancelClose(room, channelId)
    const here = this.rooms.get(room)
    if (!here?.delete(channelId)) return
    if (here.size === 0) this.rooms.delete(room)
    this.onClosed(room, channelId)
  }

  /** For the shutdown path: drop every timer without concluding anything. */
  /**
   * Forget every room. For tests, and said plainly rather than dressed up:
   * a running server has no reason to drop every channel at once.
   *
   * It exists because the cap that protects the instance is global, and a
   * test file that leaves channels behind eventually hits it — which showed
   * up as the ninth channel-creating test in a file failing while passing on
   * its own, a day of someone's life if it is not written down somewhere.
   */
  clearAll(): void {
    this.cancelAllCloses()
    this.rooms.clear()
  }

  cancelAllCloses(): void {
    for (const t of this.pendingClose.values()) clearTimeout(t)
    this.pendingClose.clear()
  }

  /** Test seam: is a channel waiting to be torn down? */
  closePending(room: string, channelId: string): boolean {
    return this.pendingClose.has(this.key(room, channelId))
  }
}
