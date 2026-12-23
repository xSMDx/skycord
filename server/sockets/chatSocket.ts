import type { Server as HttpServer } from 'http'
import { Server as IOServer, Socket } from 'socket.io'
import { verifyAccessToken } from '../utils/jwt'
import { Message }  from '../models/Message'
import { User }     from '../models/User'
import { Conversation } from '../models/Conversation'
import { Friendship } from '../models/Friendship'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { loadAccess, channelBits, categoryOverwriteMap, channelViewOf } from '../utils/access'
import { parseOverwrites, has as hasPerm, type PermissionName } from '../permissions'
import { dmConvId, canDM, dmReceivePayload, buildReplyPreviews } from '../controllers/messagesController'
import { wellFormed } from '../utils/wellFormed'
import { createWithAttachments, hasKeys, wireAttachments, removeAttachmentsOf } from '../services/attachments'
import * as presence from '../state/presence'
import { config }   from '../config/env'
import { MusicRooms } from './musicState'
import { canControl, decideSkip, type MusicSettings } from './musicRules'
import { loadMusicSettings, peekMusicSettings, dropMusicSettings } from '../utils/musicSettings'
import { hasManageMusic } from '../utils/musicAccess'
import { recordPlayed } from '../utils/musicHistory'
import { ActionRate, capsFromEnv, checkChannelName, checkUrlShape } from '../utils/musicLimits'
import {
  musicPlay, musicPlayTrack, musicPlayCatalog, musicClose, musicPause, musicResume,
  musicCanPause, onMusicCapabilitiesChange, catalogStatus, catalogStatusFresh,
} from '../utils/musicService'
import { lookupCatalog, catalogSource, UNKNOWN_SONG } from '../utils/musicSearch'
import { warmSimilar } from '../utils/similarMusic'
import { Autoplay, pickForRoom } from './autoplay'
import { Track as LibraryTrack } from '../models/Track'
import { seedOf, type Source as MusicSource } from './musicState'
import { listRoomIdentities } from '../utils/callRoster'
import { StreamWatchers } from './streamWatchers'
import { streamPreviews } from '../utils/streamPreviews'

// Presence (who holds a socket, who is away) lives in server/state/presence.ts
// so the User model can derive a wire-safe status without importing this file,
// which would be a cycle. A user is online while they hold AT LEAST ONE socket:
// tracking a single id meant a second tab (or the brief overlap during a
// refresh, where the new socket connects before the old one disconnects) could
// mark a live user offline — or leave a closed tab online.
export const isUserOnline = presence.isOnline
export const getOnlineUserIds = presence.onlineUserIds

// Active voice calls: LiveKit room name -> set of userIds currently in it. Lets
// members who AREN'T in the room yet see "a call is happening / who's in it"
// (header Join state + "In a call" badges) without joining the LiveKit room.
const activeCalls   = new Map<string, Set<string>>()

/**
 * When each live call began (epoch ms): the moment its room went from empty to
 * occupied. Sent on every `call:state` for an occupied room so a client can
 * tell a call that is starting NOW from one that was already under way when it
 * connected — the phone rings for the first and never for the second.
 *
 * Cleared in releaseCallRoom, not when the room's occupancy goes. Occupancy
 * drops the instant a socket does, but a dropped socket is not a hang-up (see
 * CALL_END_GRACE_MS): the person is back within seconds, and it is the same
 * call. Clearing the time with the occupancy would hand that call a new start
 * on rejoin, and every blip would ring the phone again.
 *
 * PER-PROCESS, like activeCalls. After an API restart the clients rejoin and
 * the clock restarts from the first of them.
 */
const callStartedAt = new Map<string, number>()

/** Start the clock for a room that has just become occupied, unless one is
 *  already running — a call resumed inside its grace period keeps its start. */
const noteCallStarted = (room: string): void => {
  if (!callStartedAt.has(room)) callStartedAt.set(room, Date.now())
}

/**
 * Music channels, per voice room.
 *
 * Module-level and not per-socket, for the same reason activeCalls is: the
 * facts belong to the room, and every socket in it reads the same ones.
 * `onClosed` is where the music service will be told to stop decoding; until
 * that exists it only tells the room, which is the half that is testable now.
 */
/** Shared across sockets: the limit is per member, not per connection. */
const musicCaps = capsFromEnv()
const musicRate = new ActionRate(musicCaps)
// Edits to a queue and the other changes that cost no fetch: far more generous
// than the fetching actions above, but still a ceiling per member.
const musicEditRate = new ActionRate({ ...musicCaps, actionsPerMinute: 60 })
// Bounded: without this the map keeps a row for everyone who ever queued.
setInterval(() => { musicRate.sweep(); musicEditRate.sweep() }, 60_000).unref?.()

export const musicRooms = new MusicRooms(
  musicCaps,
  (room, channelId) => {
    // Both halves, and in this order. Telling the room first means the panel
    // loses the channel immediately; telling the service is what actually
    // stops the audio, and a failure there must not stop the broadcast.
    broadcastMusic(room)
    autoplay.stop(room, channelId)
    void musicClose(room, channelId)
    // The room's settings are cached for as long as it has music. Dropping on
    // every close would send its other channels back to the defaults, so only
    // the last one out forgets them (tearDown has already removed this one).
    if (musicRooms.channelsHere(room) === 0) dropMusicSettings(room)
  },
  Date.now,
  musicCanPause,
  {
    // The server's rules, read as a plain value: the state machine asks in the
    // middle of deciding things and cannot wait for a database.
    settings: peekMusicSettings,
    // A source that is only away for a moment keeps its switch.
    canAutoplay: () => catalogStatus() !== 'absent',
    // Every song that starts goes into the channel's history. Starting the
    // service is the caller's job; recording never throws and is not awaited.
    onStarted: (room, channelId, t) => {
      void recordPlayed(room, t)
      // Finding out who goes with a singer can take a while, and is wanted when
      // the queue runs out: started now, there are minutes for it.
      const seed = seedOf(t)
      if (seed && musicRooms.get(room, channelId)?.autoplay.on && catalogStatus() === 'ready') warmSimilar(seed)
    },
  },
)

/** Songs for channels whose queue ran out. Looks at a room after every broadcast of it (see broadcastMusic). */
const autoplay = new Autoplay({
  rooms: musicRooms,
  ready: () => catalogStatus() === 'ready',
  pick: pickForRoom,
  changed: room => broadcastMusic(room),
  // The channel was silent, so the service may still be on its way to stopping
  // it. The two calls can overtake each other; the start waits for the stop.
  start: (room, channelId, now) => void (async () => {
    await stopping.get(musicKey(room, channelId))
    if (musicRooms.get(room, channelId)?.now?.entryId === now.entryId) startSource(room, channelId, now)
  })(),
})

// The service turned out able to pause, or stopped being able to, or the
// private music db came or went: every room with music is told again, so Pause
// and the Autoplay switch appear or go without waiting for the next change in
// that room.
onMusicCapabilitiesChange(() => {
  for (const room of musicRooms.roomsWithMusic()) broadcastMusic(room)
})

/**
 * A track finished on its own: advance that channel's queue.
 *
 * Called by the music service over the internal endpoint, because only the
 * service knows when audio ran out. Quietly does nothing for a channel that
 * is already gone — the service can report an end for one the API tore down
 * a moment earlier, and that must not resurrect it.
 */
/**
 * Start whatever a queue entry turned out to be.
 *
 * A library track and a pasted link reach the service by different calls —
 * one sends an id the service resolves against our own API, the other sends
 * a URL that has to survive the SSRF guard. Everywhere that advances a queue
 * needs the same branch, so it lives here rather than three times.
 */
/** Said when the private music db cannot be asked at all, whatever the reason. */
const CATALOG_DOWN = "The private music db isn't available on this server right now."

/**
 * A private music db song from what the client sent: `source: { kind:
 * 'catalog', id }`, or null when this is not one.
 *
 * Nested, because the envelope's own `kind` is the call's kind. Only the id is
 * taken from it, as sent and not yet checked: any other field in it is the
 * client's own say-so about a song and nothing here reads it.
 */
const catalogRequest = (source: unknown): { id: unknown } | null => {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return null
  const s = source as { kind?: unknown; id?: unknown }
  return s.kind === 'catalog' ? { id: s.id } : null
}

/**
 * Work out what a member actually asked to play, and whether they may.
 *
 * Three shapes arrive on the same events. `source: { kind: 'catalog', id }`
 * names a song in the private music db: the id is looked up here, and the
 * title, artist, length and cover all come from that lookup, never from the
 * member, so nothing they typed about a song reaches the room. The lookup is
 * counted against the search limits when it has to reach the service, like
 * any other search. `trackId` names something in the caller's own library: it
 * is checked against their ownership here, and the audio is then read by the
 * service from an address the service composes — nothing the member typed
 * reaches the fetcher. `url` is a pasted link, so it gets the cheap text pass
 * and then the real guard inside the service.
 *
 * The ownership check is the important half of the library branch. Without
 * it a member could name any track id and have the room play a stranger's
 * file, which is both a privacy leak and a way to read a library you cannot
 * otherwise see.
 */
const resolveSource = async (
  data: { url?: string; trackId?: string; source?: unknown },
  userId: string,
): Promise<{ ok: true; value: MusicSource } | { ok: false; reason: string }> => {
  const asked = catalogRequest(data?.source)
  if (asked) {
    // No id, or something that is not text: nothing to look up, and no reason
    // to ask the service whether it is up (a probe can wait several seconds).
    if (typeof asked.id !== 'string' || !asked.id) return { ok: false, reason: UNKNOWN_SONG }
    const song = (await lookupCatalog([asked.id], userId)).get(asked.id)
    if (!song) {
      // The lookup says nothing about why. A catalog that is up and does not
      // know the id is an unknown song; one that is down (or was never there)
      // is said plainly. A member over the search limit reads as the first.
      return { ok: false, reason: (await catalogStatusFresh()) === 'ready' ? UNKNOWN_SONG : CATALOG_DOWN }
    }
    return { ok: true, value: catalogSource(song) }
  }

  const trackId = String(data?.trackId ?? '').trim()
  if (trackId) {
    if (!/^[0-9a-f]{24}$/i.test(trackId)) return { ok: false, reason: 'No such track.' }
    const owned = await LibraryTrack.findOne({ _id: trackId, ownerId: userId })
    // Same answer for "does not exist" and "is not yours", so this cannot be
    // used to find out which ids exist.
    if (!owned) return { ok: false, reason: 'No such track.' }
    // A song saved from the private music db plays as one, under the name it was
    // saved with. Its opaque value is not stored, so it is looked up now. It is
    // refused like a catalog id while the catalog cannot be asked; when the
    // catalog is up and the lookup still finds nothing, it plays without it.
    if (owned.store.kind === 'catalog') {
      const id = owned.store.id
      const song = (await lookupCatalog([id], userId)).get(id)
      if (!song && (await catalogStatusFresh()) !== 'ready') return { ok: false, reason: CATALOG_DOWN }
      const known: Partial<Extract<MusicSource, { kind: 'catalog' }>> = song ? catalogSource(song) : {}
      return {
        ok: true,
        value: {
          hasCover: false, data: null, ...known,
          kind: 'catalog', id, title: owned.title, artist: owned.artist,
          // 0 is what a reference keeps for a length nobody gave.
          durationSec: owned.durationSec || null,
        },
      }
    }
    return {
      ok: true,
      value: {
        kind: 'library', trackId, title: owned.title,
        artist: owned.artist ?? '', durationSec: owned.durationSec ?? 0,
        // Broadcast to everyone in the call on every state change, so only a
        // cover that is genuinely small travels. A 320px WebP is typically
        // 10–30KB; anything near the 256KB ingest ceiling is left out.
        cover: owned.coverWebp && owned.coverWebp.length < 120_000 ? owned.coverWebp : null,
      },
    }
  }

  const url = checkUrlShape(data?.url)
  if (!url.ok) return { ok: false, reason: url.reason }
  return { ok: true, value: { kind: 'link', url: String(data.url).trim() } }
}

/**
 * Tell the service to play `now` on a channel, from `startSec` in.
 *
 * Starting again replaces what the service was playing there, and a
 * replaced play reports no end — so a seek restarts the song at the new
 * point without advancing the queue.
 */
const playFrom = (room: string, channelId: string, now: MusicSource, startSec = 0): Promise<boolean> => {
  switch (now.kind) {
    case 'library': return musicPlayTrack(room, channelId, now.trackId, startSec)
    case 'link':    return musicPlay(room, channelId, now.url, startSec)
    // The token goes to the service, which is what it is for. Not a lookup:
    // a reopen (a seek, a step back, a loop) must not spend a search.
    case 'catalog': return musicPlayCatalog(
      room, channelId, { id: now.id, data: now.data, title: now.title, artist: now.artist }, startSec,
    )
    default: {
      // Exhaustiveness, and it has to be written down to be true: a switch
      // with no default compiles happily when a new kind appears and then
      // plays silence. Assigning to never is what makes the compiler object.
      const unhandled: never = now
      void unhandled
      return Promise.resolve(false)
    }
  }
}

/** playFrom without waiting: most callers have nothing to do with the answer. */
const startSource = (room: string, channelId: string, now: MusicSource, startSec = 0): void => {
  void playFrom(room, channelId, now, startSec)
}

/** Channels the service is being told to stop, until it has answered. */
const stopping = new Map<string, Promise<unknown>>()

/** Start a song the state machine chose, or stop the service when nothing is left. */
const startOrClose = (room: string, channelId: string, now: MusicSource | null): void => {
  if (now) return startSource(room, channelId, now)
  const k = musicKey(room, channelId)
  const stop = musicClose(room, channelId).finally(() => { if (stopping.get(k) === stop) stopping.delete(k) })
  stopping.set(k, stop)
}

const NOT_LISTENING = 'Only people listening can change this channel.'

/**
 * What this person may do to this channel right now. Settings come from the
 * server (loaded once per room and cached). Manage music comes from their
 * roles, which costs database reads, so it is asked only when its answer can
 * change the outcome and at most once per event: `control()` needs it only
 * when listening or an open channel setting has not already granted control,
 * and `manage()` is what lets someone skip, play now or go back without a vote.
 */
const musicRights = async (
  room: string,
  channelId: string,
  userId: string,
): Promise<{ control: () => Promise<boolean>; manage: () => Promise<boolean>; settings: MusicSettings }> => {
  const settings = await loadMusicSettings(room)
  const listening = musicRooms.get(room, channelId)?.listeners.has(userId) ?? false
  let asked: Promise<boolean> | null = null
  const manage = (): Promise<boolean> => (asked ??= hasManageMusic(room, userId))
  const control = async (): Promise<boolean> =>
    canControl({ control: settings.control, listening, manageMusic: false }) || manage()
  return { control, manage, settings }
}

/**
 * Whether ending the playing song needs a vote from this person. Asks for
 * Manage music only when a vote would otherwise be needed and they did not
 * add the song themselves. A song nobody added (Autoplay's) is nobody's to
 * defend: it goes without a vote.
 */
const needsVote = async (
  channel: { listeners: Set<string>; now: { addedBy: string | null } | null },
  rights: { manage: () => Promise<boolean>; settings: MusicSettings },
  userId: string,
): Promise<boolean> => {
  const base = decideSkip({
    listeners: channel.listeners.size,
    voteSkip: rights.settings.voteSkip,
    bypass: channel.now?.addedBy === userId || channel.now?.addedBy === null,
  })
  return base === 'vote' && !(await rights.manage())
}

/**
 * Drop votes whose voter no longer has control, and start whatever the rest
 * now carry past the bar. Someone with Manage music skips without voting, so
 * they never hold a vote and this stays a synchronous check. True when any
 * channel skipped.
 */
const settleMusicVotes = (room: string): boolean => {
  const passed = musicRooms.settleVotes(room, (cid, uid) =>
    activeCalls.get(room)?.has(uid) === true &&
    canControl({
      control: peekMusicSettings(room).control,
      listening: musicRooms.get(room, cid)?.listeners.has(uid) ?? false,
      manageMusic: false,
    }))
  for (const p of passed) startOrClose(room, p.channelId, p.now)
  return passed.length > 0
}

/**
 * Tell a room its music state again after something outside the music
 * handlers changed the rules (the server's settings). A setting can take
 * control away from voters, so the votes are settled first.
 */
