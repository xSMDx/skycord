import { ref } from 'vue'
import { onMusicState, onMusicError, type MusicChannelView } from './useMusic'
import { io, Socket } from 'socket.io-client'
import { useAuth, silentRefresh } from './useAuth'
import { applyStreamWatchers, type StreamWatcherState } from './streamWatchers'
import { sentFromHere } from './sentHere'

/** The DM's real conversation id, matching the server's dmConvId: both user ids
 *  sorted and joined, so each side derives the same string. Used for "Copy
 *  Channel ID" — NOT as the convPrefs key, which is the partner's user id. */
export const dmConvId = (a: string, b: string) => [a, b].sort().join('_')

let _socket: Socket | null = null
/** The live socket, for modules that need to emit outside a component. */
export const getSocket = (): Socket | null => _socket
/** Exported so useVoice can re-announce a live call the moment it is back. */
export const connected   = ref(false)

/**
 * Three-state connection status for the UI.
 *
 * `connected` alone can't drive an indicator: it's false both while a reconnect
 * is in flight and when we've given up, and those need to say different things.
 * "Reconnecting…" is reassurance; "Can't reach Skycord" is a call to action.
 *
 *   connected  — socket is up, messages flow
 *   connecting — dropped, Socket.IO is retrying (it does this on its own)
 *   offline    — retries exhausted, or the tab reports no network
 */
export type ConnState = 'connected' | 'connecting' | 'offline'
/** Exported so voiceSeat.ts can tell a connection that gave up from one still trying. */
export const connState = ref<ConnState>('connecting')
const typingUsers = ref<Record<string, { username: string; timer: ReturnType<typeof setTimeout> }>>({})
// Active voice calls: LiveKit room name -> userIds currently in it (server-tracked
// presence, so the UI can show Join / "In a call" without being in the room).
//
// Exported as a module binding as well as through `useSocket()`: the derived
// "which servers have voice activity" computed lives in useServers, which has
// no reason to instantiate the whole socket facade just to read one ref.
export const activeCalls = ref<Record<string, string[]>>({})

/**
 * `voice:<channelId>` room name -> the id of the server that channel belongs to.
 *
 * A sibling of `activeCalls` rather than a field inside it, because the two
 * answer different questions and only one of them is universal: EVERY room
 * kind (dm:, group:, voice:) has occupants, only a voice room has a server.
 * `activeCalls`'s shape is read in a dozen places as "room -> who is in it",
 * and widening it to a wrapper object to carry a field that is meaningless for
 * two of the three room kinds would cost every one of those call sites.
 *
 * Written in the same handler, in the same branch, as `activeCalls` — the two
 * cannot drift because there is exactly one place that touches either.
 *
 * This is the field that makes a rail badge possible at all. The server fills
 * it from a channel->server map and replays occupancy for every server you
 * belong to at connect time, so on a fresh load the client knows a server has
 * someone in voice WITHOUT having fetched that server's channel list. Deriving
 * the badge from `channelsByServer` alone would silently limit it to servers
 * you had already opened this session.
 */
export const voiceRoomServers = ref<Record<string, string>>({})

/**
 * The last "this call has moved to another media server" announcement.
 *
 * A stamped ref rather than a callback because useVoice imports from THIS
 * module, so this module must not import back — a ref crosses that boundary
 * without a cycle. `at` is what makes two consecutive moves back to the same
 * server two separate events rather than one no-op.
 *
 * Sent only to people actually in the call; nobody merely watching the badge
 * has to care, because nothing they can see has changed.
 */
export const callServerMoved = ref<
  { room: string; voiceServer: { id: string | null; name: string }; at: number } | null
>(null)

/**
 * `voice:<channelId>` (or dm:/group:) -> userId -> what they are doing.
 *
 * A sibling of `activeCalls` for the same reason `voiceRoomServers` is: the
 * occupancy set is read as a plain string[] in a dozen places, and widening
 * it to carry per-user detail would cost every one of them. Written in the
 * same handler, in the same branch, so the two cannot drift.
 *
 * The server is authoritative here even for people in the room with you.
 * LiveKit could answer for their microphone, but not for deafening, and not
 * at all for the channels you are merely looking at.
 *
 * `preview` is the sharer's "Let others see a preview of my screen" switch.
 * Optional on the wire: an older server sends none, which reads as on (see
 * isPreviewOff in streamPreviewFetch.ts).
 */
