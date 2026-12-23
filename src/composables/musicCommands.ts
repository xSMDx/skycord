/**
 * Music, typed into any chat box: /play, /skip, /pause, /stop and the rest.
 *
 * One rule decides what a command acts on: what you are hearing. Tuned into
 * a music channel, it is that channel, for everyone in it. Otherwise it is
 * your own player. /play is the one that adds rather than controls — it puts
 * a song on the channel you hear, or on the call's music, or plays it just
 * for you when there is no call. /pick does the same with a song from the
 * list your last /search showed.
 *
 * Every effect comes in through CommandWorld, so this file holds the rules
 * and nothing else, and the tests can check every one of them without a
 * socket, an audio element or a browser. The answer is a sentence for the
 * person who typed it — a private note in the composer, never a message
 * posted to the channel.
 */
import type { Hit } from './useApi'
import type { MusicChannelView, MusicSource } from './useMusic'
import type { Played } from './useMusicPlayer'
import { isPaused, canPause } from './musicPause'
import { classifyInput, clock, hitSource, hitToLibTrack, lengthText, type LibTrack } from './useMusicLibrary'
import { fold } from './memberFilter'
import { searchWords } from './searchWords'

export interface CommandWorld {
  inCall: boolean
  /** Whether this instance runs music at all. */
  available: boolean
  channels: MusicChannelView[]
  /** The channel you are tuned into, or null. */
  tuned: MusicChannelView | null
  /** Seconds into a channel's song, now. */
  elapsed: (c: MusicChannelView) => number | null
  /** A user id as a name; "you" for your own. */
  nameOf: (id: string) => string
  me: { id?: string; name: string }
  /** Your whole library. Loaded on first use. */
  library: () => Promise<LibTrack[]>
  /** Your library and the private music db. `catalogStatus` says why the second is empty. */
  search: (q: string) => Promise<{ library: Hit[]; catalog: Hit[]; catalogStatus?: string }>
  solo: {
    current: LibTrack | null
    paused: boolean
    at: number
    duration: number
    upNext: () => LibTrack[]
    shuffle: boolean
    repeat: 'off' | 'all' | 'one'
  }
  act: {
    queue: (channelId: string, src: MusicSource) => void
    queueAt: (channelId: string, src: MusicSource, at: 'end' | 'next' | 'now') => void
    create: (name: string, src: MusicSource) => void
    listen: (channelId: string | null) => void
    skip: (channelId: string) => void
    previous: (channelId: string) => void
    close: (channelId: string) => void
    seek: (channelId: string, sec: number) => void
    pause: (channelId: string) => void
    resume: (channelId: string) => void
    setChannelVolume: (v: number) => void
    playSolo: (tracks: LibTrack[], index: number) => Promise<Played>
    soloPlayNext: (track: LibTrack) => void
    soloNext: () => Promise<void>
    soloPrevious: () => Promise<void>
    soloToggle: () => Promise<Played>
    soloPause: () => void
    soloStop: () => void
    soloSeek: (sec: number) => void
    soloVolume: (v: number) => void
    soloShuffle: () => void
    soloRepeat: () => void
  }
}