export const rebroadcastMusic = (room: string): void => {
  settleMusicVotes(room)
  broadcastMusic(room)
}

export const musicTrackEnded = (room: string, channelId: string, failed = false): void => {
  const channel = musicRooms.get(room, channelId)
  if (!channel) return
  // The service holds a paused song and reports no end for it, so an end
  // that arrives while paused raced the pause and is stale. Acting on it
  // would skip the song everyone is about to resume. Should the service
  // really have lost the song, resume finds out (a 409) and starts it again
  // from the frozen point — see resumeMusic.
  if (channel.pausedAt !== null) return
  const next = musicRooms.ended(room, channelId, { failed })
  broadcastMusic(room)
  if (next.ok && next.now) startSource(room, channelId, next.now)
}

/** How often, and for how long, a resync pause is retried while a song starts. */
const RESYNC_EVERY_MS = 250
const RESYNC_FOR_MS = 10_000

const musicKey = (room: string, channelId: string) => `${room}\u0000${channelId}`

/**
 * The resync loop each channel should be running, by number.
 *
 * Two refused commits close together used to start two loops, each pausing
 * the service four times a second. Starting one now ends the one before:
 * every loop checks it is still the channel's latest before each try, and
 * whatever a newer resync decided — a resume, or a loop of its own — wins.
 */
const resyncLoops = new Map<string, number>()
let resyncSeq = 0

/**
 * Put the service back in line with the room after a commit was refused.
 *
 * Both calls are harmless when already true — pausing a held song and
 * resuming a playing one change nothing — so this does not need to know
 * which way the race went, only what the room now says.
 */
const resyncMusic = (room: string, channelId: string): void => {
  const k = musicKey(room, channelId)
  const mine = ++resyncSeq
  resyncLoops.set(k, mine)                  // any loop already running stops at its next check
  const channel = musicRooms.get(room, channelId)
  if (!channel?.now || channel.pausedAt === null) {
    resyncLoops.delete(k)
    if (channel?.now) void musicResume(room, channelId)
    return
  }
  void holdOnceStarted(room, channelId, channel.now.entryId, Date.now() + RESYNC_FOR_MS, mine)
}

/**
 * Pause the service, retrying while it says "not yet".
 *
 * A 409 here means the next song is still being fetched — pausing then
 * would hold the song on its way out — so the pause is asked again every
 * quarter second until it lands. It stops the moment the room is no longer
 * paused on this same song: a resume, a skip, previous, play now or a close.
 * Not on a seek: a seek while paused leaves the room paused on the same song,
 * which the service still has to hold. And it stops after ten seconds
 * whatever happens. Each wait is an unref'd timer, so nothing here outlives
 * the channel or holds the process open.
 */
const holdOnceStarted = async (
  room: string, channelId: string, entryId: string, until: number, loop: number,
): Promise<void> => {
  const k = musicKey(room, channelId)
  try {
    for (;;) {
      if (resyncLoops.get(k) !== loop) return
      const channel = musicRooms.get(room, channelId)
      if (!channel?.now || channel.pausedAt === null || channel.now.entryId !== entryId) return
      if ((await musicPause(room, channelId)) !== 'not-yet' || Date.now() >= until) return
      await new Promise<void>(r => { setTimeout(r, RESYNC_EVERY_MS).unref?.() })
    }
  } finally {
    if (resyncLoops.get(k) === loop) resyncLoops.delete(k)
  }
}

/**
 * One pause or resume at a time per channel.
 *
 * Two people pressing Pause together both passed the check while the
 * service was being asked for the first, and the second commit was then
 * refused — "It is already paused." to somebody who got exactly what they
 * asked for. And two resumes after a seek while paused both started the
 * song. Each press now waits for the one before it on that channel, then
 * looks again. The map holds the tail of the line and is emptied by
 * whichever press is last; the rate limit bounds how long a line can get.
 */
const musicToggles = new Map<string, Promise<unknown>>()

const oneAtATime = async <T>(room: string, channelId: string, run: () => Promise<T>): Promise<T> => {
  const k = musicKey(room, channelId)
  const before = musicToggles.get(k)
  const mine = (async () => {
    if (before) await before.catch(() => {})
    return run()
  })()
  musicToggles.set(k, mine)
  try {
    return await mine
  } finally {
    if (musicToggles.get(k) === mine) musicToggles.delete(k)
  }
}

/** Ok, and nothing to tell anyone: the room was already the way it was asked to be. */
type Toggled = { ok: true; changed: boolean } | { ok: false; reason: string }
const UNCHANGED: Toggled = { ok: true, changed: false }
const CHANGED: Toggled = { ok: true, changed: true }

/** Paused (or not) on a song: what a press of Pause (or Resume) asks for. */
const isPausedNow = (room: string, channelId: string): boolean | null => {
  const channel = musicRooms.get(room, channelId)
  return channel?.now ? channel.pausedAt !== null : null
}

/**
 * Pause a channel for everyone: ask the service, then commit.
 *
 * The room is told only once the service has actually stopped sending, so a
 * refusal or a failure changes nothing and broadcasts nothing — a channel
 * that said Paused while still playing would be worse than a refusal.
 */
const pauseMusic = (room: string, channelId: string): Promise<Toggled> => oneAtATime(room, channelId, async () => {
  if (isPausedNow(room, channelId) === true) return UNCHANGED
  const ask = musicRooms.pauseCheck(room, channelId)
  if (!ask.ok) return ask
  if ((await musicPause(room, channelId)) !== 'paused') {
    return { ok: false, reason: 'The music could not be paused. Try again in a moment.' }
  }
  const done = musicRooms.pause(room, channelId, ask.ticket)
  if (done.ok) return CHANGED
  // The song moved while the service was asked (a skip, a seek): the service
  // may now be holding the new one, which the room thinks is playing.
  resyncMusic(room, channelId)
  return done
})

/**
 * Resume a channel for everyone, from where it was frozen.
 *
 * Usually the service releases the song it is holding. Two cases start it
 * again instead, through the same path a seek uses: a seek moved the point
 * while paused, so what the service holds is the wrong place; or the
 * service says it holds nothing (409) — it restarted during the pause, say.
 */
const resumeMusic = (room: string, channelId: string): Promise<Toggled> => oneAtATime(room, channelId, async () => {
  if (isPausedNow(room, channelId) === false) return UNCHANGED
  const ask = musicRooms.resumeCheck(room, channelId)
  if (!ask.ok) return ask
  let fromSec: number | undefined
  if (ask.restart) {
    fromSec = ask.sec
  } else {
    const how = await musicResume(room, channelId)
    if (how === 'failed') return { ok: false, reason: 'The music could not be resumed. Try again in a moment.' }
    if (how === 'not-held') {
      // A skip, previous or play now while the service was asked has already
      // started the room's song. Starting the old one now could reach the
      // service after that and replace it. The service holds nothing, so
      // there is nothing to put back in line either.
      if (musicRooms.resumeCheck(room, channelId).ticket !== ask.ticket) {
        return isPausedNow(room, channelId) === false
          ? UNCHANGED
          : { ok: false, reason: 'The song changed while resuming it. Try again.' }
      }
      fromSec = ask.sec
    }
  }
  if (fromSec !== undefined && !(await playFrom(room, channelId, ask.now!, fromSec))) {
    return { ok: false, reason: 'The music could not be resumed. Try again in a moment.' }
  }
  const done = musicRooms.resume(room, channelId, ask.ticket, fromSec)
  if (done.ok) return CHANGED
  resyncMusic(room, channelId)
  // Overtaken by a skip, previous or play now: the room is playing, which is
  // what was asked. Only a seek while paused leaves it paused — that one is
  // a real refusal.
  return isPausedNow(room, channelId) === false ? UNCHANGED : done
})

/**
 * Always the full list, never a delta — see broadcastCallState.
 *
 * The audience is worked out the same way, because the room name here is a
 * LIVEKIT room and not a Socket.IO one. Emitting to `voice:<id>` reaches
 * nobody: every member joined `chan:<id>` for that channel at connect, which
 * is a deliberately different string. A first version of this emitted to the
 * LiveKit name and silently told no one — caught by the tests, and the exact
 * confusion the voice suite warns about at the top of its own file.
 */
const musicAudience = (io: IOServer, room: string) => {
  if (room.startsWith('voice:')) return io.to(`chan:${room.slice(6)}`)
  if (room.startsWith('group:')) return io.to(room)
  const [a, b] = room.slice(3).split('_')
  return io.to(`user:${a}`).to(`user:${b}`)
}

const broadcastMusic = (room: string): void => {
  const io = getIO(); if (!io) return
  musicAudience(io, room).emit('music:state', musicRooms.view(room))
  autoplay.check(room)
}

/**
 * What each occupant of a voice room is doing: muted, deafened, sharing.
 *
 * Keyed room -> userId -> state, deliberately parallel to `activeCalls`
 * rather than folded into it. Occupancy is a set and is read as one in a
 * dozen places; widening it to carry per-user detail would cost every one of
 * those call sites.
 *
 * The server has to be the one holding this. A client can observe the mic
 * state of people in the room IT is connected to, but a sidebar shows every
 * voice channel in the server — and deafening is a purely local decision
 * about playback that publishes no track at all, so no other client can
 * observe it however close they are. Both facts have to be told, then fanned
 * out with the occupancy that gives them meaning.
 *
 * Per ROOM, not per user: leaving a channel drops the entry, so nobody
 * carries a stale "sharing" flag into the next one they walk into.
 *
 * `preview` is the sharer's "Let others see a preview of my screen" switch:
 * true unless the client says false, so one from before the switch (which sends
 * nothing) is on. While it is false the server takes and serves no picture from
 * that person (see isPreviewOffIn).
 */
export interface VoiceMemberState { muted: boolean; deafened: boolean; sharing: boolean; preview: boolean }
const voiceStates = new Map<string, Map<string, VoiceMemberState>>()

/**
 * Who is watching each screen share in each call room (see streamWatchers.ts).
 * Lives and dies with the room, like voiceStates: somebody's last seat going
 * takes them off every stream and ends their own, and an emptied room
 * forgets it all.
 */
const streamWatchers = new StreamWatchers()

/**
 * Whether this person has reported that they are sharing their screen in this
 * room. The preview picture is taken only from someone for whom this is true,
 * and dropped wherever it stops being so (see streamPreviews.ts).
 */
export const isSharingIn = (room: string, userId: string): boolean =>
  voiceStates.get(room)?.get(userId)?.sharing === true

/**
 * Whether this person has turned their preview picture off (the switch in
 * Settings › Voice & Video). Asked before a picture is taken and before one is
 * served, so a picture can never be handed out after the switch went off even
 * if some path failed to drop it.
 */
export const isPreviewOffIn = (room: string, userId: string): boolean =>
  voiceStates.get(room)?.get(userId)?.preview === false

/** The states for a room, shaped for the wire. Omitted entirely when empty so
 *  the common case adds nothing to every call:state payload. */
const statesFor = (room: string): Record<string, VoiceMemberState> | undefined => {
  const m = voiceStates.get(room)
  if (!m || m.size === 0) return undefined
  return Object.fromEntries(m)
}

/**
 * Which media server a DM or group call settled on: room -> VoiceServer id,
 * or null for the instance's own.
 *
 * A voice CHANNEL needs nothing like this — its guild answers the question the
 * same way for everyone who asks. A DM has no guild, so the answer used to be
 * "whatever the person asking prefers", and two people with different
 * preferences would mint tokens against two different LiveKit servers, join
 * rooms of the same name on each, and hear silence while the UI showed a call
 * in progress. So the FIRST token issued for a room fixes the answer and every
 * later joiner is handed the same one.
 *
 * Lives beside activeCalls and is cleared with it: once the room is empty the
 * next call is free to land somewhere else.
 *
 * PER-PROCESS, like activeCalls itself. Two API processes would each fix their
 * own answer and reintroduce the split — the same constraint already documented
 * on the server lock in channelsController.
 */
const callVoiceServer = new Map<string, string | null>()

/** The choice already fixed for this room, or `undefined` if it is not fixed
 *  yet. `null` is a real answer (the instance's own server), so callers must
 *  test for `undefined` rather than falsiness. */
export const getCallVoiceServer = (room: string): string | null | undefined =>
  callVoiceServer.get(room)

/**
 * How long a room sits EMPTY before the call in it is declared over.
 *
 * A socket dying is not a hang-up, and the two were being treated as the same
 * event. Taking the person out of occupancy the moment their socket goes is
 * right and stays immediate — every sidebar reads occupancy, and a row for
 * somebody who is not there is the wrong a user notices first. But "the last
 * occupant left, so the call is over" is a second and much larger claim, and a
 * dropped socket is no evidence for it: the LiveKit connection is a separate
 * connection to a separate service and survives the blip untouched, so the
 * person is still in the call, still audible, still a tile on everyone's
 * stage, and `call:rejoin` puts them back within seconds.
 *
 * Concluding it immediately wrote "Call ended" into the conversation's
 * permanent history for every network hiccup — and one `pm2 restart` severs
 * every socket at once, so a single deploy announced the end of every DM and
 * group call on the instance, each of which then carried straight on with the
 * message still sitting in everybody's history.
 *
 * Long enough to cover Socket.IO's reconnect backoff and a deploy's downtime;
 * short enough that somebody who really did close their laptop stops showing
 * as in a call while anyone still cares.
 */
const CALL_END_GRACE_MS = 20_000

/**
 * Read per schedule rather than captured once, so it can be shortened: the
 * tests cannot wait twenty seconds under a twenty-second timeout, and an
 * instance whose users are mostly on flaky mobile networks may want longer.
 * Documented in .env.example. A missing or nonsensical value means the
 * default above, which is the only value any deployment needs to think about.
 */
const callEndGraceMs = (): number => {
  // Tested for emptiness BEFORE Number(), which reads '' as 0 — and .env.example
  // ships the key present and blank, so that would hand every stock install a
  // grace period of nothing and quietly restore the behaviour this removes.
  // An explicit 0 is still honoured: it is the deliberate way to opt out.
  const raw = process.env.CALL_END_GRACE_MS
  if (!raw) return CALL_END_GRACE_MS
  const ms = Number(raw)
  return Number.isFinite(ms) && ms >= 0 ? ms : CALL_END_GRACE_MS
}

/** Rooms that emptied through a dropped socket and whose end has not been
 *  concluded yet. One timer per room — re-entering the room cancels it. */
const pendingCallEnd = new Map<string, NodeJS.Timeout>()

/** Who a "Call ended" message is attributed to: the occupant whose leaving
 *  emptied the room. Passed around because the write can happen a grace period
 *  after the socket that knew these two values is gone. */
type CallAuthor = { id: string; name: string }

/**
 * Whether a room is inside its grace period — its call is still live, it has
 * simply lost every socket that was watching it.
 *
 * Exported for the tests, which assert on this directly: the absence of a
 * "Call ended" message proves nothing on its own, since it may simply not have
 * been written yet.
 */
export const callEndPending = (room: string): boolean => pendingCallEnd.has(room)

/** Stop a pending end. Every path that puts somebody INTO a room calls this:
 *  an occupied room is self-evidently not one whose call is over. */
const cancelCallEnd = (room: string): void => {
  const timer = pendingCallEnd.get(room)
  if (!timer) return
  clearTimeout(timer)
  pendingCallEnd.delete(room)
}

/**
 * Abandon every pending end without concluding any of them.
 *
 * Called from the shutdown path in server/index.ts. The timers are unref'd, so
 * an immediate exit would already skip them, but `httpServer.close()` waits
 * for open connections to end and a grace period can expire inside that wait.
 * A call this process is about to stop tracking is not a call that ended — on
 * a restart the clients come back to the NEW process and rejoin, so a parting
 * message from this one is exactly the bug the grace period exists to remove.
 */
export const cancelAllCallEnds = (): void => {
  for (const timer of pendingCallEnd.values()) clearTimeout(timer)
  pendingCallEnd.clear()
}

/**
 * Drop the occupancy and per-member state of a room that has just emptied.
 *
 * Immediate on every path, whatever is then decided about the CALL. Every
 * surface reads these two together, so state outliving its occupant renders a
 * ghost row.
 */