export interface VoiceMemberState { muted: boolean; deafened: boolean; sharing: boolean; preview?: boolean }
export const voiceStates = ref<Record<string, Record<string, VoiceMemberState>>>({})

/**
 * Who is watching each screen share in the call this page is in: room →
 * sharer → watcher ids, oldest first. Only ever the page's own call — the
 * server tells the people seated in a call and nobody else (see
 * streamWatchers.ts for the shape and why a room is replaced, not merged).
 */
export const streamWatchers = ref<StreamWatcherState>({})

/**
 * Forget a voice room outright — occupancy and attribution together.
 *
 * Deleting an occupied voice channel is the one case the `call:state` stream
 * cannot close by itself. The server empties `chan:<id>` as part of the
 * delete, so when the last occupant leaves afterwards, the "room is now empty"
 * broadcast is addressed to a room nobody is in and reaches no client.
 *
 * That used to be harmless: `voiceActivityByServer` could not name a server
 * for a channel that had left `channelsByServer`, so a stale `activeCalls`
 * entry was dropped on the floor. The attribution map answers that question
 * from the wire now, which removes the accidental self-heal — a stale entry
 * keeps the rail badge lit and the hover preview populated for the rest of
 * the session, for every member who was online when the channel was deleted.
 */
export const forgetVoiceRoom = (channelId: string): void => {
  const room = `voice:${channelId}`
  if (room in voiceStates.value) {
    const next = { ...voiceStates.value }; delete next[room]; voiceStates.value = next
  }
  if (room in activeCalls.value) {
    const next = { ...activeCalls.value }; delete next[room]; activeCalls.value = next
  }
  if (room in voiceRoomServers.value) {
    const next = { ...voiceRoomServers.value }; delete next[room]; voiceRoomServers.value = next
  }
}

/**
 * Drop every call this session knew about.
 *
 * Logging out swaps the shell for the auth page without a page reload, so
 * anything left in a module ref is inherited by whoever logs in next —
 * `resetServers` and `resetPresenceMap` are called at the same seam and say
 * exactly this. These two were missed there because until the rail badge
 * existed, no surface rendered a call the viewer was not a participant in, so
 * a leaked entry had nowhere to show up.
 */
export const resetCalls = (): void => {
  activeCalls.value      = {}
  voiceRoomServers.value = {}
  voiceStates.value      = {}
  streamWatchers.value   = {}
}

/** Nobody is typing to whoever signs in next. The timers too: one left running
 *  would end the same person's typing early for them. */
export const resetTyping = (): void => {
  for (const t of Object.values(typingUsers.value)) clearTimeout(t.timer)
  typingUsers.value = {}
}

/** One room's occupancy and state, as `call:state` and `call:snapshot` carry it. */
interface CallStatePayload {
  room: string; userIds: string[]; serverId?: string
  /** When the call began, ms since epoch. Nothing in the web client reads it. */
  startedAt?: number
  states?: Record<string, VoiceMemberState>
}

/**
 * Replace everything known about calls with the server's own list.
 *
 * `call:state` only says what changed, and the catch-up on connect only names
 * occupied rooms, so a call that ended while this connection was down was
 * never heard to end: its occupants stayed in the voice channel list and a DM
 * or group call stayed "in progress" until a reload. The Android page forgets
 * its calls before waking from a rest for that reason (forgetCallsForWake);
 * an ordinary reconnect did nothing of the kind. The server now follows the
 * catch-up with every live call this connection may see, so whatever is not
 * on the list is over.
 *
 * A room's server is kept from what was known when the snapshot does not
 * name one, for the reason the call:state handler gives. A payload that is
 * not a list changes nothing: a good picture is not wiped by a bad message.
 */