/** What the "/" list shows. Aliases work when typed but are not listed. */
export const MUSIC_COMMANDS: { name: string; aliases: string[]; usage: string; description: string }[] = [
  { name: 'play',    aliases: ['p'],                  usage: '/play <song or link>', description: 'Play a song, or add it to the call’s music' },
  { name: 'search',  aliases: [],                     usage: '/search <words>',      description: 'Find songs to play' },
  { name: 'pick',    aliases: [],                     usage: '/pick <n>',            description: 'Play a song from your last search' },
  { name: 'picknext', aliases: [],                    usage: '/picknext <n>',        description: 'Play a song from your last search next' },
  { name: 'skip',    aliases: ['s'],                  usage: '/skip',                description: 'Skip to the next song' },
  { name: 'next',    aliases: [],                     usage: '/next',                description: 'Skip to the next song' },
  { name: 'prev',    aliases: ['previous', 'back'],   usage: '/prev',                description: 'Go back a song, or to the start of this one' },
  { name: 'stop',    aliases: [],                     usage: '/stop',                description: 'Stop the music (a shared channel stops for everyone)' },
  { name: 'pause',   aliases: [],                     usage: '/pause',               description: 'Pause the music (a shared channel pauses for everyone)' },
  { name: 'resume',  aliases: [],                     usage: '/resume',              description: 'Resume the music (a shared channel resumes for everyone)' },
  { name: 'np',      aliases: ['nowplaying'],         usage: '/np',                  description: 'What is playing, and where it is' },
  { name: 'queue',   aliases: ['q'],                  usage: '/queue',               description: 'What plays next' },
  { name: 'seek',    aliases: [],                     usage: '/seek <1:30>',         description: 'Move to a point in the song' },
  { name: 'join',    aliases: [],                     usage: '/join [channel]',      description: 'Listen to the call’s music' },
  { name: 'leave',   aliases: [],                     usage: '/leave',               description: 'Stop listening to the call’s music' },
  { name: 'volume',  aliases: ['vol'],                usage: '/volume <0-100>',      description: 'Set how loud the music is' },
  { name: 'shuffle', aliases: [],                     usage: '/shuffle',             description: 'Shuffle your own queue' },
  { name: 'loop',    aliases: ['repeat'],             usage: '/loop',                description: 'Repeat your list, a song, or nothing' },
]

/** A typed command, or one of its aliases, as the command it means. */
export const resolveCommand = (typed: string): string | null => {
  const t = typed.toLowerCase()
  const c = MUSIC_COMMANDS.find(m => m.name === t || m.aliases.includes(t))
  return c ? c.name : null
}

/** "1:30" → 90, "90" → 90, "1:02:03" → 3723. Null for anything else. */
export const parseTime = (s: string): number | null => {
  const t = s.trim()
  if (/^\d+$/.test(t)) return Number(t)
  let m = /^(\d+):([0-5]\d)$/.exec(t)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  m = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(t)
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  return null
}

/**
 * How a typed word and a song's own words are compared, everywhere here: case
 * and accents folded, and the Arabic yeh and kaf as the Persian ones, since
 * which of the two you type depends on the keyboard. After fold, which takes a
 * yeh with hamza apart into a plain one.
 */
const low = (s: string | null | undefined): string =>
  fold(s ?? '').replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9')

/**
 * The library song a few typed words mean.
 *
 * An exact id first (a picked suggestion), then an exact title, then a title that starts with it, then one that
 * contains it, then the artist. Ties go to library order, which is the
 * order the room lists them in, so "/play blue" picks the row you would
 * have clicked.
 */
export const findTrack = (q: string, tracks: LibTrack[]): LibTrack | null => {
  const n = low(q.trim())
  if (!n) return null
  // An exact id is what a picked suggestion sends: titles can repeat.
  return tracks.find(t => t.id === q.trim())
    ?? tracks.find(t => low(t.title) === n)
    ?? tracks.find(t => low(t.title).startsWith(n))
    ?? tracks.find(t => low(t.title).includes(n))
    ?? tracks.find(t => low(t.artist).includes(n))
    ?? null
}