const forgetEmptyRoom = (room: string): void => {
  activeCalls.delete(room)
  voiceStates.delete(room)
  streamWatchers.forgetRoom(room)
  streamPreviews.forgetRoom(room)
  callSeats.delete(room)
  unanswered.delete(room)
}

/**
 * Who vouches for each occupant: room -> userId -> the holders of their seat.
 *
 * A holder is a socket id — the connection that joined or rejoined — or
 * LIVEKIT, when the media server's own roster is what put the person there
 * (see the roster section below). A person is in the room while ANY holder
 * vouches for them, and leaves only when the last one lets go.
 *
 * Occupancy used to be one entry per person while everything that adds and
 * removes it is per connection, and that mismatch is what took people out of
 * the list while they were still in the call. A browser on a shaky network
 * learns first that its connection died and is back on a new one, rejoined,
 * within a couple of seconds; the server only gives up on the old connection
 * when its ping goes unanswered, up to fifteen seconds later. The rejoin found
 * the person already listed and changed nothing, and the old connection's
 * disconnect then deleted the only entry there was. The same went for two
 * devices: either one leaving took the person out while the other was in the
 * call. presence.ts counts sockets per user for exactly this reason; calls
 * never did.
 *
 * `activeCalls` stays as it was — the people in each room — and is kept in
 * step here, so the dozen places that read it read the same thing as before.
 */
const callSeats = new Map<string, Map<string, Set<string>>>()

/** The holder that stands for the media server's roster rather than a connection. */
const LIVEKIT = 'livekit'

/** Add one holder's claim. True when the person is new to the room. */
const takeSeat = (room: string, userId: string, holder: string): boolean => {
  let byUser = callSeats.get(room)
  if (!byUser) { byUser = new Map(); callSeats.set(room, byUser) }
  let holders = byUser.get(userId)
  const isNew = !holders || holders.size === 0
  if (!holders) { holders = new Set(); byUser.set(userId, holders) }
  holders.add(holder)
  let set = activeCalls.get(room)
  if (!set) { set = new Set(); activeCalls.set(room, set) }
  set.add(userId)
  return isNew
}

/** Withdraw one holder's claim. True when that was the person's last one. */
const releaseSeat = (room: string, userId: string, holder: string): boolean => {
  const byUser = callSeats.get(room)
  const holders = byUser?.get(userId)
  if (!byUser || !holders || !holders.delete(holder)) return false
  if (holders.size > 0) return false
  byUser.delete(userId)
  if (byUser.size === 0) callSeats.delete(room)
  activeCalls.get(room)?.delete(userId)
  return true
}

const holdsSeat = (room: string, userId: string, holder: string): boolean =>
  callSeats.get(room)?.get(userId)?.has(holder) ?? false

/** How many holders vouch for this person in this room. */
const seatHolders = (room: string, userId: string): number =>
  callSeats.get(room)?.get(userId)?.size ?? 0

/**
 * The music half of somebody's last seat going: they stop listening (leaving
 * the call leaves its music; the channel keeps its own grace period, which
 * starts if they were its last listener), their vote goes with them, and what
 * is left may now be enough to skip. Run AFTER they are out of `activeCalls`:
 * settling a vote asks whether its voter is still in the call, and one who is
 * still listed would keep it. Shared by every way a seat goes, so a moderator's
 * removal cannot leave a ghost listener who inflates the votes needed and
 * keeps a channel from ever arming its empty-close timer.
 */
const musicPersonLeft = (room: string, userId: string): void => {
  const stopped = musicRooms.forget(userId).includes(room)
  const settled = settleMusicVotes(room)
  if (stopped || settled) broadcastMusic(room)
}

/**
 * The things that follow somebody's last seat in a room going, apart from the
 * broadcast. Their state goes with them — state outliving its occupant renders
 * a ghost row — and their music, since leaving the call leaves its music (not
 * a teardown: the channel keeps its own grace period). A room left empty is
 * forgotten at once; whether its CALL is over depends on how they went: a
 * hang-up says so, anything else waits out the grace period (scheduleCallEnd).
 */
const personLeft = (room: string, userId: string, conclusive: boolean, author: CallAuthor): void => {
  musicPersonLeft(room, userId)
  const st = voiceStates.get(room)
  if (st) { st.delete(userId); if (st.size === 0) voiceStates.delete(room) }
  streamPreviews.drop(room, userId)
  const watchChanged = streamWatchers.dropPerson(room, userId)
  if ((activeCalls.get(room)?.size ?? 0) > 0) {
    if (watchChanged) broadcastStreamWatchers(room)
    return
  }
  forgetEmptyRoom(room)
  if (conclusive) {
    releaseCallRoom(room)
    void postCallEnded(room, author)
  } else {
    scheduleCallEnd(room, author)
  }
}

// ── The media server's roster ─────────────────────────────────────────────
/**
 * Who LiveKit has in a call room: their identities, or null when it cannot be
 * asked. Seats come and go over sockets, and that covers every page that can
 * talk to the server — not one whose connection is down for longer than a
 * blip while LiveKit carries on, one frozen in a background tab, or one that
 * joined with its socket already gone (the token comes over HTTP). Those
 * people are in the call, heard by everyone, and the list said otherwise. So
 * the server asks LiveKit, and seats anybody it lists whom no connection
 * vouches for, under the LIVEKIT holder.
 *
 * Its word only ever stands in for a connection: a seat a socket holds is
 * never taken away because LiveKit did not list the person — they may be
 * between two of LiveKit's own reconnects — and no answer is no information,
 * changing nothing either way. Replaceable for the tests.
 */
type RosterProbe = (room: string) => Promise<string[] | null>
const defaultRosterProbe: RosterProbe = room => listRoomIdentities(room, callVoiceServer.get(room))
let rosterProbe: RosterProbe = defaultRosterProbe
/** For the tests: answer for the media server. null puts the real one back. */
export const setRosterProbe = (probe: RosterProbe | null): void => { rosterProbe = probe ?? defaultRosterProbe }

const askRoster = async (room: string): Promise<Set<string> | null> => {
  try {
    const ids = await rosterProbe(room)
    // People only: the music service is in the room as a participant too, and
    // anything that is not a user id is nobody this server could seat.
    return ids ? new Set(ids.filter(id => /^[a-f\d]{24}$/i.test(id))) : null
  } catch {
    return null
  }
}

/**
 * People who just hung up or were removed, per room, until when. LiveKit can
 * still list somebody for a moment after they leave, and that must not seat
 * them straight back. A connection seating them again clears it.
 */
const recentlyLeft = new Map<string, number>()
const LEFT_QUIET_MS = 20_000
const leftKey = (room: string, userId: string) => `${room}|${userId}`
const noteLeft = (room: string, userId: string): void => {
  recentlyLeft.set(leftKey(room, userId), Date.now() + LEFT_QUIET_MS)
}
const leftRecently = (room: string, userId: string): boolean => {
  const until = recentlyLeft.get(leftKey(room, userId))
  if (until === undefined) return false
  if (until > Date.now()) return true
  recentlyLeft.delete(leftKey(room, userId))
  return false
}

/**
 * Rooms a token was just issued for, until when. A page whose socket is down
 * can still join (the token comes over HTTP), and its room may hold nobody
 * this server knows about yet; the sweep looks at it for a while anyway.
 */
const tokenWatch = new Map<string, number>()
const TOKEN_WATCH_MS = 60_000
export const noteCallTokenIssued = (room: string): void => { tokenWatch.set(room, Date.now() + TOKEN_WATCH_MS) }

/**
 * What a room name says about joining it, as `userId` would: the arguments
 * canJoinCall takes. Null for a room this user could not be in at all.
 */
const joinSpecFor = (room: string, userId: string): { kind: 'dm' | 'group' | 'channel'; conversationId: string } | null => {
  if (room.startsWith('voice:')) return { kind: 'channel', conversationId: room.slice(6) }
  if (room.startsWith('group:')) return { kind: 'group', conversationId: room.slice(6) }
  if (!room.startsWith('dm:')) return null
  const ids = room.slice(3).split('_')
  if (ids.length !== 2 || !ids.includes(userId)) return null
  return { kind: 'dm', conversationId: ids[0] === userId ? ids[1] : ids[0] }
}

/**
 * How many times in a row LiveKit could not say who is in a room. No answer
 * changes nothing — except that a seat held only on LiveKit's word cannot
 * outlive LiveKit's silence for ever: after STAND_IN_UNANSWERED_LIMIT checks
 * (about two minutes at STAND_IN_CHECK_MS) nobody vouches for it any more.
 */
const unanswered = new Map<string, number>()
export const STAND_IN_UNANSWERED_LIMIT = 40

/** Let go of every LIVEKIT seat in a room, as LiveKit not listing them would. */
const dropStandIns = (room: string): boolean => {
  let changed = false
  for (const [userId, holders] of [...(callSeats.get(room) ?? [])]) {
    if (!holders.has(LIVEKIT)) continue
    if (releaseSeat(room, userId, LIVEKIT)) {
      personLeft(room, userId, false, { id: userId, name: '' })
      changed = true
    }
  }
  return changed
}

/**
 * Bring one room's occupancy into line with LiveKit: seat whoever it lists
 * that nobody seats (and may be there), and let go of LIVEKIT seats for
 * whoever it no longer lists. Returns false when LiveKit could not be asked.
 */
const reconcileRoom = async (room: string): Promise<boolean> => {
  const present = await askRoster(room)
  if (!present) {
    const misses = (unanswered.get(room) ?? 0) + 1
    unanswered.set(room, misses)
    if (misses >= STAND_IN_UNANSWERED_LIMIT) {
      unanswered.delete(room)
      if (dropStandIns(room)) broadcastCallState(room)
    }
    return false
  }
  unanswered.delete(room)
  let changed = false
  for (const [userId, holders] of [...(callSeats.get(room) ?? [])]) {
    if (!holders.has(LIVEKIT) || present.has(userId)) continue
    if (releaseSeat(room, userId, LIVEKIT)) {
      personLeft(room, userId, false, { id: userId, name: '' })
      changed = true
    }
  }
  for (const userId of present) {
    if (activeCalls.get(room)?.has(userId) || leftRecently(room, userId)) continue
    const spec = joinSpecFor(room, userId)
    if (!spec || !await canJoinCall(spec.kind, spec.conversationId, userId)) continue
    // Seated by a connection, or seen leaving, while the check ran.
    if (activeCalls.get(room)?.has(userId) || leftRecently(room, userId)) continue
    // Somebody is in it, so this is a call carrying on, not a new one: no
    // pending end, and the start it already had.
    cancelCallEnd(room)
    noteCallStarted(room)
    takeSeat(room, userId, LIVEKIT)
    changed = true
  }
  if (changed) broadcastCallState(room)
  return true
}

let sweeping = false
const reconcileAll = async (rooms: Iterable<string>): Promise<void> => {
  if (sweeping) return
  sweeping = true
  try {
    for (const room of rooms) {
      try { await reconcileRoom(room) } catch (err) { console.error('[WS] roster sweep', room, err) }
    }
  } finally {
    sweeping = false
  }
}

/**
 * Reconcile every room worth asking about: the occupied ones, the ones whose
 * call end is pending, and the ones a token was just issued for. One room at a
 * time, and never two sweeps at once. Exported for the tests, which sweep by
 * hand; the server sweeps every CALL_ROSTER_SWEEP_MS (see initSocket).
 */
export const sweepCallRosters = async (): Promise<void> => {
  const now = Date.now()
  for (const [room, until] of tokenWatch) if (until <= now) tokenWatch.delete(room)
  const rooms = new Set<string>([...pendingCallEnd.keys(), ...tokenWatch.keys()])
  for (const [room, members] of activeCalls) if (members.size > 0) rooms.add(room)
  await reconcileAll(rooms)
}

/**
 * How often rooms holding a LIVEKIT seat are checked, between sweeps. Such a
 * seat stands in for somebody whose connection dropped while LiveKit still
 * had them — usually a page about to reconnect, but sometimes a browser that
 * crashed or a laptop that closed, which LiveKit takes a while to notice. A
 * quick look keeps the list from holding them much longer than LiveKit does.
 */
const STAND_IN_CHECK_MS = 3_000

/** Reconcile only the rooms holding a LIVEKIT seat. Exported for the tests. */
export const sweepStandInRooms = async (): Promise<void> => {
  const rooms: string[] = []
  for (const [room, byUser] of callSeats) {
    if ([...byUser.values()].some(holders => holders.has(LIVEKIT))) rooms.push(room)
  }
  if (rooms.length) await reconcileAll(rooms)
}

/**
 * How often the server asks LiveKit about live rooms. 0 turns the sweep off,
 * which only the tests want; a missing or nonsensical value means the default.
 */
const rosterSweepMs = (): number => {
  const raw = process.env.CALL_ROSTER_SWEEP_MS
  if (!raw) return 15_000
  const ms = Number(raw)
  return Number.isFinite(ms) && ms >= 0 ? ms : 15_000
}

/**
 * Let go of a room that is empty for good: the next call in it is free to
 * settle on a different media server, and no end is pending on it any more.
 *
 * Separate from the "Call ended" message because the two have different
 * audiences and one path wants only this half — see dropFromCall.
 */
const releaseCallRoom = (room: string): void => {
  cancelCallEnd(room)
  callVoiceServer.delete(room)
  callStartedAt.delete(room)
}

/** How many people are in a call room right now, and whether a given user is
 *  already one of them. Occupancy is the only thing a user limit can be checked
 *  against, and it lives here rather than in the database because a call is
 *  live state, not a record. */
export const callOccupancy = (room: string): number => activeCalls.get(room)?.size ?? 0
export const isInCall = (room: string, userId: string): boolean =>
  activeCalls.get(room)?.has(userId) ?? false

/**
 * The voice CHANNEL room this user is sitting in, or null.
 *
 * Voice moderation needs it because a moderator acts on a person, not on a
 * room: "mute them" carries no channel, and the answer is wherever they
 * currently are. Restricted to `voice:` rooms deliberately — a server mute is a
 * guild power and must not reach into somebody's DM call, which belongs to no
 * server and to no moderator.
 *
 * One room per user by construction: `call:join` adds to whichever room is
 * being joined and `leaveCall` removes it, and a client can only hold one voice
 * connection at a time. The scan is over rooms rather than users because
 * `activeCalls` is keyed that way, and a server has at most a handful live.
 */
export const voiceRoomOfUser = (userId: string): string | null => {
  for (const [room, members] of activeCalls) {
    if (room.startsWith('voice:') && members.has(userId)) return room
  }
  return null
}

/** Fix the choice for a room, if it is not fixed already. Returns what the
 *  room is now on, which is NOT necessarily what was passed. */
export const fixCallVoiceServer = (room: string, id: string | null): string | null => {
  if (!callVoiceServer.has(room)) callVoiceServer.set(room, id)
  return callVoiceServer.get(room)!
}

/** Move a room that is already fixed. Unlike `fixCallVoiceServer` this
 *  overwrites, and is only reached from the deliberate "move this call"
 *  action — never from an ordinary join, which must never relocate a call out
 *  from under the people already in it. */
export const setCallVoiceServer = (room: string, id: string | null): void => {
  callVoiceServer.set(room, id)
}

/**
 * Tell everyone IN a call that it has moved, so they rejoin.
 *
 * Addressed to the occupants through their personal rooms rather than
 * reproducing broadcastCall's prefix grammar: only people actually in the call
 * have to do anything, and `activeCalls` already knows exactly who they are.
 * People merely watching the call badge see no change, because nothing they
 * can see has changed.
 */
export const announceCallVoiceServer = (
  room: string, voiceServer: { id: string | null; name: string },
): void => {
  const io = getIO(); if (!io) return
  for (const uid of activeCalls.get(room) ?? []) {
    io.to(`user:${uid}`).emit('call:voice-server', { room, voiceServer })
  }
}

let _io: IOServer | null = null
/**
 * Which server a voice channel belongs to.
 *
 * `call:state` names its room as `voice:<channelId>`, and the client uses
 * that occupancy to mark a server in the rail as having someone in voice.
 * But the client only knows a channel's server for servers it has actually
 * opened — it fetches channels lazily — so on a fresh load it receives
 * occupancy it cannot attribute to anything.
 *
 * Sending the server id alongside costs two fields and removes the need for
 * the client to either poll or fetch every server's channel list on boot.
 * Filled as sockets connect and as channels are created; a miss is harmless
 * and simply means the payload carries no serverId.
 */