const applyCallSnapshot = (p: unknown): void => {
  const calls = (p as { calls?: unknown } | null)?.calls
  if (!Array.isArray(calls)) return
  const occupants: Record<string, string[]> = {}
  const states: Record<string, Record<string, VoiceMemberState>> = {}
  const servers: Record<string, string> = {}
  for (const c of calls as CallStatePayload[]) {
    if (!c || typeof c.room !== 'string' || !Array.isArray(c.userIds) || !c.userIds.length) continue
    occupants[c.room] = c.userIds
    if (c.states) states[c.room] = c.states
    const server = c.serverId ?? voiceRoomServers.value[c.room]
    if (server) servers[c.room] = server
  }
  activeCalls.value = occupants
  voiceStates.value = states
  voiceRoomServers.value = servers
}

type CB<T> = (p: T) => void
const _h: Record<string, CB<any>> = {
  onMessage:        ((_p: any) => {}) as CB<any>,
  onPresence:       ((_p: any) => {}) as CB<any>,
  onFriendRequest:  ((_p: any) => {}) as CB<any>,
  onFriendAccepted: ((_p: any) => {}) as CB<any>,
  onTypingStart:    ((_p: any) => {}) as CB<any>,
  onTypingStop:     ((_p: any) => {}) as CB<any>,
  onEdited:         ((_p: any) => {}) as CB<any>,
  onDeleted:        ((_p: any) => {}) as CB<any>,
  onPinned:         ((_p: any) => {}) as CB<any>,
  onReacted:        ((_p: any) => {}) as CB<any>,
  onPreviews:       ((_p: any) => {}) as CB<any>,
  onPreviewAsk:     ((p: any) => p.reply?.(null)) as CB<any>,
  onGroupCreated:   ((_p: any) => {}) as CB<any>,
  onGroupUpdated:   ((_p: any) => {}) as CB<any>,
  onGroupMessage:   ((_p: any) => {}) as CB<any>,
  onMentionEveryone:((_p: any) => {}) as CB<any>,
  onChannelMessage:     ((_p: any) => {}) as CB<any>,
  onChannelCreated:     ((_p: any) => {}) as CB<any>,
  onChannelUpdated:     ((_p: any) => {}) as CB<any>,
  onChannelDeleted:     ((_p: any) => {}) as CB<any>,
  onCategoryCreated:    ((_p: any) => {}) as CB<any>,
  onCategoryUpdated:    ((_p: any) => {}) as CB<any>,
  onCategoryDeleted:    ((_p: any) => {}) as CB<any>,
  onServerUpdated:      ((_p: any) => {}) as CB<any>,
  onServerDeleted:      ((_p: any) => {}) as CB<any>,
  onServerMemberJoined: ((_p: any) => {}) as CB<any>,
  onServerMemberLeft:   ((_p: any) => {}) as CB<any>,
  onServerNotice:       ((_p: any) => {}) as CB<any>,
  /** A bucket of the sidebar was put in a new order. */
  onChannelsReordered:   ((_p: any) => {}) as CB<any>,
  onCategoriesReordered: ((_p: any) => {}) as CB<any>,
  /** Somebody was server-muted or server-deafened, or had it lifted. */
  onVoiceModeration:    ((_p: any) => {}) as CB<any>,
  /** A moderator pulled somebody out of voice. Sent to the whole server, so
   *  every client corrects its occupancy and the target tears its call down. */
  onVoiceDisconnected:  ((_p: any) => {}) as CB<any>,
  /** A moderator sent this person to another voice channel. */
  onVoiceMoved:         ((_p: any) => {}) as CB<any>,
  /** Somebody's roles changed. The server has emitted this since roles
   *  shipped; until now nothing on the client listened for it. */
  onMemberRoles:        ((_p: any) => {}) as CB<any>,
  /** Who may see or do what in a server changed for this user: refetch it. */
  onServerAccessChanged: ((_p: any) => {}) as CB<any>,
  /** A role was made, edited or deleted. Emitted since roles shipped; until
   *  now nothing on the client listened, so every screen but the one that
   *  made the change kept the old role. */
  onRoleCreated:        ((_p: any) => {}) as CB<any>,
  onRoleUpdated:        ((_p: any) => {}) as CB<any>,
  onRoleDeleted:        ((_p: any) => {}) as CB<any>,
  /** Roles moved: `positions` is every role's position, by id. */
  onRolesReordered:     ((_p: any) => {}) as CB<any>,
  /** Somebody declined a call: told to the caller (a DM), and to the decliner's own sockets. */
  onCallDeclined:       ((_p: any) => {}) as CB<any>,
}