/** Library songs for the "/play …" suggestions: the same order as findTrack. */
export const suggestTracks = (q: string, tracks: LibTrack[], limit = 6): LibTrack[] => {
  const n = low(q.trim())
  if (!n) return tracks.slice(0, limit)
  const rank = (t: LibTrack): number =>
    low(t.title) === n ? 0
    : low(t.title).startsWith(n) ? 1
    : low(t.title).includes(n) ? 2
    : low(t.artist).includes(n) ? 3
    : 9
  return tracks
    .map((t, i) => ({ t, r: rank(t), i }))
    .filter(x => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map(x => x.t)
}

// ── wording ─────────────────────────────────────────────────────────────────

const titleOf = (c: MusicChannelView): string => c.now?.title ?? 'the linked track'
const quoted = (s: string) => `“${s}”`

/** The note for a song asked for just for you: what became of it, not what was asked. */
const outcome = (p: Played, label: string, playing: string): string => {
  switch (p.how) {
    case 'playing':  return playing
    case 'already':  return `${label} is already playing.`
    // Paused in the moment it was starting: /play never pauses, so it is not "Paused".
    case 'paused':
    case 'replaced': return `${label} did not start.`
    case 'taken':
    case 'cut':
    case 'failed':   return p.why
  }
}

const GONE = "That song isn't available."
/** Why the private music db had nothing to say. Not having one here is no news. */
const CATALOG_SAYS: Record<string, string | undefined> = {
  unavailable: "The private music db isn't available on this server right now",
  'rate-limited': 'Searching too fast, try again in a moment.',
}

/**
 * When a command needs something playing and nothing is, say where music is —
 * a channel that is playing before one that is held, as the mini player and
 * the call bar choose, because /join should land you in sound.
 */
const nothingForYou = (w: CommandWorld): string => {
  const playing = w.channels.find(c => c.now && !isPaused(c)) ?? w.channels.find(c => c.now)
  return playing
    ? `Nothing is playing for you. /join to listen to ${playing.name}.`
    : 'Nothing is playing. /play <song> to start.'
}

const REPEAT_NEXT: Record<CommandWorld['solo']['repeat'], CommandWorld['solo']['repeat']> = { off: 'all', all: 'one', one: 'off' }
const REPEAT_WORDS: Record<CommandWorld['solo']['repeat'], string> = {
  off: 'Repeat is off.', all: 'Repeating the list.', one: 'Repeating this song.',
}

// ── the commands ────────────────────────────────────────────────────────────

const play = async (arg: string, w: CommandWorld): Promise<string> => {
  if (!arg) {
    if (w.tuned) return `Say what to play: /play <song name>, and it goes on ${w.tuned.name}.`
    if (w.solo.current && w.solo.paused) return resumeSolo(w.solo.current, w)
    return 'Say what to play: /play <song name or link>.'
  }

  const input = classifyInput(arg)
  if (input.kind === 'link') return put({ source: { url: input.url }, label: 'that link', track: null }, 'play', w)

  /*
   * Which song the words mean. Yours first, but not at any price: a library
   * match can be parts of words ("the end" is in "Breathe Endlessly"), and
   * then the private music db's "The End" is nearer to what was typed. So whole
   * words count before parts of words, and in each of the two yours first.
   */
  const mine = await w.library()
  // A picked suggestion sends its id.
  const picked = mine.find(t => t.id === input.q)
  if (picked) return put(ownSong(picked), 'play', w)

  const holds = holdsEvery(input.q)
  const whole = mine.filter(holds)
  // The words can be split over title and artist, which findTrack does not read together.
  const own = findTrack(input.q, whole) ?? whole[0]
  if (own) return put(ownSong(own), 'play', w)

  const near = findTrack(input.q, mine)
  const found = await find(input.q, w).catch((err: unknown) => {
    if (near) return NOT_ASKED
    throw err
  })
  const [best] = found.catalog
  if (near && !(best && holds(best))) return put(ownSong(near), 'play', w)
  // Yours found by any one word come last: "blinding lights" is not your "City Lights".
  const hit = best ?? found.library[0]
  return hit ? put(songOf(hit), 'play', w) : found.note!
}

/** Whether a song has every one of these words, whole, in its title and artist together. No words: no song has them. */
const holdsEvery = (q: string) => {
  const typed = searchWords(low(q))
  return (s: { title: string | null; artist: string | null }): boolean => {
    if (!typed.length) return false
    const has = new Set(searchWords(`${low(s.title)} ${low(s.artist)}`))
    return typed.every(x => has.has(x))
  }
}

/** Something to put on: what the server is asked for, what the note calls it, and the song itself (a link has none). */
interface Song { source: MusicSource; label: string; track: LibTrack | null }

const ownSong = (t: LibTrack): Song => ({ source: { trackId: t.id }, label: quoted(t.title), track: t })

const songOf = (h: Hit): Song => {
  const track = hitToLibTrack(h)
  return { source: hitSource(h), label: quoted(track.title), track }
}

/** Put a song where a command puts songs. /picknext puts it before what is queued; the other two after. */
const put = async ({ source, label, track }: Song, cmd: 'play' | 'pick' | 'picknext', w: CommandWorld): Promise<string> => {
  const next = cmd === 'picknext'
  const queueOn = (c: MusicChannelView): string => {
    if (next) w.act.queueAt(c.id, source, 'next')
    else w.act.queue(c.id, source)
    return next ? `${label} plays next in ${c.name}` : `Added ${label} to ${c.name}`
  }

  // Tuned in: it goes on the channel you hear, and you stay.
  if (w.tuned) {
    const said = queueOn(w.tuned)
    return w.tuned.now ? `${said}.` : `Playing ${label} in ${w.tuned.name}.`
  }

  // In a call: it goes on the call's music, which you then hear.
  if (w.inCall) {
    if (w.channels.length === 1) {
      // Listen first: the server judges a queue by who is listening.
      w.act.listen(w.channels[0].id)
      return `${queueOn(w.channels[0])} — you’re listening.`
    }
    if (w.channels.length > 1) {
      return `This call has ${w.channels.length} music channels: ${w.channels.map(c => c.name).join(', ')}. `
        + `Pick one with /join <name>, then /${cmd} again.`
    }
    const name = `${w.me.name}'s music`.slice(0, 32)
    w.act.create(name, source)
    return `Started ${name} with ${label} — you’re listening.`
  }

  // No call: just for you. A link has nowhere to play.
  if (!track) return 'Links play in a call’s music. Join a voice channel, or import the link in the music room to keep it.'
  // A song of yours plays from your library, so the songs after it follow.
  const tracks = track.hit ? [track] : await w.library()
  const index = tracks.findIndex(t => t.id === track.id)
  if (index < 0) return GONE
  if (next && w.solo.current) {
    w.act.soloPlayNext(tracks[index])
    return `${label} plays next, just for you.`
  }
  return outcome(await w.act.playSolo(tracks, index), label, `Playing ${label} just for you.`)
}

/**
 * What a search found. `note` is what there is to say besides: why nothing
 * came back, or that only your own songs were looked at. `none` is a search
 * that looked everywhere and found nothing, and not one that could not look.
 */
interface Found { library: Hit[]; catalog: Hit[]; note?: string; none: boolean }
const NOT_ASKED: Found = { library: [], catalog: [], none: false }

const find = async (q: string, w: CommandWorld): Promise<Found> => {
  let r: Awaited<ReturnType<CommandWorld['search']>>
  try { r = await w.search(q) } catch (err) {
    // The server refuses in words worth showing ("That search is too long…").
    // A request that never got there has none.
    const e = err as { status?: number; message?: string } | null
    if (e?.status && e.message) return { ...NOT_ASKED, note: e.message }
    throw err
  }
  const why = CATALOG_SAYS[r.catalogStatus ?? '']
  const none = !why && !r.library.length && !r.catalog.length
  return { library: r.library, catalog: r.catalog, note: none ? `Nothing found for '${q}'` : why, none }
}

/** How long /pick can still choose from a search. */
const SEARCH_KEPT_MS = 30 * 60_000
/** The list the last /search showed, and whom it was shown to. */
let lastSearch: { who: string | undefined; at: number; hits: Hit[] } | null = null

const search = async (arg: string, w: CommandWorld): Promise<string> => {
  if (!arg) return 'Say what to find: /search <words>.'
  const input = classifyInput(arg)
  if (input.kind === 'link') return 'That is a link. /play <link> plays it.'
  const { library, catalog, note, none } = await find(input.q, w)
  // Yours first, but not ten of yours over the song you searched for: half the
  // list is the private music db's, when it has that many.
  const own = library.slice(0, Math.max(SHOWN / 2, SHOWN - catalog.length))
  const hits = [...own, ...catalog].slice(0, SHOWN)
  if (hits.length) lastSearch = { who: w.me.id, at: Date.now(), hits }
  // A search that could not be made says nothing about the list you still see.
  else if (none) lastSearch = null
  if (!hits.length) return note!
  const lines = hits.map((h, i) =>
    `${i + 1}. ${[h.title ?? 'Untitled', h.artist, lengthText(h.durationSec)].filter(Boolean).join(' · ')}`)
  return [`Results for '${input.q}':`, ...lines, ...(note ? [note] : [])].join('\n')
}

const pick = async (arg: string, cmd: 'pick' | 'picknext', w: CommandWorld): Promise<string> => {
  const s = lastSearch
  if (!s || s.who !== w.me.id || Date.now() - s.at >= SEARCH_KEPT_MS) return 'Search first: /search <words>.'
  const hit = /^\d+$/.test(arg) ? s.hits[Number(arg) - 1] : undefined
  return hit ? put(songOf(hit), cmd, w) : `Pick a number from 1 to ${s.hits.length}.`
}

/** Said when the server, or its music service, is too old to pause. /leave is what still works. */
const CANNOT_PAUSE = 'This music can’t be paused here. /leave stops it for you.'

/**
 * Tuned in, it is the channel, for everyone in it — anyone who may skip may
 * pause. Answered in /skip's words, and like /skip the answer is written as
 * the request leaves: a refusal from the server arrives on its own, in the
 * same place a refused skip's does.
 */
const pauseOrResumeChannel = (want: 'pause' | 'resume', c: MusicChannelView, w: CommandWorld): string => {
  if (!c.now) return `Nothing is playing in ${c.name}.`
  const song = quoted(titleOf(c))
  if (want === 'pause') {
    if (isPaused(c)) return `${song} is already paused.`
    // Refused here rather than sent: a server without pause drops the event,
    // and the note would claim a pause that never happened.
    if (!canPause(c)) return CANNOT_PAUSE
    w.act.pause(c.id)
    return `Paused ${song} for everyone in ${c.name}.`
  }
  // An older server never pauses, so its songs are always playing.
  if (!isPaused(c)) return `${song} is already playing.`
  w.act.resume(c.id)
  return `Resumed ${song} for everyone in ${c.name}.`
}

const pauseOrResume = async (want: 'pause' | 'resume', w: CommandWorld): Promise<string> => {
  if (w.tuned) return pauseOrResumeChannel(want, w.tuned, w)
  const t = w.solo.current
  if (!t) return nothingForYou(w)
  if (want === 'pause') {
    if (w.solo.paused) return `${quoted(t.title)} is already paused.`
    w.act.soloPause()
    return `Paused ${quoted(t.title)}.`
  }
  if (!w.solo.paused) return `${quoted(t.title)} is already playing.`
  return resumeSolo(t, w)
}

const resumeSolo = async (t: LibTrack, w: CommandWorld): Promise<string> =>
  outcome(await w.act.soloToggle(), quoted(t.title), `Playing ${quoted(t.title)}.`)

const skip = async (w: CommandWorld): Promise<string> => {
  if (w.tuned) {
    if (!w.tuned.now) return `Nothing is playing in ${w.tuned.name}.`
    w.act.skip(w.tuned.id)
    return `Skipped ${quoted(titleOf(w.tuned))} for everyone in ${w.tuned.name}.`
  }
  const t = w.solo.current
  if (!t) return nothingForYou(w)
  await w.act.soloNext()
  return `Skipped ${quoted(t.title)}.`
}

const previous = async (w: CommandWorld): Promise<string> => {
  if (w.tuned) {
    const at = w.elapsed(w.tuned) ?? 0
    const restart = !!w.tuned.now && at > 3
    if (!restart && !w.tuned.previous) return `Nothing played before this in ${w.tuned.name}.`
    w.act.previous(w.tuned.id)
    return restart
      ? `Back to the start of ${quoted(titleOf(w.tuned))} for everyone.`
      : `Back one song for everyone in ${w.tuned.name}.`
  }
  const t = w.solo.current
  if (!t) return nothingForYou(w)
  const restart = w.solo.at > 3
  await w.act.soloPrevious()
  return restart ? `Back to the start of ${quoted(t.title)}.` : 'Back one song.'
}

const stop = (w: CommandWorld): string => {
  if (w.tuned) {
    w.act.close(w.tuned.id)
    return `Stopped ${w.tuned.name} for everyone.`
  }
  if (!w.solo.current) return nothingForYou(w)
  w.act.soloStop()
  return 'Stopped.'
}

const seek = (arg: string, w: CommandWorld): string => {
  const sec = parseTime(arg)
  if (sec === null) return 'Say where: /seek 1:30, or /seek 90 for ninety seconds in.'
  if (w.tuned) {
    const now = w.tuned.now
    if (!now) return `Nothing is playing in ${w.tuned.name}.`
    if (now.durationSec && sec >= now.durationSec) return `${quoted(titleOf(w.tuned))} is only ${clock(now.durationSec)} long.`
    w.act.seek(w.tuned.id, sec)
    return `Moved ${quoted(titleOf(w.tuned))} to ${clock(sec)} for everyone.`
  }
  const t = w.solo.current
  if (!t) return nothingForYou(w)
  if (w.solo.duration && sec >= w.solo.duration) return `${quoted(t.title)} is only ${clock(w.solo.duration)} long.`
  w.act.soloSeek(sec)
  return `Moved ${quoted(t.title)} to ${clock(sec)}.`
}

const nowPlaying = (w: CommandWorld): string => {
  if (w.tuned) {
    const now = w.tuned.now
    if (!now) return `Nothing is playing in ${w.tuned.name}.`
    const at = w.elapsed(w.tuned) ?? 0
    const by = now.artist ? ` by ${now.artist}` : ''
    const len = now.durationSec ? ` / ${clock(now.durationSec)}` : ''
    const held = isPaused(w.tuned) ? ', paused' : ''
    return `${w.tuned.name}: ${quoted(titleOf(w.tuned))}${by} — ${clock(at)}${len}${held}, ${now.addedBy === null ? 'from Autoplay' : `added by ${w.nameOf(now.addedBy)}`}.`
  }
  const t = w.solo.current
  if (!t) return nothingForYou(w)
  const by = t.artist ? ` by ${t.artist}` : ''
  const length = lengthText(w.solo.duration || t.durationSec)
  return `${quoted(t.title)}${by} — ${clock(w.solo.at)}${length ? ` / ${length}` : ''}${w.solo.paused ? ', paused' : ''}.`
}

const SHOWN = 10

const queue = (w: CommandWorld): string => {
  if (w.tuned) {
    const q = w.tuned.queue
    if (!q.length) return `Nothing queued in ${w.tuned.name}. /play <song> adds one.`
    const lines = q.slice(0, SHOWN).map((e, i) => `${i + 1}. ${e.title ?? 'A linked track'} — ${e.addedBy === null ? 'Autoplay' : w.nameOf(e.addedBy)}`)
    const more = q.length > SHOWN ? `\n…and ${q.length - SHOWN} more` : ''
    return `Up next in ${w.tuned.name}:\n${lines.join('\n')}${more}`
  }
  if (!w.solo.current) return nothingForYou(w)
  const q = w.solo.upNext()
  if (!q.length) return 'Nothing after this one.'
  const lines = q.slice(0, SHOWN).map((t, i) => `${i + 1}. ${t.title}${t.artist ? ` — ${t.artist}` : ''}`)
  const more = q.length > SHOWN ? `\n…and ${q.length - SHOWN} more` : ''
  return `Up next for you:\n${lines.join('\n')}${more}`
}

const join = (arg: string, w: CommandWorld): string => {
  if (!w.inCall) return 'Join a voice channel first — music plays inside a call.'
  if (!w.channels.length) return 'No music in this call yet. /play <song> starts some.'
  const n = arg.trim().toLowerCase()
  const names = w.channels.map(c => c.name).join(', ')
  const c = n
    ? (w.channels.find(x => x.name.toLowerCase() === n) ?? w.channels.find(x => x.name.toLowerCase().includes(n)))
    : (w.channels.length === 1 ? w.channels[0] : undefined)
  if (!c) {
    return n
      ? `No music channel called ${quoted(arg.trim())}. This call has: ${names}.`
      : `This call has ${w.channels.length} music channels: ${names}. /join <name>.`
  }
  if (w.tuned?.id === c.id) return `You’re already listening to ${c.name}.`
  w.act.listen(c.id)
  return `Listening to ${c.name}${c.now ? ` — ${quoted(titleOf(c))}` : ''}.`
}

const leave = (w: CommandWorld): string => {
  if (!w.tuned) return 'You’re not in a music channel.'
  w.act.listen(null)
  return `Left ${w.tuned.name}. It keeps playing for everyone else.`
}

const volume = (arg: string, w: CommandWorld): string => {
  const v = /^\d{1,3}%?$/.test(arg.trim()) ? parseInt(arg, 10) : NaN
  if (!Number.isFinite(v) || v < 0 || v > 100) return 'Say how loud: /volume 0 to 100.'
  if (w.tuned) { w.act.setChannelVolume(v / 100); return `${w.tuned.name} at ${v}% for you.` }
  w.act.soloVolume(v / 100)
  return `Volume ${v}%.`
}

const OWN_QUEUE_ONLY = 'Shuffle and repeat are for your own queue — a shared channel plays songs in the order people add them.'

/** Run one music command. Answers with the note to show the person who typed it. */
export const runMusicCommand = async (typed: string, arg: string, w: CommandWorld): Promise<string> => {
  const name = resolveCommand(typed)
  if (!name) return `There is no /${typed} command.`
  if (!w.available) return 'Music isn’t switched on for this server.'
  const a = arg.trim()
  switch (name) {
    case 'play':    return play(a, w)
    case 'search':  return search(a, w)
    case 'pick':
    case 'picknext': return pick(a, name, w)
    case 'pause':   return pauseOrResume('pause', w)
    case 'resume':  return pauseOrResume('resume', w)
    case 'skip':
    case 'next':    return skip(w)
    case 'prev':    return previous(w)
    case 'stop':    return stop(w)
    case 'seek':    return seek(a, w)
    case 'np':      return nowPlaying(w)
    case 'queue':   return queue(w)
    case 'join':    return join(a, w)
    case 'leave':   return leave(w)
    case 'volume':  return volume(a, w)
    case 'shuffle': {
      if (w.tuned) return OWN_QUEUE_ONLY
      const was = w.solo.shuffle
      w.act.soloShuffle()
      return was ? 'Shuffle is off.' : 'Shuffle is on.'
    }
    case 'loop': {
      if (w.tuned) return OWN_QUEUE_ONLY
      const next = REPEAT_NEXT[w.solo.repeat]
      w.act.soloRepeat()
      return REPEAT_WORDS[next]
    }
    default:        return `There is no /${typed} command.`
  }
}