const channelServer = new Map<string, string>()
export const rememberChannelServer = (channelId: string, serverId: string): void => {
  channelServer.set(channelId, serverId)
}
export const forgetChannelServer = (channelId: string): void => {
  channelServer.delete(channelId)
}
export const getIO = (): IOServer | null => _io

/**
 * Fan a room's occupancy and per-member state out to whoever should see it.
 *
 * Hoisted out of the connection handler so voice MODERATION can reach it: a
 * moderator disconnecting somebody has to correct everyone's occupancy, and
 * they act from an HTTP request that has no socket of its own. The handler
 * delegates here rather than keeping a second copy — two implementations of
 * this fan-out would drift, and the symptom would be one surface showing a
 * person in a channel they had left.
 */
/**
 * One room's occupancy and state, shaped for `call:state`.
 *
 * Split out because `call:rejoin` answers the socket that asked as well as
 * telling the room: a socket that has just reconnected may not be back in
 * `chan:<id>` yet — the handlers are registered synchronously but the room
 * joins are in the async setup below — so a broadcast alone can arrive before
 * it is listening, and it would be the one client missing itself from the
 * list. Two builders of this payload would be two chances to drift.
 */
const callStatePayload = (room: string) => {
  const userIds = [...(activeCalls.get(room) ?? [])]
  // serverId only means anything for a voice room, and only when we know
  // it — see channelServer. The client uses it to attribute occupancy to
  // a server whose channel list it has not fetched.
  const serverId = room.startsWith('voice:') ? channelServer.get(room.slice(6)) : undefined
  const states = statesFor(room)
  // Only for an occupied room. A room inside its grace period still has a
  // start time on file (so the call keeps it if somebody comes back), but it
  // has nobody in it, and "when did this call start" has no answer to give.
  const startedAt = userIds.length > 0 ? callStartedAt.get(room) : undefined
  return {
    room, userIds,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(serverId ? { serverId } : {}), ...(states ? { states } : {}),
  }
}

export const broadcastCallState = (room: string): void => {
  const io = _io
  if (!io) return
  const payload = callStatePayload(room)
  if (room.startsWith('voice:')) {
    // Occupancy is server-wide news: everyone should see who is sitting in
    // a voice channel without being in it. Every member joined the socket
    // room `chan:<id>` for this channel at connect, so it is exactly the
    // right audience — note that is the SOCKET room, deliberately named
    // differently from this LiveKit room.
    io.to(`chan:${room.slice(6)}`).emit('call:state', payload)
  } else if (room.startsWith('group:')) {
    io.to(room).emit('call:state', payload)
  } else {
    // DM last, because this branch PARSES the room name and would happily
    // produce nonsense from any prefix it does not recognise.
    const [a, b] = room.slice(3).split('_')
    io.to(`user:${a}`).to(`user:${b}`).emit('call:state', payload)
  }
}

/**
 * Who is watching each stream in this room, as `stream:watchers`.
 *
 * To the connections seated in the call and nobody else: unlike occupancy,
 * which a whole server sees in its sidebar, this is the call's own business,
 * and a voice channel's `chan:` room reaches everyone who can see the channel.
 * A person LiveKit alone vouches for (their socket is gone) has no connection
 * to tell; their page hears the current picture when it rejoins.
 */
const broadcastStreamWatchers = (room: string): void => {
  const io = _io
  if (!io) return
  const ids: string[] = []
  for (const holders of callSeats.get(room)?.values() ?? []) {
    for (const h of holders) if (h !== LIVEKIT) ids.push(h)
  }
  if (ids.length) io.to(ids).emit('stream:watchers', { room, streams: streamWatchers.view(room) })
}

/**
 * The name a call's system lines ("X started a call", "Call ended") go under:
 * the person's display name, else their username — the rule an ordinary message
 * follows for its author. The username on its own is what these lines used to
 * carry, so the web client printed "t11b_mvkppvuf started a call" and a phone
 * that remembers the last name it saw for somebody learned the username from the
 * line and rang with it.
 *
 * Looked up when the line is written, not taken from the socket: a connection
 * lives for hours and the person may have renamed themselves since, and the
 * socket's own copy is only filled in once its async setup has finished, so a
 * call joined straight after connecting would still carry the username.
 * [fallback] is the name the caller already holds, for a lookup that fails.
 */
const callLineName = async (userId: string, fallback: string): Promise<string> => {
  try {
    const u = await User.findById(userId).select('displayName username').lean()
    return u?.displayName || u?.username || fallback
  } catch {
    return fallback
  }
}

/**
 * Write "Call ended" into the conversation the room belongs to.
 *
 * Module level rather than a closure over the socket that triggered it,
 * because the write can happen a grace period after that socket is gone — so
 * there is no `userId`/`username` in scope by then, and the author has to be
 * carried in. Derives the conversation straight from the room name for the
 * same reason: the leaver's own closure state is not available to be trusted.
 */
const postCallEnded = async (room: string, author: CallAuthor) => {
  const io = _io
  if (!io) return
  // The other half of the no-system-message rule: a voice channel has no
  // text history to announce into, and the DM branch below would parse
  // `voice:<id>` into a garbage conversationId rather than refusing it.
  if (room.startsWith('voice:')) return
  try {
    const isGroup = room.startsWith('group:')
    const conversationId = isGroup ? room.slice(6) : room.slice(3)
    const authorName = await callLineName(author.id, author.name)
    const msg = await Message.create({
      conversationId, kind: 'system', systemType: 'call',
      authorId: author.id, authorName, authorAvatar: null, content: 'Call ended',
    })
    const payload = {
      _id: msg._id.toString(), conversationId, kind: 'system', systemType: 'call',
      authorId: author.id, authorName, authorAvatar: null, content: 'Call ended',
      reactions: [], pinned: false, edited: false, replyTo: null,
      createdAt: msg.createdAt.toISOString(),
    }
    if (isGroup) io.to(room).emit('group:receive', payload)
    else { const [a, b] = conversationId.split('_'); io.to(`user:${a}`).to(`user:${b}`).emit('dm:receive', payload) }
  } catch (err) { console.error('[WS] postCallEnded', err) }
}

/**
 * Conclude, after the grace period, that the call in an emptied room is over.
 *
 * Scheduled only from the paths that are no evidence the person left: a
 * dropped socket, a device taken over by another, LiveKit no longer listing
 * somebody it had seated. A deliberate `call:leave` and a moderator's eviction
 * both end the call on the spot — they are evidence about the person, not
 * about the network.
 */
const scheduleCallEnd = (room: string, author: CallAuthor): void => {
  cancelCallEnd(room)
  const timer = setTimeout(() => { void concludeCallEnd(room, author, timer) }, callEndGraceMs())
  /*
   * Unref'd deliberately, and not only so a pending end cannot hold a
   * shutdown open for the whole grace period: a process on its way out must
   * NOT write "Call ended". `pm2 restart` is the case that matters — every
   * socket drops, every room empties, and the clients come back to the new
   * process and rejoin there. See cancelAllCallEnds, which closes the window
   * where the exit is slow enough for a grace period to expire inside it.
   */
  timer.unref?.()
  pendingCallEnd.set(room, timer)
}

/**
 * The grace period is up. Before anything is written, LiveKit is asked whether
 * the room really is empty: somebody whose connection has been down for longer
 * than the grace period can still be in the call, heard by everyone, and a
 * "Call ended" under a call that carries on is the wrong this exists to
 * prevent. Anybody it lists is seated again (reconcileRoom) and the end is off.
 * An answer that cannot be had changes nothing, and the call ends as before.
 */
const concludeCallEnd = async (room: string, author: CallAuthor, timer: NodeJS.Timeout): Promise<void> => {
  if (pendingCallEnd.get(room) !== timer) return
  if ((activeCalls.get(room)?.size ?? 0) === 0) await reconcileRoom(room)
  // Cancelled or re-armed while LiveKit answered: somebody came back, or a
  // newer end is pending.
  if (pendingCallEnd.get(room) !== timer) return
  pendingCallEnd.delete(room)
  // Belt and braces: every path that re-enters a room cancels this timer, so
  // arriving here with occupants would be a bug — and the cost of being
  // wrong is a message in somebody's history that nothing ever takes back.
  if ((activeCalls.get(room)?.size ?? 0) > 0) return
  releaseCallRoom(room)
  void postCallEnded(room, author)
}

/**
 * Remove somebody from a call from OUTSIDE their own socket.
 *
 * The ordinary path is `call:leave`, which only ever deletes the caller's own
 * id. This is the moderated path, and it has to exist separately: LiveKit
 * having evicted a participant does not tell this process anything, so without
 * it the person would sit in every sidebar as a ghost occupant until their
 * socket happened to disconnect.
 *
 * Emptying a room THIS way ends the call immediately, with no grace period. A
 * moderator removing the last person is not a network blip — it is the one
 * case where somebody has decided the person is out, and there is nobody left
 * to come back. The grace period exists because a dropped socket is no
 * evidence a call ended; an eviction is precisely that evidence.
 */
export const dropFromCall = (room: string, userId: string): boolean => {
  const set = activeCalls.get(room)
  if (!set || !set.has(userId)) return false
  // Every seat they hold, on every device: the moderator acted on the person.
  // And LiveKit may still list them for a moment after the eviction.
  callSeats.get(room)?.delete(userId)
  if (callSeats.get(room)?.size === 0) callSeats.delete(room)
  noteLeft(room, userId)
  set.delete(userId)
  // Their music goes with them, as on every other way out; before the room is
  // released below, and after the seat is gone (see musicPersonLeft).
  musicPersonLeft(room, userId)
  const st = voiceStates.get(room)
  if (st) { st.delete(userId); if (st.size === 0) voiceStates.delete(room) }
  streamPreviews.drop(room, userId)
  if (streamWatchers.dropPerson(room, userId) && set.size > 0) broadcastStreamWatchers(room)
  if (set.size === 0) {
    forgetEmptyRoom(room)
    /*
     * The room is released but nothing is announced, which is also why this
     * needs no author. Every caller derives the room from a channel — and
     * voiceRoomOfUser, which the other one asks, answers for `voice:` rooms
     * only — so this path only ever sees a voice channel, and a voice channel
     * has no text history for a system message to land in. A caller that ever
     * brings a dm: or group: room here has to decide who the message is from
     * before it can be written.
     */
    releaseCallRoom(room)
  }
  broadcastCallState(room)
  return true
}

// Helper: get partner ID from a DM conversationId
const getPartner = (convId: string, myId: string) =>
  convId.split('_').find(p => p !== myId) ?? null

/**
 * May this user touch this message at all?
 *
 * Pin and react previously had no check whatsoever — findById, mutate, save —
 * so any authenticated user could pin or react to ANY message in the database
 * by id, including DMs between other people. Mongo ObjectIds embed a timestamp
 * and counter, so they enumerate; this was not protected by obscurity.
 *
 * Edit and delete were fine because they check authorship, but authorship is
 * the wrong test for pin/react: both are things a participant may legitimately
 * do to someone else's message. The right test is membership of the
 * conversation, which is what this does.
 */
const canAccessMessage = async (msg: { conversationId: string; kind: string }, userId: string) => {
  if (msg.kind === 'group') {
    const group = await Conversation.findById(msg.conversationId).select('members').lean()
    return !!group && group.members.some(m => m.toString() === userId)
  }
  if (msg.kind === 'channel') {
    // A channel has no member list of its own — access follows the server's
    // membership. Without this branch, a channel message fell through to
    // the DM check below: its conversationId is a bare ObjectId with no
    // underscore, so split('_').includes(userId) was always false and
    // pin/react were permanently "Not allowed" in every channel.
    const channel = await Channel.findById(msg.conversationId).select('server').lean()
    if (!channel) return false
    const server = await Server.findById(channel.server).select('members').lean()
    return !!server && server.members.some(m => m.toString() === userId)
  }
  // DM/system: the conversationId is the two participant ids joined, so
  // membership is simply being one of them.
  return msg.conversationId.split('_').includes(userId)
}

/**
 * Effective channel permissions for the conversation a message lives in.
 *
 * `canAccessMessage` above answers "may you see this at all", which for a
 * channel is server membership. That is not enough for the actions that go
 * beyond reading: reacting, pinning and deleting somebody else's message are
 * each their own permission, and each can be granted or denied by a channel
 * overwrite.
 *
 * Returns null for a DM or a group, which have no overwrites and no roles —
 * callers read null as "not a channel, so channel permissions do not apply"
 * rather than as a denial.
 *
 * Four queries, and deliberately not cached: a permission read from a stale
 * cache is a permission that keeps working after it was taken away. Reactions
 * are the hottest caller and are still a human clicking a button.
 */
const channelPermsFor = async (
  msg: { conversationId: string; kind: string }, userId: string,
): Promise<bigint | null> => {
  if (msg.kind !== 'channel') return null
  const channel = await Channel.findById(msg.conversationId)
    .select('server category overwrites').lean()
  if (!channel) return null
  const server = await Server.findById(channel.server)
  if (!server) return null
  const access = await loadAccess(server, userId)
  const cat = (channel as any).category
    ? await Category.findById((channel as any).category).select('overwrites').lean()
    : null
  return channelBits(
    access,
    parseOverwrites((cat as any)?.overwrites),
    parseOverwrites((channel as any).overwrites),
  )
}

/**
 * Whether a channel action is allowed, for a handler that may also be serving
 * a DM or a group.
 *
 * `null` bits mean the message is not in a channel, and every one of these
 * permissions is a guild concept — nobody administers a DM, so nothing there
 * is denied on these grounds.
 */
const allowsInChannel = (bits: bigint | null, perm: PermissionName): boolean =>
  bits === null || hasPerm(bits, perm)

/**
 * May this user actually be added to this call's occupancy?
 *
 * `call:join` used to run no check at all: an authenticated user naming ANY
 * channel or group id landed in `activeCalls` and was broadcast to every real
 * member of that server or group, with no way for anyone to evict the
 * phantom occupant afterwards — `leaveCall` only ever removes the caller.
 *
 * Every branch mirrors the checks `getVoiceToken` (voiceController.ts)
 * already runs for `POST /voice/token`, rather than inventing a second,
 * possibly-different set of rules for the socket path:
 *
 *   - channel: Channel -> Server -> members (same resolution as
 *     `canAccessMessage`'s channel branch above), AND ViewChannels and
 *     Connect through the category and the channel, exactly as the voice
 *     token route resolves them. A seat is a second door into the call and
 *     carries the room's live picture of who shares and who watches them
 *     (`stream:watchers`) and the right to put a preview picture there, so
 *     it may not be wider than the token: a member who cannot see a private
 *     channel could otherwise sit in it with a modified client. AND
 *     `channel.type === 'voice'`. Without the type check, a member could name a TEXT channel:
 *     they could never actually join its LiveKit room, but `voice:<id>` still
 *     entered `activeCalls` and `call:state` fanned out to `chan:<id>` —
 *     every member of the server — as permanent phantom occupancy in a
 *     channel that can never display it, with nothing to ever evict it.
 *   - dm: the named partner must be a real user, and must not be the caller.
 *     Without this, `callRoom`'s dm branch — `dm:${dmConvId(userId,
 *     convId)}` — happily builds a room from ANY string, and
 *     `postCallSystem`/`postCallEnded` write a real `Message` into it
 *     (`dmConvId(userId, junk)`) and emit to `user:<junk>`. Looped, that is
 *     unbounded database growth driven by one authenticated client.
 *     And the two must be allowed to message each other (canDM): a call
 *     rings the other person and leaves a line in their conversation, so it
 *     may reach exactly the people a message may, and no one else. The
 *     voice token and call-move endpoints apply the same rule.
 *   - group: Conversation -> members, same as `canAccessMessage`'s group
 *     branch above.
 *
 * Any lookup failure (malformed id, doc deleted mid-flight) reads as "not
 * allowed" rather than throwing out of a handler with no surrounding
 * try/catch.
 */