// ── Sounds ────────────────────────────────────────────────────────────────
// The palette lives in useSounds.ts. Re-exported here because these cues were
// originally defined in this file and are imported from it across the app.
export {
  soundMessage, soundNotification,
  soundMute, soundUnmute, soundDeafen, soundUndeafen,
  soundCallJoin, soundCallLeave, soundUserJoin, soundUserLeave,
  soundDisconnect, soundRingStart, soundRingStop,
  soundDialStart, soundDialStop,
  soundShareStart, soundStreamWatcher,
} from './useSounds'
import { applySelfPresence } from './usePresence'

// Call presence emitters — module-level (not closure-bound) so non-component code
// (useVoice's cleanup, which fires on unexpected LiveKit drops) can clear server
// presence too, not just the component that opened the call.
export const emitCallJoin  = (conversationId: string, kind: 'dm' | 'group' | 'channel') => _socket?.emit('call:join',  { conversationId, kind })
/**
 * `reason` is 'taken-over' when this device left only because the same person
 * joined the call on another one. The server keeps the call alive through
 * that, as it does through a dropped connection, instead of ending it in the
 * gap before the other device's join arrives.
 */
export const emitCallLeave = (conversationId: string, kind: 'dm' | 'group' | 'channel', reason?: 'taken-over') =>
  _socket?.emit('call:leave', reason ? { conversationId, kind, reason } : { conversationId, kind })
/**
 * Occupancy only, after a socket came back. A separate event from call:join
 * because it must not announce the call a second time — see chatSocket's
 * call:rejoin for why that distinction is load-bearing.
 */
export const emitCallRejoin = (conversationId: string, kind: 'dm' | 'group' | 'channel') => _socket?.emit('call:rejoin', { conversationId, kind })
/**
 * Turn down a ring: the caller is told, and so are my other devices, which stop
 * ringing. `room` is the room name `call:state` uses (dm: or group:).
 */
export const emitCallDecline = (room: string): void => { _socket?.emit('call:decline', { room }) }

/**
 * Bind the OS online/offline events exactly once.
 *
 * The OS knows we're offline before any socket timeout does, so 'offline'
 * short-circuits a pointless "Reconnecting…" on a link that is provably dead.
 *
 * Once, not per connect: these used to live inside connect(), so every
 * reconnect added another pair to `window` that nothing ever removed. They
 * are cheap individually and invisible in aggregate, which is the worst
 * combination — a long-lived tab that has reconnected twenty times ends up
 * firing twenty nudges at one network event.
 */
/** Guards the one-shot token refresh in connect_error. Cleared on connect. */
let _authRetried = false
let _netWatchInstalled = false
/**
 * Set by rest(): the connection was let go on purpose (the Android app is in
 * the background) and a fresh one is coming when it returns. The OS network
 * events must not treat the missing socket as trouble in the meantime.
 */
let _resting = false

/**
 * Start trying to reach the server again, now. "Try again" in the connection
 * strip, and voiceSeat.ts for a connection that gave up while a call is live.
 */
export const retryConnection = (): void => {
  connState.value = 'connecting'
  _socket?.connect()
}