const canJoinCall = async (
  kind: 'dm' | 'group' | 'channel', conversationId: string, userId: string,
): Promise<boolean> => {
  try {
    if (kind === 'channel') {
      const channel = await Channel.findById(conversationId).select('server type category overwrites').lean()
      if (!channel || channel.type !== 'voice') return false
      const server = await Server.findById(channel.server)
      if (!server || !server.members.some(m => m.toString() === userId)) return false
      const access = await loadAccess(server, userId)
      const cat = channel.category ? await Category.findById(channel.category) : null
      const bits = channelBits(access, parseOverwrites(cat?.overwrites), parseOverwrites((channel as any).overwrites))
      return hasPerm(bits, 'ViewChannels') && hasPerm(bits, 'Connect')
    }
    if (kind === 'dm') {
      if (conversationId === userId) return false
      const partner = await User.findById(conversationId).select('_id').lean()
      return !!partner && await canDM(userId, conversationId)
    }
    const group = await Conversation.findById(conversationId).select('members').lean()
    return !!group && group.members.some(m => m.toString() === userId)
  } catch {
    return false
  }
}

/**
 * Everyone entitled to hear this user's presence: their accepted friends,
 * plus everyone who shares a server with them — deduplicated, minus the
 * user themselves.
 *
 * Queried fresh on every call rather than cached in the connection closure.
 * The old closure was computed once at connect and never touched again, so
 * a server membership change made mid-connection (someone else joining or
 * leaving a shared server) left it silently wrong for the rest of the
 * socket's life — the exact bug this replaces. Presence events (connect,
 * disconnect, status change, idle toggle) are rare enough that two indexed
 * queries at emit time is a negligible cost at this app's scale, and this
 * removes the entire staleness class rather than adding cache-invalidation
 * hooks that would have to be remembered at every future membership-changing
 * call site (join, leave, kick, server delete, ...).
 *
 * `knownServers`, when given, is a `Server.find({ members: userId })` result
 * the caller already ran for another purpose (connect-time channel-room
 * joining does exactly this query) so this doesn't run it a second time.
 */
const presenceAudience = async (
  userId: string,
  knownServers?: { members: unknown[] }[],
): Promise<string[]> => {
  const fr = await Friendship.find({
    status: 'accepted',
    $or: [{ requester: userId }, { receiver: userId }],
  }).select('requester receiver').lean()
  const friendIds = fr.map(f =>
    f.requester.toString() === userId ? f.receiver.toString() : f.requester.toString())

  const servers = knownServers ?? await Server.find({ members: userId }).select('members').lean()
  const coMemberIds = servers.flatMap(s => s.members.map(m => (m as any).toString()))

  return [...new Set([...friendIds, ...coMemberIds])].filter(id => id !== userId)
}

/**
 * One bad event must not stop the server.
 *
 * Socket.IO calls each listener from its own event-loop callback, so a
 * listener that throws is caught by nothing and the process exits, dropping
 * every connection on the instance. A listener that returns a rejected promise
 * is only kept from doing the same by the process-wide handler in index.ts.
 *
 * This wraps `socket.on` for one connection, so every listener registered
 * through it, today's and any added later, is caught where it runs: a throw or
 * a rejection becomes one log line. Handlers still check their own payloads;
 * this is the floor under them, not a substitute. The log line carries the
 * message only, so a client sending junk cannot fill the log with stacks.
 */
export const guardListeners = (socket: Socket): void => {
  type Listener = (...args: unknown[]) => unknown
  const register = socket.on.bind(socket) as unknown as (event: string, listener: Listener) => Socket
  const report = (event: string, err: unknown) =>
    console.error(`[WS] ${event} failed:`, err instanceof Error ? err.message : err)
  const guarded = (event: string, listener: Listener) => register(event, (...args: unknown[]) => {
    try {
      const out = listener(...args)
      if (out instanceof Promise) out.catch(err => report(event, err))
    } catch (err) {
      report(event, err)
    }
  })
  socket.on = guarded as unknown as Socket['on']
}

export const initSocket = (httpServer: HttpServer): IOServer => {
  const io = new IOServer(httpServer, {
    cors: { origin: config.cors.clientOrigin, credentials: true },
    transports: ['websocket', 'polling'],
    // Detect dead connections in ~15s instead of the ~45s default, so a killed
    // tab or dropped network stops showing the user as online for so long.
    pingInterval: 10000,
    pingTimeout: 5000,
  })
  _io = io

  // Ask LiveKit about live rooms every so often: see reconcileRoom. Unref'd, and
  // stopped with the server, so it holds nothing open on the way out.
  const sweepMs = rosterSweepMs()
  if (sweepMs > 0) {
    const sweep = setInterval(() => { void sweepCallRosters() }, sweepMs)
    const standIns = setInterval(() => { void sweepStandInRooms() }, Math.min(STAND_IN_CHECK_MS, sweepMs))
    sweep.unref?.()
    standIns.unref?.()
    httpServer.on('close', () => { clearInterval(sweep); clearInterval(standIns) })
  }

  // Connectivity is in-memory, so a restart clears it for free — there is no
  // longer any stale presence to scrub from the database.
  //
  // What DOES need scrubbing is the legacy value: 'offline' used to be written
  // into `status`, which now means "the user's choice" and has no such option.
  // Rows left that way would be stuck outside the enum, so they become
  // 'online' (the default choice) once, on the first boot after this ships.
  void User.updateMany({ status: { $nin: presence.CHOSEN_STATUSES } }, { $set: { status: 'online' } })
    .then(r => { if (r.modifiedCount) console.log(`[WS] migrated ${r.modifiedCount} user(s) to a chosen status`) })
    .catch(err => console.error('[WS] status migration failed', err))

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined
    if (!token) return next(new Error('No token'))
    try {
      const p = verifyAccessToken(token)
      ;(socket as any).userId   = p.sub
      ;(socket as any).username = p.username
      // The Android app holds a socket open all day so a DM or a call can ring
      // while the app is closed. It says so here, and from then on the server
      // does not count it as the person being there: it receives everything
      // the user's other sockets do, but it never makes them look online, and
      // it cannot set their presence or take a seat in a call. Other events are
      // not restricted by this flag.
      ;(socket as any).background = socket.handshake.auth?.background === true
      next()
    } catch { next(new Error('Invalid token')) }
  })

  io.on('connection', async (socket: Socket) => {
    // First, before any handler below is registered: see guardListeners.
    guardListeners(socket)
    const userId   = (socket as any).userId   as string
    const username = (socket as any).username as string
    console.log(`[WS] + ${username}`)

    // A background socket joins the user's rooms like any other (that is the
    // point of it) but is never entered in the presence registry: no
    // addSocket, so isOnline() ignores it, and no removeSocket on the way out.
    const background = (socket as any).background === true
    const wasOffline = !background && presence.addSocket(userId, socket.id)
    socket.join(`user:${userId}`)

    /*
     * These are filled in by the async setup at the bottom of this callback,
     * but they must EXIST before the socket.on(...) handlers are registered.
     *
     * Handler registration used to happen after two awaits, which left a window
     * between the client's `connect` event and any listener existing. Anything
     * emitted in that window hit no handler at all: silently dropped, ack never
     * fired. It cost a message on every fresh connection that sent immediately,
     * and during the security sweep it faked two "safe" results by swallowing
     * the probe's first event.
     *
     * Handlers read these at call time, so a message arriving in the first few
     * milliseconds gets a null avatar and the JWT's username rather than being
     * lost — a far better failure than silence.
     */
    let myAvatar: string | null = null
    let myAvatarCrop: { zoom: number; x: number; y: number } | null = null
    let myName = username
    let myGroups: { _id: any }[] = []
    // The user's CHOSEN status, read once at connect. Kept here so the
    // presence handlers below can re-derive what friends should see without a
    // database round-trip on every idle flicker.
    let myStatus: presence.ChosenStatus = 'online'
    // The chosen status's end, carried beside the choice itself. Held per
    // socket for the same reason myStatus is: effectiveStatus needs both on
    // every broadcast, and re-reading the row on each one would be a database
    // round trip per presence event.
    let myStatusUntil: Date | null = null
    // The connect-time load below runs after several awaits. A presence:set
    // that lands inside that window must win over the stale row the load
    // read before it — this flag is how the load knows it lost the race.
    let statusTouched = false

    // ── Send DM ───────────────────────────────────────────────────────────
    socket.on('dm:send', async (data: {
      partnerId: string; content: string
      authorName: string; replyToIds?: string[]; attachments?: string[]
    }, ack) => {
      try {
        if (!data.content?.trim() && !hasKeys(data.attachments)) { ack?.({ ok: false, error: 'Empty' }); return }
        if (!await canDM(userId, data.partnerId)) {
          ack?.({ ok: false, error: 'Not allowed' }); return
        }
        const conversationId = dmConvId(userId, data.partnerId)
        // Resolved once (scoped to this DM), then reused for both what gets
        // persisted and what goes out in the payload — a reply id naming a
        // message outside this conversation is dropped from both, not merely
        // hidden from the response while still sitting in the stored doc.
        const replyTo = await buildReplyPreviews(data.replyToIds, conversationId)
        const made = await createWithAttachments(data.attachments, userId, conversationId, (_id, attachments) => Message.create({
          _id,
          conversationId,
          kind:           'dm',
          authorId:       userId,
          // Server-side name, never the client's. data.authorName let a sender
          // attribute its own message to "Skycord System" or to someone else.
          authorName:     myName,
          authorAvatar:   myAvatar,
          authorAvatarCrop: myAvatarCrop,
          content:        wellFormed(String(data.content ?? '').trim()),
          attachments,
          replyToIds:     replyTo.map(r => r.id),
        }))
        if (!made.ok) { ack?.({ ok: false, error: made.message }); return }
        const msg = made.value
        const payload = dmReceivePayload(msg, replyTo)
        io.to(`user:${data.partnerId}`).emit('dm:receive', payload)
        if (/@everyone\b/.test(msg.content)) io.to(`user:${data.partnerId}`).emit('mention:everyone', { conversationId: msg.conversationId, authorName: msg.authorName })
        ack?.({ ok: true, message: payload })
      } catch (err) {
        console.error('[WS] dm:send', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Edit message ───────────────────────────────────────────────────────
    socket.on('message:edit', async (data: {
      messageId: string; content: string
    }, ack) => {
      try {
        const msg = await Message.findById(data.messageId)
        if (!msg)                              { ack?.({ ok: false, error: 'Not found' });   return }
        if (msg.authorId.toString() !== userId){ ack?.({ ok: false, error: 'Not allowed' }); return }

        const next = wellFormed(String(data.content ?? '').trim())
        if (!next && !msg.attachments?.length) { ack?.({ ok: false, error: 'Empty' }); return }
        msg.content = next
        msg.edited  = true
        await msg.save()

        const payload = { messageId: msg._id.toString(), content: msg.content }

        // Channel routing goes first and stands alone: getPartner assumes a
        // DM-shaped "id1_id2" conversationId, but a channel's is a bare
        // ObjectId. Calling it anyway returns that whole id back as a
        // truthy-but-bogus "partner", which would route this into a
        // phantom `user:<channelId>` room instead of `chan:<channelId>` —
        // reaching nobody. DM and group routing below are untouched.
        if (msg.kind === 'channel') {
          io.to(`chan:${msg.conversationId}`).except(`user:${userId}`).emit('message:edited', payload)
        } else {
          const partner = getPartner(msg.conversationId, userId)
          if (partner) io.to(`user:${partner}`).emit('message:edited', payload)
          else if (msg.kind === 'group') socket.to(`group:${msg.conversationId}`).emit('message:edited', payload)
        }
        ack?.({ ok: true })
      } catch (err) {
        console.error('[WS] message:edit', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Delete message ─────────────────────────────────────────────────────
    socket.on('message:delete', async (data: { messageId: string }, ack) => {
      try {
        const msg = await Message.findById(data.messageId)
        if (!msg)                              { ack?.({ ok: false, error: 'Not found' });   return }
        /*
         * Your own message, always. Somebody else's needs Manage Messages, and
         * only in a channel — the other half of that permission's description
         * and, until now, the half that did not exist: deleting another
         * person's message was impossible for everyone including the owner, so
         * a channel could not actually be moderated.
         *
         * Note this is DELETE only. `message:edit` above keeps the flat author
         * check and must keep it: putting words in someone's mouth is not
         * moderation, and no permission should buy it.
         */
        if (msg.authorId.toString() !== userId) {
          // Access first, so a stranger naming a random id cannot tell an
          // existing message apart from a missing one — both answer the same.
          if (!await canAccessMessage(msg, userId)) {
            ack?.({ ok: false, error: 'Not allowed' }); return
          }
          const bits = await channelPermsFor(msg, userId)
          // null means a DM or group. No moderator exists there, so somebody
          // else's message is simply not yours to delete.
          if (bits === null || !hasPerm(bits, 'ManageMessages')) {
            ack?.({ ok: false, error: 'Not allowed' }); return
          }
        }

        const partner = getPartner(msg.conversationId, userId)
        const isGroup = msg.kind === 'group'
        const isChannel = msg.kind === 'channel'
        const conversationId = msg.conversationId
        await msg.deleteOne()
        await removeAttachmentsOf(msg._id)

        const payload = { messageId: data.messageId }
        // See message:edit above for why channel routing can't go through
        // getPartner and must be checked first.
        if (isChannel) io.to(`chan:${conversationId}`).except(`user:${userId}`).emit('message:deleted', payload)
        else if (partner) io.to(`user:${partner}`).emit('message:deleted', payload)
        else if (isGroup) socket.to(`group:${conversationId}`).emit('message:deleted', payload)
        ack?.({ ok: true })
      } catch (err) {
        console.error('[WS] message:delete', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Pin / Unpin message ────────────────────────────────────────────────
    socket.on('message:pin', async (data: { messageId: string; pinned: boolean }, ack) => {
      try {
        const msg = await Message.findById(data.messageId)
        if (!msg) { ack?.({ ok: false, error: 'Not found' }); return }
        if (!await canAccessMessage(msg, userId)) {
          ack?.({ ok: false, error: 'Not allowed' }); return
        }
        /*
         * Pinning was open to everyone who could see the channel — any member
         * could pin or unpin anything, including unpinning what a moderator had
         * pinned. In a DM or a group it stays open, deliberately: there is no
         * moderator there and a pin is a shared bookmark between the people in
         * the conversation.
         */
        if (!allowsInChannel(await channelPermsFor(msg, userId), 'ManageMessages')) {
          ack?.({ ok: false, error: 'You need Manage Messages to pin here' }); return
        }

        msg.pinned = data.pinned
        await msg.save()

        const payload = { messageId: msg._id.toString(), pinned: msg.pinned }

        // See message:edit above for why channel routing can't go through
        // getPartner and must be checked first.
        if (msg.kind === 'channel') {
          io.to(`chan:${msg.conversationId}`).except(`user:${userId}`).emit('message:pinned', payload)
        } else {
          const partner = getPartner(msg.conversationId, userId)
          if (partner) io.to(`user:${partner}`).emit('message:pinned', payload)
          else if (msg.kind === 'group') socket.to(`group:${msg.conversationId}`).emit('message:pinned', payload)
        }
        ack?.({ ok: true })
      } catch (err) {
        console.error('[WS] message:pin', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── React to message ───────────────────────────────────────────────────
    socket.on('message:react', async (data: { messageId: string; emoji: string }, ack) => {
      try {
        const msg = await Message.findById(data.messageId)
        if (!msg) { ack?.({ ok: false, error: 'Not found' }); return }
        // Without this, the ack below also leaked the userIds of everyone who
        // reacted to any message an attacker could name.
        if (!await canAccessMessage(msg, userId)) {
          ack?.({ ok: false, error: 'Not allowed' }); return
        }

        // An emoji is a handful of codepoints. Unbounded, this field accepted
        // arbitrary strings of arbitrary length straight into the document.
        const emoji = wellFormed(String(data.emoji ?? ''))
        if (!emoji || [...emoji].length > 8) { ack?.({ ok: false, error: 'Invalid emoji' }); return }
        if (msg.reactions.length >= 40 && !msg.reactions.some(r => r.emoji === emoji)) {
          ack?.({ ok: false, error: 'Too many reactions' }); return
        }

        const existing  = msg.reactions.find(r => r.emoji === emoji)

        /*
         * AddReactions gates STARTING a reaction, not joining one.
         *
         * That asymmetry is the permission's actual meaning and it is what the
         * settings copy promises: clicking a reaction somebody else already put
         * there needs nothing. Removing your own never needs anything either —
         * a permission that could trap your reaction on a message would be a
         * strange thing to hand anyone.
         */
        const startingNew = !existing
        if (startingNew) {
          const bits = await channelPermsFor(msg, userId)
          if (!allowsInChannel(bits, 'AddReactions')) {
            ack?.({ ok: false, error: 'You cannot add new reactions here' }); return
          }
        }

        if (existing) {
          const hasReacted = existing.userIds.some(id => id.toString() === userId)
          if (hasReacted) {
            existing.userIds = existing.userIds.filter(id => id.toString() !== userId)
            if (existing.userIds.length === 0) {
              msg.reactions = msg.reactions.filter(r => r.emoji !== emoji)
            }
          } else {
            existing.userIds.push(userId as any)
          }
        } else {
          msg.reactions.push({ emoji, userIds: [userId as any] })
        }
        await msg.save()

        // Build public reaction payload (counts + whether current user reacted)
        const reactions = msg.reactions.map(r => ({
          emoji:   r.emoji,
          count:   r.userIds.length,
          userIds: r.userIds.map(id => id.toString()),
        }))

        const payload = { messageId: msg._id.toString(), reactions, reactorId: userId }

        // See message:edit above for why channel routing can't go through
        // getPartner and must be checked first.
        if (msg.kind === 'channel') {
          io.to(`chan:${msg.conversationId}`).except(`user:${userId}`).emit('message:reacted', payload)
        } else {
          const partner = getPartner(msg.conversationId, userId)
          if (partner) io.to(`user:${partner}`).emit('message:reacted', payload)
          else if (msg.kind === 'group') socket.to(`group:${msg.conversationId}`).emit('message:reacted', payload)
        }
        ack?.({ ok: true, reactions })
      } catch (err) {
        console.error('[WS] message:react', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Reply to message ───────────────────────────────────────────────────
    socket.on('dm:reply', async (data: {
      partnerId:    string
      content:      string
      replyToIds:   string[]
      authorName:   string
      attachments?: string[]
    }, ack) => {
      try {
        if (!data.content?.trim() && !hasKeys(data.attachments)) { ack?.({ ok: false, error: 'Empty' }); return }
        if (!await canDM(userId, data.partnerId)) {
          ack?.({ ok: false, error: 'Not allowed' }); return
        }

        const conversationId = dmConvId(userId, data.partnerId)
        const replyTo = await buildReplyPreviews(data.replyToIds, conversationId)
        const made = await createWithAttachments(data.attachments, userId, conversationId, (_id, attachments) => Message.create({
          _id,
          conversationId,
          kind:           'dm',
          authorId:       userId,
          authorName:     myName,
          authorAvatar:   myAvatar,
          authorAvatarCrop: myAvatarCrop,
          content:        wellFormed(String(data.content ?? '').trim()),
          attachments,
          replyToIds:     replyTo.map(r => r.id),
        }))
        if (!made.ok) { ack?.({ ok: false, error: made.message }); return }
        const msg = made.value

        const payload = dmReceivePayload(msg, replyTo)

        io.to(`user:${data.partnerId}`).emit('dm:receive', payload)
        if (/@everyone\b/.test(msg.content)) io.to(`user:${data.partnerId}`).emit('mention:everyone', { conversationId: msg.conversationId, authorName: msg.authorName })
        ack?.({ ok: true, message: payload })
      } catch (err) {
        console.error('[WS] dm:reply', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Send group message ──────────────────────────────────────────────────
    socket.on('group:send', async (data: {
      groupId: string; content: string; authorName: string; replyToIds?: string[]; attachments?: string[]
    }, ack) => {
      try {
        if (!data.content?.trim() && !hasKeys(data.attachments)) { ack?.({ ok: false, error: 'Empty' }); return }

        // Membership check — can't post to a group you're not in, even if you
        // somehow know its id.
        const group = await Conversation.findById(data.groupId)
        if (!group || !group.members.some(m => m.toString() === userId)) {
          ack?.({ ok: false, error: 'Not a member' }); return
        }

        const replyTo = await buildReplyPreviews(data.replyToIds, data.groupId)
        const made = await createWithAttachments(data.attachments, userId, data.groupId, (_id, attachments) => Message.create({
          _id,
          conversationId: data.groupId,
          kind:           'group',
          authorId:       userId,
          authorName:     myName,
          authorAvatar:   myAvatar,
          authorAvatarCrop: myAvatarCrop,
          content:        wellFormed(String(data.content ?? '').trim()),
          attachments,
          replyToIds:     replyTo.map(r => r.id),
        }))
        if (!made.ok) { ack?.({ ok: false, error: made.message }); return }
        const msg = made.value

        // Bump lastMessageAt so the group sorts to the top of conversation lists.
        group.lastMessageAt = msg.createdAt
        await group.save()

        const payload = {
          _id:            msg._id.toString(),
          conversationId: data.groupId,
          authorId:       userId,
          authorName:     msg.authorName,
          authorAvatar:   myAvatar,
          authorAvatarCrop: myAvatarCrop,
          content:        msg.content,
          attachments:    wireAttachments(msg.attachments),
          reactions:      [],
          pinned:         false,
          edited:         false,
          replyTo,
          createdAt:      msg.createdAt.toISOString(),
        }

        // Broadcast to the rest of the group room — NOT the sender, who already
        // shows an optimistic copy (mirrors how dm:send only emits to the
        // partner). Emitting to the sender too caused every group message to
        // render twice for the author.
        socket.to(`group:${data.groupId}`).emit('group:receive', payload)
        if (/@everyone\b/.test(msg.content)) socket.to(`group:${data.groupId}`).emit('mention:everyone', { conversationId: data.groupId, authorName: msg.authorName })
        ack?.({ ok: true, message: payload })
      } catch (err) {
        console.error('[WS] group:send', err)
        ack?.({ ok: false, error: 'Failed' })
      }
    })

    // ── Join a group room mid-session ───────────────────────────────────────
    // Called by the client when it learns it's been added to a new group
    // (via group:created / group:updated), so the user starts receiving that
    // group's messages immediately instead of only after a reconnect.
    socket.on('group:subscribe', async (data: { groupId: string }) => {
      const group = await Conversation.findById(data.groupId).select('members').lean()
      if (group && group.members.some(m => m.toString() === userId)) {
        socket.join(`group:${data.groupId}`)
      }
    })

    // ── Typing ─────────────────────────────────────────────────────────────
    socket.on('typing:start', (data: { partnerId?: unknown }) => {
      if (typeof data?.partnerId !== 'string') return
      io.to(`user:${data.partnerId}`).emit('typing:start', { userId, username })
    })
    socket.on('typing:stop', (data: { partnerId?: unknown }) => {
      if (typeof data?.partnerId !== 'string') return
      io.to(`user:${data.partnerId}`).emit('typing:stop', { userId })
    })

    // ── Voice call presence ──────────────────────────────────────────────────
    // The browser joins the LiveKit room directly; these events only track WHO is
    // in a call so everyone else can see it. Room names mirror voiceController's
    // roomFor EXACTLY — if the two ever disagree, two people each believe they
    // are in a call together while sitting in different LiveKit rooms, and
    // nothing errors anywhere. A server voice channel is `voice:<channelId>`,
    // deliberately NOT `chan:<channelId>`, which is the Socket.IO room carrying
    // that same channel's text traffic (see broadcastCall below).
    const callRoom = (kind: 'dm' | 'group' | 'channel', convId: string) =>
      kind === 'channel' ? `voice:${convId}`
      : kind === 'group' ? `group:${convId}`
      : `dm:${dmConvId(userId, convId)}`

    const joinedCallRooms = new Set<string>()

    // Delegates to the module-level implementation, which voice moderation also
    // calls — see broadcastCallState.
    const broadcastCall = (room: string) => broadcastCallState(room)

    // Never called for a channel — the parameter type is the guard, and the one
    // call site narrows `kind` before reaching here. A voice channel has no
    // readable text history for a system message to land in.
    //
    // `say` builds the text from the caller's name, so the author and the
    // sentence cannot disagree about who it is (see callLineName).
    const postCallSystem = async (kind: 'dm' | 'group', convId: string, say: (name: string) => string) => {
      const conversationId = kind === 'group' ? convId : dmConvId(userId, convId)
      const authorName = await callLineName(userId, myName)
      const content = say(authorName)
      const msg = await Message.create({
        conversationId, kind: 'system', systemType: 'call',
        authorId: userId, authorName, authorAvatar: null, content,
      })
      const payload = {
        _id: msg._id.toString(), conversationId, kind: 'system', systemType: 'call',
        authorId: userId, authorName, authorAvatar: null, content,
        reactions: [], pinned: false, edited: false, replyTo: null,
        createdAt: msg.createdAt.toISOString(),
      }
      if (kind === 'group') io.to(`group:${convId}`).emit('group:receive', payload)
      else { const [a, b] = conversationId.split('_'); io.to(`user:${a}`).to(`user:${b}`).emit('dm:receive', payload) }
    }

    // Who a "Call ended" from this socket is attributed to. Captured once,
    // because the write may happen a grace period after this socket is gone.
    const me: CallAuthor = { id: userId, name: username }

    /**
     * Everything this connection does to call seats, one at a time, in the
     * order it was sent.
     *
     * call:join and call:rejoin wait on the database before they seat
     * anybody; call:leave and voice:state did not wait at all. So a leave
     * sent right behind a join was handled first — a no-op — and the join
     * then seated a person who had gone, for every sidebar until their socket
     * closed. And the mute and deafen useVoice sends right behind every join
     * and rejoin were dropped as coming from somebody not in a call, so after
     * each reconnect the person showed as unmuted.
     *
     * The disconnect is not queued: it is no request, and a queue held up by
     * a slow lookup must not keep a dead connection's seat alive. The seating
     * handlers check the connection is still up after they wait instead.
     */
    let callQueue: Promise<unknown> = Promise.resolve()
    const inOrder = (work: () => unknown): Promise<unknown> => {
      const run = callQueue.then(work)
      callQueue = run.catch(() => {})
      return run
    }

    /**
     * Seat this connection's user in `room`, vouched for by this connection.
     * True when the person is new to the room.
     *
     * A connection is in one call at a time — the page holds one LiveKit room
     * — so joining one leaves any other it was still in. The page always says
     * so first; this only covers a leave that never arrived.
     */
    const seatHere = (room: string): boolean => {
      for (const other of [...joinedCallRooms]) if (other !== room) leaveCall(other, 'hang-up')
      const isNew = takeSeat(room, userId, socket.id)
      // A connection vouches for them now: LiveKit's stand-in goes, and a
      // recent hang-up no longer holds the roster back.
      releaseSeat(room, userId, LIVEKIT)
      recentlyLeft.delete(leftKey(room, userId))
      joinedCallRooms.add(room)
      return isNew
    }

    /**
     * Give back this connection's seat in a call room.
     *
     * Only ever this connection's own seat: another connection of the same
     * person — the new socket after a blip, the phone after the PC — keeps
     * theirs, and the person stays in the room until the last one goes. A
     * leave from a connection that holds no seat in the room changes nothing:
     * a join cancelled on one device says nothing about the call another
     * device is in.
     *
     * `cause` decides what a person's last seat going means, and is required
     * so that a new caller has to say which it is:
     * - 'hang-up': they said they are leaving. LiveKit's stand-in goes too,
     *   and an emptied call ends now.
     * - 'socket-lost': the connection vanished, which says nothing about
     *   whether they are still in the LiveKit room — usually they are, and
     *   back in seconds.
     * - 'taken-over': the page left because the same person joined on another
     *   device, whose own join waits on its microphone and lands a moment later.
     * For the last two LiveKit is asked first (verifyBeforeRelease), and an
     * emptied call waits out the grace period.
     */
    const leaveCall = (room: string, cause: 'hang-up' | 'socket-lost' | 'taken-over') => {
      joinedCallRooms.delete(room)
      if (!holdsSeat(room, userId, socket.id)) return
      if (cause === 'hang-up') {
        releaseSeat(room, userId, LIVEKIT)
        noteLeft(room, userId)
      } else if (seatHolders(room, userId) === 1) {
        void verifyBeforeRelease(room)
        return
      }
      if (releaseSeat(room, userId, socket.id)) {
        personLeft(room, userId, cause === 'hang-up', me)
        broadcastCall(room)
      }
    }

    /**
     * The person's last seat is going and nothing says they left. If LiveKit
     * still has them in the room they are still in the call, and the seat
     * passes to LiveKit's stand-in instead of going: no gap in anybody's list
     * while their page reconnects, or while their other device's join lands.
     * Otherwise — or when LiveKit cannot be asked — it goes, as it always did.
     */
    const verifyBeforeRelease = async (room: string) => {
      const present = await askRoster(room)
      // Seated again by this same connection meanwhile (a page that was taken
      // over and joined back), or removed already by a moderator.
      if (joinedCallRooms.has(room) || !holdsSeat(room, userId, socket.id)) return
      if (present?.has(userId) && !leftRecently(room, userId)) {
        takeSeat(room, userId, LIVEKIT)
        releaseSeat(room, userId, socket.id)
        return
      }
      if (releaseSeat(room, userId, socket.id)) {
        personLeft(room, userId, false, me)
        broadcastCall(room)
      }
    }

    /**
     * Report what you are doing in the call you are in.
     *
     * Carries no user id on purpose: the socket already knows who is
     * speaking, and accepting one would let any client mute anyone. It also
     * names no room — you can only be in one voice room at a time from a
     * given socket, and taking a room from the payload would let a client
     * write state into a channel it never joined.
     */
    socket.on('voice:state', (raw: unknown) => inOrder(() => {
      if (!raw || typeof raw !== 'object') return
      // The one voice room this socket is actually in. Nothing to describe
      // otherwise, and nowhere to broadcast it.
      const room = [...joinedCallRooms].find(r => r.startsWith('voice:'))
      if (!room || !holdsSeat(room, userId, socket.id)) return

      const r = raw as Record<string, unknown>
      // Coerced, not trusted: a missing flag means false rather than
      // undefined, so the wire shape is the same for every occupant.
      const next: VoiceMemberState = {
        muted:    !!r.muted,
        deafened: !!r.deafened,
        sharing:  !!r.sharing,
        // On unless said otherwise: a client from before the switch sends nothing.
        preview:  r.preview !== false,
      }
      let m = voiceStates.get(room)
      if (!m) { m = new Map(); voiceStates.set(room, m) }
      const prev = m.get(userId)
      // A client that re-reports an unchanged state (a reconnect, a
      // redundant mute) must not fan a payload out to the whole channel.
      if (prev && prev.muted === next.muted && prev.deafened === next.deafened
          && prev.sharing === next.sharing && prev.preview === next.preview) return
      m.set(userId, next)
      broadcastCall(room)
      // A share that ended takes its watchers with it: whoever starts the
      // next one starts with nobody watching (and a fresh "watching you" cue).
      if (prev?.sharing && !next.sharing && streamWatchers.dropSharer(room, userId)) broadcastStreamWatchers(room)
      // ...and so does its picture, and the gap before the next one.
      if (prev?.sharing && !next.sharing) streamPreviews.drop(room, userId)
      // Turning the preview off drops the picture held at once, mid-share too.
      // (The PUT handler is synchronous from its check to its store, so a
      // picture cannot slip in between this and the flag.)
      if (!next.preview && prev?.preview !== false) streamPreviews.drop(room, userId)
    }))

    /**
     * Which streams this person is watching: their whole list, every time.
     *
     * Like voice:state it names no room and no user. The room is the one call
     * this connection holds a seat in, of any kind (a DM or group call has
     * shares too), and the watcher is the socket's own user.
     */
    socket.on('stream:watching', (raw: unknown) => inOrder(() => {
      const room = [...joinedCallRooms].find(r => holdsSeat(r, userId, socket.id))
      if (!room) return
      const sharers = raw && typeof raw === 'object' ? (raw as { sharers?: unknown }).sharers : undefined
      if (streamWatchers.report(room, userId, sharers, activeCalls.get(room) ?? new Set(), Date.now())) {
        broadcastStreamWatchers(room)
      }
    }))
    socket.on('call:join', (data: { conversationId: string; kind: 'dm' | 'group' | 'channel' }) => inOrder(async () => {
      // A background connection must not put the person in a call: it would
      // list them as present while every other surface shows them offline.
      // No ack is taken on this event, so there is nothing to answer.
      if (background) return
      if (!data?.conversationId || (data.kind !== 'dm' && data.kind !== 'group' && data.kind !== 'channel')) return
      // Refuse silently, same shape every other handler in this file uses for
      // "not allowed" — no ack is expected on this event, so there is nothing
      // to report back beyond simply not joining.
      if (!await canJoinCall(data.kind, data.conversationId, userId)) return
      // Gone while the check ran: a seat now would be held by a connection
      // that can never give it back.
      if (!socket.connected) return
      const room = callRoom(data.kind, data.conversationId)
      const wasEmpty = (activeCalls.get(room)?.size ?? 0) === 0
      /*
       * A room inside its grace period is not an empty room: its call is still
       * live, it has just lost every socket that was watching it. So somebody
       * arriving now is joining that call rather than starting a new one, and
       * two things follow. No second "X started a call" — the conversation was
       * told once and nothing has contradicted it. And the media server the
       * call settled on is KEPT rather than released, because whoever dropped
       * may still be sitting in the LiveKit room on it, and letting the new
       * arrival land somewhere else would split the call in two.
       *
       * The ordinary reconnect never reaches here — it uses call:rejoin. This
       * is the client that gave up and came back in through the front door.
       */
      const resuming = callEndPending(room)
      cancelCallEnd(room)
      noteCallStarted(room)
      seatHere(room)
      // No "X started a call" for a voice channel: there is no text history
      // there to read it in, so the Message would only ever be dead weight in
      // a conversation nobody can open. Narrowing here is also what keeps
      // postCallSystem's signature honest.
      if (wasEmpty && !resuming && data.kind !== 'channel') {
        await postCallSystem(data.kind, data.conversationId, name => `${name} started a call`)
      }
      broadcastCall(room)
      // What is playing, to the newcomer alone. Music state only goes out on
      // a change, so somebody arriving mid-song used to see an empty room
      // until the song ended. Sent even when nothing plays: an empty list is
      // an answer, and it clears anything stale from a previous call.
      socket.emit('music:state', musicRooms.view(room))
      // Who is watching what, for the same reason: it is only sent on change.
      socket.emit('stream:watchers', { room, streams: streamWatchers.view(room) })
    }))

    /**
     * Put somebody back in the occupancy their socket took with it.
     *
     * A dropped socket used to empty this person out of every call: the
     * disconnect handler ran `leaveCall` for each room it held, and every
     * sidebar in the instance lost them at once. Their LiveKit connection is
     * a separate connection to a separate service and survives the blip
     * untouched — they are still in the call, still audible, still a tile on
     * everyone's stage. Socket.IO then reconnects with a NEW socket whose
     * `joinedCallRooms` is empty, and this is what refills it, with a seat of
     * its own (see callSeats for why the order those two arrive in no longer
     * matters).
     *
     * A single `pm2 restart` severs every socket at once, so one deploy could
     * empty every voice channel in the instance while every call carried on.
     *
     * Deliberately NOT a flag on `call:join`. The two differ in what they must
     * not do: a rejoin is not the start of a call, so it posts no "X started a
     * call" — after an API restart that would announce every call in the
     * instance a second time, in everybody's history.
     */
    socket.on('call:rejoin', (data: { conversationId: string; kind: 'dm' | 'group' | 'channel' }) => inOrder(async () => {
      // Same as call:join: a background connection never holds a seat in a call.
      if (background) return
      if (!data?.conversationId || (data.kind !== 'dm' && data.kind !== 'group' && data.kind !== 'channel')) return
      // The same gate as call:join: coming back from a blip is not a way in.
      if (!await canJoinCall(data.kind, data.conversationId, userId)) return
      if (!socket.connected) return
      const room = callRoom(data.kind, data.conversationId)
      // The evidence the grace period was waiting for, arriving before
      // anything was written down. A room whose last occupant is back is not a
      // room whose call ended, so the pending conclusion is dropped — and
      // dropped before the broadcast below, so no surface ever sees a call
      // that is both occupied and on its way out.
      cancelCallEnd(room)
      noteCallStarted(room)
      const isNew = seatHere(room)
      // Tell the caller either way: it may have reconnected before its own
      // `chan:` membership was restored, and a client missing itself from the
      // list is the same fault seen from the other side.
      socket.emit('call:state', callStatePayload(room))
      // The same for music: a new socket missed every change made while the
      // old one was gone.
      socket.emit('music:state', musicRooms.view(room))
      socket.emit('stream:watchers', { room, streams: streamWatchers.view(room) })
      // Already listed — the old connection not yet given up on, a second
      // tab, LiveKit's stand-in, a duplicate rejoin. Nothing changed for
      // anyone else, so nothing is fanned out to them.
      if (!isNew) return
      broadcastCall(room)
    }))

    socket.on('call:leave', (data: { conversationId: string; kind: 'dm' | 'group' | 'channel'; reason?: unknown }) => inOrder(() => {
      if (!data?.conversationId || (data.kind !== 'dm' && data.kind !== 'group' && data.kind !== 'channel')) return
      leaveCall(callRoom(data.kind, data.conversationId), data.reason === 'taken-over' ? 'taken-over' : 'hang-up')
    }))

    /**
     * Turn down a call that is ringing.
     *
     * Two audiences, one event. The caller is told so their screen can say
     * "<name> declined", and the decliner's OTHER devices are told so they stop
     * ringing — a call answered or refused on the phone must not keep ringing the
     * laptop. `user:<id>` reaches every socket a person has, so addressing the
     * decliner's own personal room covers both the device that pressed the button
     * and all the rest.
     *
     * A DM goes to both people. A group call goes to the decliner alone: it has
     * no single caller to answer to, and telling every member that somebody
     * passed on it is noise for the people still deciding.
     *
     * This only ever NOTIFIES. It never touches `activeCalls`, so it cannot end
     * a call, evict anybody or write a message; the call carries on exactly as
     * it was, and whoever declined can still join it later.
     *
     * Deliberately NOT guarded by `background`, unlike call:join and
     * call:rejoin above. Those refuse a background socket because it would seat
     * the person in a call while they look offline. Decline is the opposite
     * case: the phone's Decline button on the ringing notification speaks over
     * exactly that socket, and it seats nobody.
     *
     * The room has to be one this person could actually be ringing for AND one
     * that is live: occupied, and without them. Anything else is dropped without
     * a word, the same shape every other handler here uses for "not allowed" —
     * otherwise this would be a way to put a "declined" on a stranger's screen
     * for a call that does not exist, or one you are standing in. No ack is
     * taken on this event, so there is nothing to answer.
     */
    socket.on('call:decline', async (data: { room?: unknown }) => {
      try {
        const room = data?.room
        if (typeof room !== 'string') return

        // Live and not yet joined by this person. Read from `activeCalls` each
        // time rather than remembered: it is asked again after the awaits below,
        // because the call can end, or this person can join it from another
        // device, while the lookups are in flight.
        const ringingFor = () => {
          const members = activeCalls.get(room)
          return !!members && members.size > 0 && !members.has(userId)
        }
        // First, because it is free and turns away every made-up room before
        // anything touches the database.
        if (!ringingFor()) return

        let partner: string | null = null
        if (room.startsWith('dm:')) {
          // A DM room is `dm:<a>_<b>` (see dmConvId). Containing the decliner's
          // id is the whole of the membership test: there is no other list.
          const ids = room.slice(3).split('_')
          if (ids.length !== 2 || !ids.includes(userId)) return
          partner = ids[0] === userId ? ids[1] : ids[0]
        } else if (room.startsWith('group:')) {
          // The same membership rule call:join applies, not a second copy of it.
          if (!await canJoinCall('group', room.slice(6), userId)) return
        } else {
          // A voice channel is not a ringing call, and anything unrecognised
          // is not a room at all.
          return
        }

        // Looked up now rather than taken from this connection's `myName`: a
        // phone's socket lives all day, so that could be a name the person
        // changed hours ago — and it is only filled in once setup has finished,
        // so a Decline sent straight after connecting would carry the username.
        const me = await User.findById(userId).select('displayName username').lean()
        const name = me?.displayName || me?.username || username
        if (!ringingFor()) return

        const payload = { room, userId, name }
        if (partner) io.to(`user:${partner}`).to(`user:${userId}`).emit('call:declined', payload)
        else io.to(`user:${userId}`).emit('call:declined', payload)
      } catch (err) {
        // An async handler with no catch is an unhandled rejection, and a
        // malformed id or a dropped connection must not be able to take the
        // process down from here.
        console.error('[WS] call:decline', err)
      }
    })

    // ── Music channels ─────────────────────────────────────────────────────
    /**
     * Several music streams inside one voice channel, each member tuned to at
     * most one, everybody still talking.
     *
     * One gate serves all of them, and it is the same shape as the call
     * handlers': the member must be IN the call right now, checked against
     * `activeCalls` on the server rather than asserted by the client. A member
     * who left, or who never joined, cannot queue, skip or close anything.
     * Being in the call is only the first test: changing a channel also needs
     * control of it (see musicRights), and the caps still bound the damage.
     */
    const musicGate = (data: unknown): { room: string } | null => {
      const d = data as { conversationId?: string; kind?: string } | null
      if (!d?.conversationId) return null
      if (d.kind !== 'dm' && d.kind !== 'group' && d.kind !== 'channel') return null
      const room = callRoom(d.kind, d.conversationId)
      if (!activeCalls.get(room)?.has(userId)) return null
      return { room }
    }

    /** Refusals go to the asker alone; nobody else needs to see them fail. */
    // `channelId` is additive and only where the client needs it: pause and
    // resume, whose pending state it keeps per channel and settles by it.
    const musicRefuse = (reason: string, channelId?: string) =>
      socket.emit('music:error', channelId === undefined ? { reason } : { reason, channelId })

    /**
     * Async handlers fail loudly in the log and quietly to the member: a
     * rejected promise nobody awaits would otherwise take the process down.
     */
    const runMusic = (work: () => Promise<unknown>): void => {
      void work().catch(err => console.error('[WS] music', err))
    }

    /** Still in the call after waiting on the database? The gate was checked before. */
    const stillHere = (room: string): boolean => activeCalls.get(room)?.has(userId) === true

    /**
     * Whether the song a press was about is still the one playing, and the
     * person still here. Asked after anything that waited (needsVote reads the
     * database for Manage music): a song can end or be voted out meanwhile,
     * and a press about the old one must not land on its replacement as a vote
     * against it, a skip, or a play-now that cuts it. Read fresh from the room:
     * the channel object held across the wait may be stale.
     */
    const stillPlaying = (room: string, channelId: string, songId: string): boolean =>
      stillHere(room) && musicRooms.get(room, channelId)?.now?.entryId === songId

    /**
     * Cast a skip vote for the playing song. `toggle` is for the Skip button,
     * where pressing again withdraws it; Play now and Previous only ever add
     * one, because asking twice must not take the first ask back. A vote that
     * tips the count skips, and the song that follows is started.
     */
    const castVote = (room: string, channelId: string, entryId: string, toggle: boolean): void => {
      const channel = musicRooms.get(room, channelId)
      if (!channel) return
      if (!toggle && channel.votes.has(userId)) return
      const r = musicRooms.vote(room, channelId, userId, entryId)
      if (r.ok && r.passed) startOrClose(room, channelId, r.now ?? null)
    }

    socket.on('music:create', (data: { conversationId: string; kind: string; name: string; url?: string; trackId?: string; source?: unknown }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.')
        const name = checkChannelName(data?.name)
        if (!name.ok) return musicRefuse(name.reason)

        const source = await resolveSource(data, userId)
        if (!source.ok) return musicRefuse(source.reason)

        // Loaded before the channel exists, so its first broadcast already
        // carries the server's rules rather than the defaults.
        await loadMusicSettings(gate.room)
        // The song lookup can take seconds: no channel for someone who left.
        if (!stillHere(gate.room)) return
        const made = musicRooms.create(gate.room, String(data.name).trim(), source.value, userId)
        if (!made.ok) return musicRefuse(made.reason)
        broadcastMusic(gate.room)
        startSource(gate.room, made.id!, source.value)
      })
    })

    socket.on('music:queue', (data: { conversationId: string; kind: string; channelId: string; url?: string; trackId?: string; source?: unknown; at?: 'end' | 'next' | 'now' }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return

        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)

        const source = await resolveSource(data, userId)
        if (!source.ok) return musicRefuse(source.reason, channelId)
        if (!stillHere(gate.room)) return

        const at = data?.at === 'next' || data?.at === 'now' ? data.at : 'end'
        const wasSilent = musicRooms.get(gate.room, channelId)?.now == null
        const r = musicRooms.queue(gate.room, channelId, source.value, userId, at === 'end' ? 'end' : 'next')
        if (!r.ok) return musicRefuse(r.reason, channelId)
        // A channel whose queue ran dry is stopped, and nothing is going to
        // report an end for it — so the thing just queued has to be started
        // here or it waits for a skip that nobody will press. There is no
        // song to cut, so "now" needs no vote either.
        if (wasSilent) {
          const next = musicRooms.skip(gate.room, channelId)
          if (next.ok && next.now) startSource(gate.room, channelId, next.now)
        } else if (musicRooms.get(gate.room, channelId)?.now?.addedBy === null
          && (at === 'now' || musicRooms.get(gate.room, channelId)!.queue.length === 1)) {
          // Autoplay fills the time until somebody adds something. Somebody did:
          // their song starts now, wherever they asked for it to go. Only with
          // others waiting already, after a step back to this song, does it wait
          // behind them.
          const p = musicRooms.playNow(gate.room, channelId, r.entryId!)
          if (p.ok && p.now) startSource(gate.room, channelId, p.now)
        } else if (at === 'now') {
          // Pinned at the front already. Cutting the playing song follows the
          // vote rule: now, or the entry waits and this counts as a skip vote.
          const playing = musicRooms.get(gate.room, channelId)!
          const songId = playing.now?.entryId
          const vote = await needsVote(playing, rights, userId)
          // The song changed while that was looked up: the entry stays queued
          // (and is broadcast below), but cutting or voting is about a song
          // nobody pressed on.
          if (songId !== undefined && stillPlaying(gate.room, channelId, songId)) {
            if (!vote) {
              const p = musicRooms.playNow(gate.room, channelId, r.entryId!)
              if (p.ok && p.now) startSource(gate.room, channelId, p.now)
            } else {
              castVote(gate.room, channelId, songId, false)
            }
          }
        }
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:skip', (data: { conversationId: string; kind: string; channelId: string; entryId?: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        const channel = musicRooms.get(gate.room, channelId)
        if (!channel) return musicRefuse('That music channel is gone.', channelId)
        const adder = channel.now?.addedBy === userId
        if (!adder && !(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)

        if (channel.now) {
          // A press made about a song that has since changed is a stale or
          // doubled one, and must not skip whatever is playing now.
          if (data?.entryId !== undefined && data.entryId !== channel.now.entryId) return
          // Taken before the wait, checked after it: vote or skip only the song
          // this press was about.
          const songId = channel.now.entryId
          const vote = await needsVote(channel, rights, userId)
          if (!stillPlaying(gate.room, channelId, songId)) return
          if (vote) {
            castVote(gate.room, channelId, songId, true)
            broadcastMusic(gate.room)
            return
          }
        }
        // Instant, or nothing playing: the queued song starts, as it always has.
        const r = musicRooms.skip(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
        startOrClose(gate.room, channelId, r.now ?? null)
      })
    })

    // Seek, pause and resume move the one position a channel has, so they
    // need control like every other change. Rate limited like every other
    // music action. Seeking never ends the song, so it is never a vote.
    socket.on('music:seek', (data: { conversationId: string; kind: string; channelId: string; sec: unknown }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.seek(gate.room, channelId, data?.sec)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
        // Paused, it stays paused at the new point: resume starts it there.
        if (!r.paused) startSource(gate.room, channelId, r.now!, r.sec)
      })
    })

    /**
     * Pause and resume, for everyone, with control. The service is asked first
     * and the room told only once it has done it — see pauseMusic. Rate
     * limited in the same bucket as seek.
     */
    socket.on('music:pause', (data: { conversationId: string; kind: string; channelId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = await pauseMusic(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        if (r.changed) broadcastMusic(gate.room)
      })
    })

    socket.on('music:resume', (data: { conversationId: string; kind: string; channelId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = await resumeMusic(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        if (r.changed) broadcastMusic(gate.room)
      })
    })

    socket.on('music:previous', (data: { conversationId: string; kind: string; channelId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const channel = musicRooms.get(gate.room, channelId)
        if (!channel) return musicRefuse('That music channel is gone.', channelId)

        // A restart ends nothing, and stepping back with nothing playing has
        // nothing to cut: both are free, like a seek.
        const cuts = channel.now && !musicRooms.previousRestarts(gate.room, channelId)
        if (channel.now && cuts) {
          const songId = channel.now.entryId
          const vote = await needsVote(channel, rights, userId)
          if (!stillPlaying(gate.room, channelId, songId)) return
          if (vote) {
            // Asking again must not pin another song: each press would pop one
            // more off the history to the front, in other people's names.
            if (channel.votes.has(userId)) return
            // The song before waits as Play next, and this counts as a skip vote.
            const pinned = musicRooms.pinPrevious(gate.room, channelId)
            if (!pinned.ok) return musicRefuse(pinned.reason, channelId)
            castVote(gate.room, channelId, songId, false)
            broadcastMusic(gate.room)
            return
          }
        }
        const r = musicRooms.previous(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
        // A restart and a step back both start a song from the top.
        startSource(gate.room, channelId, r.now!)
      })
    })

    socket.on('music:play-now', (data: { conversationId: string; kind: string; channelId: string; entryId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const entryId = String(data?.entryId ?? '')
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const channel = musicRooms.get(gate.room, channelId)
        if (!channel) return musicRefuse('That music channel is gone.', channelId)

        if (channel.now) {
          const songId = channel.now.entryId
          const vote = await needsVote(channel, rights, userId)
          if (!stillPlaying(gate.room, channelId, songId)) return
          if (vote) {
            // The chosen song waits as Play next, and this counts as a skip vote.
            const pinned = musicRooms.pinNext(gate.room, channelId, entryId)
            if (!pinned.ok) return musicRefuse(pinned.reason, channelId)
            castVote(gate.room, channelId, songId, false)
            broadcastMusic(gate.room)
            return
          }
        }
        const r = musicRooms.playNow(gate.room, channelId, entryId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
        startSource(gate.room, channelId, r.now!)
      })
    })

    /**
     * Editing the queue. Each needs control; none costs a fetch, so none is
     * rate limited, like listen. Remove also lets the person who added the
     * entry take it back.
     */
    socket.on('music:move', (data: { conversationId: string; kind: string; channelId: string; entryId: string; toIndex: number }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.move(gate.room, channelId, String(data?.entryId ?? ''), Number(data?.toIndex))
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:remove', (data: { conversationId: string; kind: string; channelId: string; entryId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const entryId = String(data?.entryId ?? '')
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        // Read before removing: afterwards the entry, and who added it, is gone.
        const addedBy = musicRooms.get(gate.room, channelId)?.queue.find(t => t.entryId === entryId)?.addedBy
        if (addedBy !== userId && !(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.remove(gate.room, channelId, entryId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:clear', (data: { conversationId: string; kind: string; channelId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.clear(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:shuffle', (data: { conversationId: string; kind: string; channelId: string; on: boolean }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.setShuffle(gate.room, channelId, data?.on)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:loop', (data: { conversationId: string; kind: string; channelId: string; mode: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.setLoop(gate.room, channelId, data?.mode)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    socket.on('music:autoplay', (data: { conversationId: string; kind: string; channelId: string; on: boolean }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        if (!(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.setAutoplay(gate.room, channelId, data?.on)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    // Whoever opened a channel can close it, and so can anyone with control.
    socket.on('music:close', (data: { conversationId: string; kind: string; channelId: string }) => {
      runMusic(async () => {
        const gate = musicGate(data); if (!gate) return
        const channelId = String(data?.channelId ?? '')
        if (!musicEditRate.take(userId).ok) return musicRefuse('You are doing that too fast. Give it a moment.', channelId)
        const rights = await musicRights(gate.room, channelId, userId)
        if (!stillHere(gate.room)) return
        const channel = musicRooms.get(gate.room, channelId)
        if (!channel) return musicRefuse('That music channel is gone.', channelId)
        if (channel.createdBy !== userId && !(await rights.control())) return musicRefuse(NOT_LISTENING, channelId)
        const r = musicRooms.close(gate.room, channelId)
        if (!r.ok) return musicRefuse(r.reason, channelId)
        broadcastMusic(gate.room)
      })
    })

    /**
     * Tune in, or out with null.
     *
     * Not rate limited: this is the one music action a member does while
     * simply using the feature, and it is free — it moves a name between two
     * sets. The rate limit is on the actions that cost a fetch.
     *
     * Who is listening is who has control, so this can change whose votes
     * count: leaving takes your vote with you, and the rest may now be enough.
     */
    socket.on('music:listen', (data: { conversationId: string; kind: string; channelId: string | null }) => {
      const gate = musicGate(data); if (!gate) return
      const id = data?.channelId == null ? null : String(data.channelId)
      const r = musicRooms.listen(gate.room, userId, id)
      if (!r.ok) return musicRefuse(r.reason, id ?? undefined)
      settleMusicVotes(gate.room)
      broadcastMusic(gate.room)
    })

    // ── Presence ───────────────────────────────────────────────────────────
    /**
     * Fan the user's current effective status out to everyone entitled to it.
     * One place, so the "invisible reads as offline" rule can't be forgotten
     * at one of the call sites.
     */
    const broadcastPresence = async () => {
      const audience = await presenceAudience(userId)
      // The status is read from the user, NOT taken from this socket's copy.
      // myStatus was loaded when THIS socket connected and only this socket's
      // own presence:set refreshes it, so a broadcast triggered by another tab
      // (presence:away) or another route (PATCH /users/me) carried an old
      // choice, and every tab -- the phone too -- adopted it. Read last, right
      // before the emits, so a choice saved while the audience was being worked
      // out is the one that goes.
      await refreshChosenStatus()
      const status = presence.effectiveStatus(myStatus, userId, myStatusUntil)
      for (const fid of audience) io.to(`user:${fid}`).emit('presence', { userId, status })
      // Your own other tabs get the RAW choice — you must see your own
      // "Invisible", even while your friends are being told you're offline.
      // `until` is only sent while it still applies: an ended deadline is null,
      // which the client reads as "disarm the timer", exactly as toSelfJSON does.
      const live = myStatusUntil !== null && myStatusUntil.getTime() > Date.now()
      io.to(`user:${userId}`).emit('presence:self', {
        status: presence.chosenNow(myStatus, myStatusUntil), effective: status, until: live ? myStatusUntil : null,
      })
    }

    /**
     * Bring this socket's copy of the chosen status up to what is stored. One
     * indexed read per presence event; a failed read keeps the copy we have,
     * which is the old behaviour rather than silence.
     */
    const refreshChosenStatus = async () => {
      try {
        const row = await User.findById(userId).select('status statusUntil').lean()
        if (!row) return
        myStatus      = presence.isChosenStatus(row.status) ? row.status : 'online'
        myStatusUntil = (row.statusUntil as Date | null | undefined) ?? null
      } catch { /* keep the copy we have */ }
    }

    /** The user picked a status. Persist the choice, then tell people. */
    socket.on('presence:set', async (raw: unknown, ack?: (r: any) => void) => {
      // A listener-only connection has no say in how the person appears. Acked
      // rather than dropped so a client waiting on the callback is not left
      // hanging.
      if (background) { ack?.({ ok: false, error: 'Not available on a background connection' }); return }
      const next = typeof raw === 'string' ? raw : (raw as any)?.status
      if (!presence.isChosenStatus(next)) { ack?.({ ok: false, error: 'Unknown status' }); return }

      // An optional duration, in minutes. A bare string still works — that is
      // the "Forever" case and the shape every existing client sends.
      const mins = typeof raw === 'object' && raw ? Number((raw as any).minutes) : NaN
      let until: Date | null = null
      if (Number.isFinite(mins) && mins > 0) until = new Date(Date.now() + mins * 60_000)

      myStatus      = next
      myStatusUntil = until
      statusTouched = true
      // Choosing a status explicitly means you're at the keyboard.
      presence.setAway(userId, false)
      try {
        // statusUntil is always written, never merged: picking a status with
        // no duration has to clear whatever expiry the previous one left, or
        // "Online forever" would silently inherit the old DND's end time.
        await User.findByIdAndUpdate(userId, { status: next, statusUntil: until })
      } catch { ack?.({ ok: false, error: 'Could not save that' }); return }
      await broadcastPresence()
      ack?.({ ok: true, status: next, effective: presence.effectiveStatus(next, userId, until), until })
    })

    /**
     * The client reports inactivity. Deliberately NOT persisted: idleness is a
     * property of this session, not of the account, so a fresh sign-in never
     * starts you as away. effectiveStatus() only lets it apply to 'online'.
     */
    socket.on('presence:away', async (raw: unknown) => {
      if (background) return   // a phone idling in a pocket says nothing about the person
      const away = raw === true || (raw as any)?.away === true
      if (presence.isAway(userId) === away) return   // no-op, don't spam friends
      presence.setAway(userId, away)
      await broadcastPresence()
    })

    // ── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', async () => {
      try {
        console.log(`[WS] - ${username}`)
        // Drop out of any calls this socket was in so presence doesn't go stale.
        // 'socket-lost', not 'hang-up': this fires for a closed tab AND for a
        // network blip, and nothing here can tell them apart — so the call is
        // left standing for a grace period rather than declared over.
        for (const room of [...joinedCallRooms]) leaveCall(room, 'socket-lost')
        // Only go offline once the user's LAST socket closes — otherwise closing
        // one of two tabs (or a refresh) would falsely mark them offline.
        // A background socket was never registered, so closing it is not an
        // arrival or a departure and must not reach the offline broadcast.
        if (!background && presence.removeSocket(userId, socket.id)) {
          // lastSeenAt only. Writing status: 'offline' here is exactly what used
          // to erase the user's Do Not Disturb every time they closed the app.
          await User.findByIdAndUpdate(userId, { lastSeenAt: new Date() })
          const audience = await presenceAudience(userId)
          for (const fid of audience) io.to(`user:${fid}`).emit('presence', { userId, status: 'offline' })
        }
      } catch (err) {
        console.error('[WS] disconnect', err)
      }
    })

    // ── Async setup ────────────────────────────────────────────────────────
    // Deliberately LAST: every handler above is registered synchronously first,
    // so nothing a client sends immediately after `connect` can fall into a gap
    // where no listener exists yet.
    try {
      // Reads the chosen status rather than stamping 'online' over it. That
      // write was the reason Do Not Disturb never survived a sign-in.
      //
      // A background connect only reads. lastSeenAt is when the person was last
      // actually here, and a phone reconnecting in a pocket is not that.
      const meFields = 'avatar avatarCrop displayName username status statusUntil'
      const me = await (background
        ? User.findById(userId).select(meFields).lean()
        : User.findByIdAndUpdate(userId, { lastSeenAt: new Date() }, { new: true }).select(meFields).lean())
      // Skipped entirely when presence:set beat this load: the row was read
    // before that write, so "catching up" from it would roll the fresher
    // choice back to the stale one.
    if (!statusTouched) {
      myStatus      = presence.isChosenStatus(me?.status) ? me!.status : 'online'
      myStatusUntil = (me?.statusUntil as Date | null | undefined) ?? null
    }

      // Looked up once per connection rather than trusting what the client
      // sends per-message. A reconnect after changing your avatar or display
      // name picks the new value up naturally, with no per-message lookup.
      myAvatar = me?.avatar ?? null
      myAvatarCrop = (me as any)?.avatarCrop ?? null
      myName   = me?.displayName || me?.username || username

      // Join a room per group so group:send broadcasts reach every member.
      myGroups = await Conversation.find({ members: userId }).select('_id').lean()
      myGroups.forEach(g => socket.join(`group:${g._id.toString()}`))

      // One room per channel, not per server, so a member receives only the
      // channels they can see. That was the stated intent here from the start
      // and the join below never applied it: every member joined every
      // channel's room, so a private channel's messages reached the whole
      // server. It now asks `channelViewOf`, the rule GET /servers/:sid uses;
      // later changes to who sees what are applied by refreshChannelAccess.
      // `members` is selected alongside `_id` so the presence announce below
      // can reuse this same query instead of running Server.find({ members:
      // userId }) a second time; `owner` and `memberRoles` because access is
      // resolved from them.
      //
      // The ids are kept in `myChannelIds` rather than thrown away after the
      // joins, because the call catch-up below needs exactly the same rule: a
      // `voice:<channelId>` call is yours when that channel is one of these.
      // Reusing this set keeps the catch-up and the live broadcast agreeing by
      // construction, and costs no extra query.
      const myChannelIds = new Set<string>()
      const myServers = await Server.find({ members: userId }).select('_id members owner memberRoles').lean()
      if (myServers.length) {
        const serverIds = myServers.map(s => s._id)
        // `server` is selected alongside `_id` so this same query can fill the
        // channel -> server map the voice-occupancy payload needs.
        const [myChannels, myCategories, accessList] = await Promise.all([
          Channel.find({ server: { $in: serverIds } })
            .select('_id server category overwrites hideWhenDenied').lean(),
          Category.find({ server: { $in: serverIds } }).select('_id overwrites').lean(),
          Promise.all(myServers.map(s => loadAccess(s, userId))),
        ])
        const accessIn = new Map(myServers.map((s, i) => [s._id.toString(), accessList[i]]))
        // Category ids are unique across servers, so one map serves them all.
        const catOverwrites = await categoryOverwriteMap(myCategories as never)
        myChannels.forEach(c => {
          const id = c._id.toString()
          const sid = c.server.toString()
          // Remembered whether or not this member may see it: the map answers
          // "which server is this channel in", not "may you".
          rememberChannelServer(id, sid)
          const access = accessIn.get(sid)
          if (!access || channelViewOf(access, c, catOverwrites) !== 'full') return
          myChannelIds.add(id)
          socket.join(`chan:${id}`)
        })
      }

      // Announce only on the first socket; extra tabs shouldn't re-broadcast.
      // Presence reaches friends PLUS anyone sharing a server (see
      // presenceAudience above) — a member list without live status is most
      // of the point of a member list, and the audience only widens to rooms
      // the user chose to join. Invisible is still a full opt-out, because
      // effectiveStatus maps it to offline.
      // A background socket never announces: it is not the person arriving.
      if (!background && wasOffline) {
        const eff = presence.effectiveStatus(myStatus, userId, myStatusUntil)
        const audience = await presenceAudience(userId, myServers)
        for (const fid of audience) io.to(`user:${fid}`).emit('presence', { userId, status: eff })
      }

      // Catch up on calls already in progress. Without this, someone who was
      // offline when the call started sees no ringing/indicator when they come
      // online — call:state is only broadcast on join/leave, which they missed.
      const live: ReturnType<typeof callStatePayload>[] = []
      for (const [room, participants] of activeCalls) {
        if (participants.size === 0) continue
        // Same three-way shape as broadcastCall, and for the same reason: the
        // DM test PARSES the room name, so it has to come last or it would
        // claim every prefix it does not recognise.
        const belongs = room.startsWith('voice:')
          ? myChannelIds.has(room.slice(6))
          : room.startsWith('group:')
            ? myGroups.some(g => `group:${g._id.toString()}` === room)
            : room.slice(3).split('_').includes(userId)
        if (!belongs) continue
        // The live payload builder, so a late arrival gets exactly what a
        // broadcast would have carried: the occupants, their state (without it
        // they see who is there but not who is muted until somebody changes),
        // and when the call started.
        const payload = callStatePayload(room)
        live.push(payload)
        socket.emit('call:state', payload)
      }
      // ...and then all of them at once. A room says only what changed and the
      // loop above skips empty rooms, so a call that ended while this person's
      // connection was down was never heard to end: it stayed in their voice
      // list, and a DM or group call stayed "in progress", until a reload. The
      // snapshot names every live call they may see, so the page can drop the
      // rest. The per-room events stay for pages and the Android service that
      // predate it.
      socket.emit('call:snapshot', { calls: live })
    } catch (err) {
      // A failed setup must not take the connection down — the handlers are
      // already live and usable with their fallback values.
      console.error('[WS] connection setup failed', err)
    }
  })

  return io
}