const installNetworkWatch = () => {
  if (_netWatchInstalled || typeof window === 'undefined') return
  _netWatchInstalled = true
  window.addEventListener('offline', () => { if (!_resting && !connected.value) connState.value = 'offline' })
  window.addEventListener('online',  () => {
    if (_resting || connected.value) return
    connState.value = 'connecting'
    _socket?.connect()   // nudge, rather than waiting out the backoff
  })
}
export const useSocket = () => {
  const { accessToken } = useAuth()

  const connect = () => {
    // A deliberate new connection is a new attempt, so it gets its own shot at
    // a token refresh. Clearing this only on a successful 'connect' would mean
    // a failed login followed by a good one went straight to 'offline' without
    // trying, because the guard was still set from the previous attempt.
    _authRetried = false
    _resting = false
    // The old guard was `if (_socket?.connected) return`, which let a socket
    // that existed but was mid-reconnect fall straight through and be
    // REPLACED — abandoning the previous one with every listener still
    // attached. That orphan kept retrying and kept firing connect_error, and
    // connect_error sets connState back to 'connecting'. So the healthy new
    // socket would connect, set 'connected', and be immediately stomped back
    // by a ghost nobody could see. That is the "Reconnecting… forever" loop:
    // not a connection that never succeeds, but a dead one still shouting.
    if (_socket) {
      if (_socket.connected) return
      _socket.removeAllListeners()
      _socket.io.removeAllListeners()
      _socket.disconnect()
      _socket = null
    }
    _socket = io('/', {
      // A FUNCTION, not an object. Socket.IO captures a plain `auth` object
      // once and re-sends that same snapshot on every reconnection attempt —
      // so a token that expires during an outage is replayed, expired, until
      // the attempts run out. The callback form is re-evaluated per attempt,
      // so each retry carries whatever token is current.
      auth: (cb: (d: Record<string, unknown>) => void) => cb({ token: accessToken.value }),
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 15,
      reconnectionDelay:    2000,
    })

    _socket.on('connect',    () => { connected.value = true;  connState.value = 'connected';  _authRetried = false; console.log('[WS] connected') })
    _socket.on('disconnect', () => {
      connected.value = false
      // A disconnect isn't automatically fatal — Socket.IO starts retrying by
      // itself, so this is 'connecting' until those attempts run out.
      connState.value = 'connecting'
      console.log('[WS] disconnected')
    })
    /**
     * Not every connect_error is a retry in progress.
     *
     * Socket.IO v4 sets `socket.active` false when the SERVER rejected the
     * handshake — our own auth middleware calling `next(new Error(...))` —
     * as opposed to the server simply being unreachable. After a rejection
     * nothing retries, and `reconnect_failed` never fires either, because no
     * reconnection was ever scheduled. Reporting 'connecting' there left the
     * banner spinning "Reconnecting…" forever over a socket that had given up,
     * and because ConnectionBanner only offers "Try again" on 'offline', the
     * user's only way out was reloading the page.
     *
     * The cause is almost always an expired access token. They last 15 minutes
     * and are renewed by a 14-minute setTimeout in useAuth — but timers are
     * suspended while the machine sleeps or the tab is backgrounded, which is
     * exactly when a socket drops. Waking up after 20 minutes means the refresh
     * never ran and the reconnect presents a token that died mid-sleep.
     *
     * So: mint a fresh token and try once more. Once, guarded — if the server
     * still refuses us with a valid token, the problem isn't the token.
     */
    _socket.on('connect_error', e => {
      console.warn('[WS]', e.message)
      if (!_socket || _socket.active) { connState.value = 'connecting'; return }
      if (_authRetried) { connState.value = 'offline'; return }
      _authRetried = true
      silentRefresh().then(ok => {
        if (!ok) { connState.value = 'offline'; return }
        connState.value = 'connecting'
        _socket?.connect()
      })
    })

    // Fired once reconnectionAttempts is exhausted. Past this point nothing
    // will retry on its own, so the UI has to offer the user a way out.
    _socket.io.on('reconnect_failed', () => { connState.value = 'offline'; console.warn('[WS] gave up reconnecting') })

    // The OS-level online/offline listeners used to be registered HERE, which
    // meant one more pair on every connect() — and each 'online' handler
    // nudged the socket, so N reconnects produced N nudges for one event.
    // They are bound once at module scope now (see installNetworkWatch).
    installNetworkWatch()

    // Message sounds are decided with notifications, in ChatApp's consider():
    // one set of rules (notifyRules.chime) for mutes, levels, Do Not Disturb,
    // Settings › Notifications › Sounds, and whether the window is in front.
    _socket.on('dm:receive', (p: any) => _h.onMessage(p))

    _socket.on('presence', (p: any) => _h.onPresence(p))
    // Our OWN status, echoed back with the raw choice — friends get the
    // derived one on 'presence', we get to see 'invisible' as invisible.
    _socket.on('presence:self', (p: any) => applySelfPresence(p))

    _socket.on('friend:request_received', (p: any) => _h.onFriendRequest(p))
    _socket.on('friend:request_accepted', (p: any) => _h.onFriendAccepted(p))

    _socket.on('typing:start', (d: any) => {
      const entry = typingUsers.value[d.userId]
      if (entry) clearTimeout(entry.timer)
      const timer = setTimeout(() => { delete typingUsers.value[d.userId] }, 4000)
      // A repeat only restarts the clock. Replacing the entry would redraw
      // whatever names who is typing, once or twice for each letter they type.
      if (entry?.username === d.username) entry.timer = timer
      else typingUsers.value[d.userId] = { username: d.username, timer }
      _h.onTypingStart(d)
    })
    _socket.on('typing:stop', (d: any) => {
      if (typingUsers.value[d.userId]?.timer) clearTimeout(typingUsers.value[d.userId].timer)
      delete typingUsers.value[d.userId]
      _h.onTypingStop(d)
    })

    // Live message updates from partner
    _socket.on('message:edited',  (p: any) => _h.onEdited(p))
    _socket.on('message:deleted', (p: any) => _h.onDeleted(p))
    _socket.on('message:pinned',  (p: any) => _h.onPinned(p))
    _socket.on('message:reacted', (p: any) => _h.onReacted(p))
    _socket.on('message:previews', (p: any) => _h.onPreviews(p))
    _socket.on('message:previews:ask', (ask: unknown, reply: unknown) => _h.onPreviewAsk({ ask, reply }))

    // Group events
    _socket.on('group:created', (p: any) => _h.onGroupCreated(p))
    _socket.on('group:updated', (p: any) => _h.onGroupUpdated(p))
    _socket.on('group:receive', (p: any) => _h.onGroupMessage(p))

    // ── Servers & channels ──────────────────────────────────────────────
    _socket.on('channel:receive', (p: any) => _h.onChannelMessage(p))

    _socket.on('channel:created',     (p: any) => _h.onChannelCreated(p))
    _socket.on('channel:updated',     (p: any) => _h.onChannelUpdated(p))
    _socket.on('channel:deleted',     (p: any) => _h.onChannelDeleted(p))
    // Categories are pure sidebar structure — no sound, no unread, nothing to
    // gate on "am I looking at this?", so unlike channel:receive above these
    // are plain pass-throughs. `category:deleted` deliberately carries only
    // ids (see deleteCategory in server/controllers/categoriesController.ts):
    // the server has already reparented that category's channels, and the
    // client reparents its own cached copies rather than being sent them back.
    _socket.on('category:created',    (p: any) => _h.onCategoryCreated(p))
    _socket.on('category:updated',    (p: any) => _h.onCategoryUpdated(p))
    _socket.on('category:deleted',    (p: any) => _h.onCategoryDeleted(p))
    _socket.on('server:updated',      (p: any) => _h.onServerUpdated(p))
    _socket.on('server:deleted',      (p: any) => _h.onServerDeleted(p))
    _socket.on('server:memberJoined', (p: any) => _h.onServerMemberJoined(p))
    _socket.on('server:memberLeft',   (p: any) => _h.onServerMemberLeft(p))
    _socket.on('server:notice',       (p: any) => _h.onServerNotice(p))
    _socket.on('channels:reordered',   (p: any) => _h.onChannelsReordered(p))
    _socket.on('categories:reordered', (p: any) => _h.onCategoriesReordered(p))
    _socket.on('server:voiceModeration', (p: any) => _h.onVoiceModeration(p))
    _socket.on('voice:disconnected',     (p: any) => _h.onVoiceDisconnected(p))
    _socket.on('voice:moved',            (p: any) => _h.onVoiceMoved(p))
    _socket.on('member:roles',           (p: any) => _h.onMemberRoles(p))
    _socket.on('server:accessChanged',   (p: any) => _h.onServerAccessChanged(p))
    _socket.on('role:created',           (p: any) => _h.onRoleCreated(p))
    _socket.on('role:updated',           (p: any) => _h.onRoleUpdated(p))
    _socket.on('role:deleted',           (p: any) => _h.onRoleDeleted(p))
    _socket.on('roles:reordered',        (p: any) => _h.onRolesReordered(p))

    // @everyone in a DM or group — a toast in the UI. Its sound comes with the
    // message itself (notifyRules.chime), so it no longer plays twice.
    _socket.on('mention:everyone', (p: any) => _h.onMentionEveryone(p))

    // Voice-call presence — server broadcasts who is in each room.
    //
    // `serverId` rides along on voice rooms (see voiceRoomServers above) and is
    // kept in step with occupancy here, in the one handler that owns both.
    // Sent to the occupants of a call whose media server someone changed.
    // Acting on it is useVoice's job — this only records it.
    _socket.on('call:voice-server', (p: {
      room: string; voiceServer: { id: string | null; name: string }
    }) => {
      callServerMoved.value = { room: p.room, voiceServer: p.voiceServer, at: Date.now() }
    })

    _socket.on('music:state', (p: { channels: MusicChannelView[] }) => onMusicState(p))
    _socket.on('music:error', (p: { reason: string }) => onMusicError(p))

    // Somebody declined. The caller hears it for a DM; the decliner's own
    // sockets hear it for DMs and groups, so a Decline on the phone quiets the PC.
    _socket.on('call:declined', (p: { room: string; userId: string; name: string }) => _h.onCallDeclined(p))

    // Every live call this connection may see, right after the catch-up on
    // connect: see applyCallSnapshot.
    _socket.on('call:snapshot', (p: unknown) => applyCallSnapshot(p))

    _socket.on('stream:watchers', (p: unknown) => { streamWatchers.value = applyStreamWatchers(streamWatchers.value, p) })

    _socket.on('call:state', (p: CallStatePayload) => {
      const next = { ...activeCalls.value }
      if (p.userIds?.length) next[p.room] = p.userIds
      else delete next[p.room]
      activeCalls.value = next

      // Replaced wholesale rather than merged: the server sends the room's
      // complete state every time, so a merge would keep an entry for someone
      // who has since gone quiet or left.
      const nextStates = { ...voiceStates.value }
      if (p.userIds?.length && p.states) nextStates[p.room] = p.states
      else delete nextStates[p.room]
      voiceStates.value = nextStates

      // Three cases, and the third is the interesting one. Empty room -> drop
      // the attribution with the occupancy. Carries a serverId -> record it.
      // Occupied but carries NO serverId -> leave whatever we already knew
      // alone. The server omits the field when its channel->server map has no
      // entry for that channel, and a payload that says nothing about which
      // server this is must not erase a correct answer we were given earlier.
      if (!p.userIds?.length) {
        if (p.room in voiceRoomServers.value) {
          const drop = { ...voiceRoomServers.value }
          delete drop[p.room]
          voiceRoomServers.value = drop
        }
      } else if (p.serverId && voiceRoomServers.value[p.room] !== p.serverId) {
        voiceRoomServers.value = { ...voiceRoomServers.value, [p.room]: p.serverId }
      }
    })
  }

  const disconnect = () => {
    // removeAllListeners before disconnect: otherwise this socket's own
    // 'disconnect' handler fires on the way out and sets connState back to
    // 'connecting', leaving the banner up after a deliberate teardown.
    _socket?.removeAllListeners()
    _socket?.io.removeAllListeners()
    _socket?.disconnect()
    _socket = null
    connected.value = false
    // Reset, not 'connecting'. We are not trying to reach anything — logging
    // out and then back in used to inherit whatever the last state was.
    connState.value = 'connecting'
    _resting = false
  }

  /**
   * Let the connection go on purpose, without the strip hearing about it.
   *
   * For the Android app in the background (backgroundSocket.ts): the person
   * should not look online from a pocket, and nothing is gained by a second
   * websocket beside the service's. Unlike disconnect(), `connState` is left
   * where it was. Nobody is looking while the app is away, and when it returns
   * connect() brings a fresh socket up in a moment — "Reconnecting…" followed
   * by "Back online" would announce a fault that was never there. The
   * listeners come off first for the same reason disconnect() does.
   *
   * `connected` does go false: it is what gates sending, and it is true again
   * when the new socket connects.
   */
  const rest = () => {
    _resting = true
    _socket?.removeAllListeners()
    _socket?.io.removeAllListeners()
    _socket?.disconnect()
    _socket = null
    connected.value = false
  }

  // ── Emitters ────────────────────────────────────────────────────────────

  const call = <T>(event: string, data: any): Promise<T> =>
    new Promise(resolve => {
      if (!_socket?.connected) { resolve({ ok: false, error: 'Not connected' } as any); return }
      _socket.emit(event, data, (ack: any) => resolve(ack ?? { ok: false }))
    })

  const sendDMSocket     = (partnerId: string, content: string, authorName: string, authorAvatar: string, replyToIds: string[] = [], attachments: string[] = []) =>
    sentFromHere(call<{ ok: boolean; message?: any; error?: string }>('dm:send', { partnerId, content, authorName, authorAvatar, replyToIds, attachments }))

  const sendReplySocket  = (partnerId: string, content: string, replyToIds: string[], authorName: string, authorAvatar: string, attachments: string[] = []) =>
    sentFromHere(call<{ ok: boolean; message?: any; error?: string }>('dm:reply', { partnerId, content, replyToIds, authorName, authorAvatar, attachments }))

  const sendEditSocket   = (messageId: string, content: string) =>
    sentFromHere(call<{ ok: boolean }>('message:edit', { messageId, content }), messageId)

  const sendDeleteSocket = (messageId: string) =>
    call<{ ok: boolean }>('message:delete', { messageId })

  const sendPinSocket    = (messageId: string, pinned: boolean) =>
    call<{ ok: boolean }>('message:pin', { messageId, pinned })

  const sendReactSocket  = (messageId: string, emoji: string) =>
    call<{ ok: boolean; reactions?: any[] }>('message:react', { messageId, emoji })

  const getMessageSocket = (messageId: string) =>
    call<{ ok: boolean; message?: any; error?: string }>('message:get', { messageId })

  const sendGroupSocket = (
    groupId: string, content: string, authorName: string, replyToIds: string[] = [], attachments: string[] = []
  ) =>
    sentFromHere(call<{ ok: boolean; message?: any; error?: string }>(
      'group:send', { groupId, content, authorName, replyToIds, attachments }
    ))

  const sendTypingStart  = (partnerId: string) => _socket?.emit('typing:start', { partnerId })
  const sendTypingStop   = (partnerId: string) => _socket?.emit('typing:stop',  { partnerId })

  const subscribeGroup = (groupId: string) => _socket?.emit('group:subscribe', { groupId })

  const on = (event: string, cb: CB<any>) => { _h[event] = cb }

  return {
    connected, connState, typingUsers, activeCalls, voiceRoomServers,
    /** Manual retry, for the "Try again" affordance once we've given up. */
    retry: retryConnection,
    connect, disconnect, rest,
    sendDMSocket, sendReplySocket,
    sendEditSocket, sendDeleteSocket,
    sendPinSocket, sendReactSocket,
    sendGroupSocket,
    getMessageSocket,
    sendTypingStart, sendTypingStop,
    subscribeGroup,
    emitCallJoin, emitCallLeave, emitCallDecline,
    on,
  }
}