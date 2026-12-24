import { Request, Response, NextFunction } from 'express'
import mongoose from 'mongoose'
import { AccessToken } from 'livekit-server-sdk'
import { config } from '../config/env'
import { resolveForChannel, resolveForConversation } from '../utils/resolveVoiceServer'
import { Conversation } from '../models/Conversation'
import { User } from '../models/User'
import { Channel } from '../models/Channel'
import { Server } from '../models/Server'
import { dmConvId, canDM } from './messagesController'
import {
  getCallVoiceServer, fixCallVoiceServer, setCallVoiceServer, announceCallVoiceServer,
  callOccupancy, isInCall, noteCallTokenIssued, voiceRoomOfUser, isSharingIn, isPreviewOffIn,
} from '../sockets/chatSocket'
import { streamPreviews, isJpeg, PREVIEW_MIN_GAP_MS } from '../utils/streamPreviews'
import { Category } from '../models/Category'
import { loadAccess, channelBits, has } from '../utils/access'
import { wasMovedInto } from '../utils/movedIn'
import { parseOverwrites } from '../permissions'
import { voiceRestrictionFor } from './voiceModerationController'
import {
  publishGrantFor, UNRESTRICTED_PERMITS, NO_RESTRICTION,
} from '../utils/voiceModeration'
import { TrackSource } from 'livekit-server-sdk'
import { musicConfigured } from '../utils/musicService'

// A LiveKit room name for a conversation. DMs use the stable sorted-pair id so
// both participants land in the same room; groups use the group id; server
// voice channels use the channel id, prefixed `voice:` — deliberately NOT
// `chan:`, which is already the Socket.IO room carrying that same channel's
// TEXT traffic. Two other places derive this exact same string independently
// (chatSocket.ts's callRoom, useVoice.ts's voiceRoomName); if any of those
// three PRODUCERS disagree, two people both believe they're in a call
// together while sitting in different LiveKit rooms, with no error anywhere.
// More than three places touch this grammar overall — ChatApp.vue's
// `incomingCall` (~line 217/231) and `voiceRoomOccupants` (~line 512) also
// switch on the `dm:`/`group:`/`voice:` prefix — but those only need to
// recognise a prefix, not reproduce the whole string, so they're safe without
// being kept in lockstep with the three producers above.
export const roomFor = (kind: 'dm' | 'group' | 'channel', convId: string, selfId: string) =>
  kind === 'channel' ? `voice:${convId}`
  : kind === 'group' ? `group:${convId}`
  : `dm:${dmConvId(selfId, convId)}`

/**
 * How long a token opens its room. A media server that is not LiveKit Cloud
 * never forgets one, so this is how long somebody who has been removed could
 * still use theirs. A connected client is sent fresh ones by LiveKit, and every
 * join and rejoin in the app asks here again.
 */
const TOKEN_TTL = '10m'

// ── Mint a LiveKit access token for a DM/group/channel voice room ─────────────
export const getVoiceToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Captured in the channel branch below so the resolver can read the
    // override without a second lookup.
    let chosenChannel: {
      server: mongoose.Types.ObjectId
      voiceServer?: string | null
      userLimit?: number
      bitrate?: number
    } | null = null
    /** The channel's resolved bits, or null for a DM/group that has no channel. */
    let channelBitsForUser: bigint | null = null
    const userId = req.user!.sub
    const { conversationId, kind, voiceServerId } = req.body as {
      conversationId?: string; kind?: 'dm' | 'group' | 'channel'
      /** DM/group only — a channel's own setting wins over any preference. */
      voiceServerId?: string | null
    }
    if (!conversationId || (kind !== 'dm' && kind !== 'group' && kind !== 'channel')) {
      res.status(400).json({ message: 'conversationId and kind are required' }); return
    }
    // Put here by a moderator: Connect and the user limit are not asked of them.
    const movedIn = kind === 'channel' && wasMovedInto(userId, conversationId)

    // Membership / validity check before handing out a room token.
    if (kind === 'group') {
      if (!mongoose.isValidObjectId(conversationId)) { res.status(400).json({ message: 'Invalid group' }); return }
      const group = await Conversation.findById(conversationId).select('members').lean()
      if (!group) { res.status(404).json({ message: 'Group not found' }); return }
      if (!group.members.some(m => m.toString() === userId)) {
        res.status(403).json({ message: 'You are not a member of this group' }); return
      }
    } else if (kind === 'channel') {
      // Same shape as canAccessMessage's channel branch in chatSocket.ts:
      // resolve Channel -> Server -> members. Plus one extra condition a
      // message doesn't need — a voice token is meaningless for a text
      // channel — but that is checked AFTER authorisation, not before:
      // membership (403) is resolved first and the type check (400) only
      // runs once the caller is a confirmed member, so a non-member gets the
      // exact same 403 whether the channel is text or voice and can never
      // use this endpoint to learn which one it is.
      if (!mongoose.isValidObjectId(conversationId)) { res.status(400).json({ message: 'Invalid channel' }); return }
      const channel = await Channel.findById(conversationId).select('server type voiceServer userLimit bitrate category overwrites').lean()
      if (!channel) { res.status(404).json({ message: 'Channel not found' }); return }
      chosenChannel = channel
      const server = await Server.findById(channel.server).select('members').lean()
      if (!server) { res.status(404).json({ message: 'Server not found' }); return }
      // Matches loadServer (serversController.ts): a non-member gets 403,
      // not 404 — the server (and its channel) are known to exist, the
      // caller simply isn't allowed to act on them.
      if (!server.members.some(m => m.toString() === userId)) {
        res.status(403).json({ message: 'You are not a member of this server' }); return
      }
      if (channel.type !== 'voice') {
        res.status(400).json({ message: 'That is not a voice channel' }); return
      }

      /*
       * Connect, resolved through the category and the channel.
       *
       * This is the only door — LiveKit admits anyone holding a token, so a
       * check that lives in the UI is not a check. A locked voice channel that
       * merely does not appear in the sidebar is still joinable by anyone who
       * knows its id, which is why "private" writes Connect as well as
       * ViewChannels and why both are re-tested here rather than trusted.
       *
       * 404 when they may not even see it, so this cannot be used to discover
       * that a private channel exists; 403 when they can see it but may not
       * join.
       */
      const full = await Server.findById(channel.server)
      if (!full) { res.status(404).json({ message: 'Server not found' }); return }
      const access = await loadAccess(full, userId)
      const cat = channel.category ? await Category.findById(channel.category) : null
      const bits = channelBits(
        access,
        parseOverwrites(cat?.overwrites),
        parseOverwrites((channel as any).overwrites),
      )
      // Kept for the publish grant below. Resolving a second time there would
      // be three more queries and, worse, a second chance to resolve it
      // differently from the check that just admitted them.
      channelBitsForUser = bits
      if (!has(bits, 'ViewChannels')) {
        res.status(404).json({ message: 'Channel not found' }); return
      }
      if (!has(bits, 'Connect') && !movedIn) {
        res.status(403).json({ message: 'You cannot join this voice channel' }); return
      }
    } else {
      if (conversationId === userId) { res.status(400).json({ message: 'Invalid DM' }); return }
      const partner = await User.findById(conversationId).select('_id').lean()
      if (!partner) { res.status(404).json({ message: 'User not found' }); return }
      // Who may call whom is who may message whom (canDM); see canJoinCall.
      if (!await canDM(userId, conversationId)) { res.status(403).json({ message: 'You cannot call this person' }); return }
    }

    const me = await User.findById(userId).select('username displayName').lean()
    const name = me?.displayName || me?.username || 'User'
    const room = roomFor(kind, conversationId, userId)

    /**
     * The channel's user limit.
     *
     * Checked here because this is the only door: LiveKit will admit anyone
     * holding a valid token, so refusing to MINT one is what actually enforces
     * the cap. Hiding the channel in the UI would not.
     *
     * `0` means unlimited, and someone already in the room is never counted
     * out of it — otherwise a reconnect at exactly the cap would lock a person
     * out of a call they are currently in.
     */
    if (chosenChannel) {
      const limit = chosenChannel.userLimit ?? 0
      // Move Members gets into a full channel: it is what lets them move others there.
      const overLimit = movedIn || (!!channelBitsForUser && has(channelBitsForUser, 'MoveMembers'))
      if (limit > 0 && !overLimit && !isInCall(room, userId) && callOccupancy(room) >= limit) {
        res.status(403).json({ message: 'This voice channel is full' }); return
      }
    }

    /**
     * Which media server, resolved AFTER the membership checks above.
     *
     * Order matters for more than tidiness: resolving first would let an
     * unauthorised caller learn whether a channel has a custom voice server
     * from the shape of the failure, before being told they cannot join it.
     */
let voice
    if (chosenChannel) {
      voice = await resolveForChannel(chosenChannel.server, chosenChannel.voiceServer ?? null)
    } else {
      // A DM or group has no guild to answer for everybody, so the FIRST token
      // issued for the room fixes the answer and every later joiner is handed
      // it. Without this, two people with different defaults mint tokens
      // against two different LiveKit servers, join same-named rooms on each,
      // and hear nothing while the UI shows a call in progress. A preference is
      // a request to be first, not a right to be answered.
      const fixed = getCallVoiceServer(room)
      voice = await resolveForConversation(
        // Scoped to servers this user belongs to, so a preference cannot be
        // pointed at a media server whose owner never offered it to them. A
        // room fixed on one this caller cannot see degrades to the instance's
        // own the same way any unusable entry does — which splits the call, but
        // only for someone who has left the community since it started.
        fixed !== undefined ? fixed : voiceServerId,
        (await Server.find({ members: userId }).select('_id').lean()).map(s => s._id),
      )
      if (voice) fixCallVoiceServer(room, voice.id)
    }

    // 503 here rather than at the top of the handler: with per-server voice
    // servers, an instance with no LiveKit of its own is still perfectly able
    // to run calls in channels whose owner registered one. Refusing up front
    // on the instance config alone would break exactly that case.
    if (!voice) { res.status(503).json({ message: 'Voice is not configured on this server' }); return }

    /*
     * Server mute and server deafen, baked into the grant.
     *
     * THIS is what makes them real. LiveKit honours the grants in the token and
     * nothing else, so a mute that lives only in the database is a mute the
     * client can shrug off by reconnecting. Applied to channels only: the
     * restriction is a guild power and a DM belongs to no guild.
     *
     * Read from the server document rather than passed in, because the person
     * being restricted is the one asking for the token and must not be able to
     * influence the answer.
     */
    let restriction = NO_RESTRICTION
    if (chosenChannel) {
      const guild = await Server.findById(chosenChannel.server).select('memberVoice').lean()
      restriction = voiceRestrictionFor(guild ?? { memberVoice: [] }, userId)
    }

    /*
     * Speak and Video, resolved through the same channel bits Connect used.
     *
     * A DM or group has no channel and therefore no overwrites, so both are
     * granted: there is nobody with the authority to have taken them away.
     *
     * Voice activity is NOT here, and cannot be — see `advisory` in
     * permissionMeta. LiveKit has no notion of "must hold a key to transmit",
     * so it is sent to the client below and honoured there.
     */
    const permits = channelBitsForUser
      ? { speak: has(channelBitsForUser, 'Speak'), video: has(channelBitsForUser, 'Video') }
      : UNRESTRICTED_PERMITS
    const grant = publishGrantFor(permits, restriction)

    const at = new AccessToken(voice.apiKey, voice.apiSecret, { identity: userId, name, ttl: TOKEN_TTL })
    at.addGrant({
      roomJoin: true, room,
      canPublish: grant.canPublish,
      canSubscribe: grant.canSubscribe,
      // Only when narrowed. An empty list would supersede canPublish and
      // forbid everything — see PublishGrant.
      ...(grant.sources ? { canPublishSources: grant.sources } : {}),
    })
    const token = await at.toJwt()
    // The join comes next, and a page whose socket is down can still make it:
    // the roster sweep watches this room for a while so it is listed anyway.
    noteCallTokenIssued(room)

    // `voiceServer` is named so the client can SAY where the call is. Whoever
    // supplies the media server can record what crosses it, so being routed to
    // one must never be silent — see the note on the VoiceServer model.
    res.json({
      token, url: voice.url, room,
      voiceServer: { id: voice.id, name: voice.name },
      // Whether this instance can play music at all — i.e. whether the host
      // runs the music container. Reported rather than assumed, for the same
      // reason serverMute is below: a client that shows a control the server
      // cannot honour makes the member think they broke something.
      music: musicConfigured(),
      // kbps. The client caps its microphone publish at this; a channel set to
      // 32 is a channel where nobody sends 64. Absent for DMs and groups,
      // which have no channel to carry a setting.
      ...(chosenChannel ? { bitrate: chosenChannel.bitrate ?? 64 } : {}),
      // Told, not inferred. Without this the client shows a working unmute
      // button over a token that forbids publishing, and the person presses it,
      // sees themselves unmuted, and cannot understand why nobody replies.
      ...(restriction.mute || restriction.deafen
        ? { serverMute: restriction.mute, serverDeafen: restriction.deafen }
        : {}),
      /*
       * What the client may offer. Sent for the same reason as the two above:
       * every one of these is already enforced in the token, so this changes
       * nothing about what is POSSIBLE — it changes whether the person is shown
       * a button that silently fails.
       *
       * `voiceActivity` is the exception and the only one that is not enforced
       * anywhere else. LiveKit has no concept of push-to-talk, so a client that
       * ignores this transmits openly. It is a real permission with a real
       * effect on every stock client, and a modified one can bypass it — which
       * is why the settings UI marks it advisory rather than enforced.
       */
      ...(chosenChannel ? {
        mayPublishAudio: grant.canPublish
          && (grant.sources === undefined || grant.sources.includes(TrackSource.MICROPHONE)),
        mayPublishVideo: grant.canPublish
          && (grant.sources === undefined || grant.sources.includes(TrackSource.CAMERA)),
        voiceActivity: channelBitsForUser === null || has(channelBitsForUser, 'UseVoiceActivity'),
      } : {}),
    })
  } catch (err) { next(err) }
}

/**
 * Move a DM or group call to a different media server.
 *
 * Anyone in the call may do it — it is their call, and the alternative is that
 * whoever dialled first decides for everybody until it ends. Everyone in the
 * room is told and rejoins, because LiveKit rooms do not span servers: the only
 * honest way to change one is to leave the old room and enter a new one.
 *
 * Channels are refused rather than supported. A voice channel's server is a
 * setting of the channel, changed in its settings dialog by someone who can
 * edit it — letting any occupant move it from the call bar would hand every
 * member an edit they were never granted.
 *
 * The requested id is put through the same resolver a join uses, so a value
 * that cannot be honoured degrades to the instance's own server rather than
 * failing — and the response says where the call actually went.
 */
export const moveVoiceCall = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { conversationId, kind, voiceServerId } = req.body as {
      conversationId?: string; kind?: 'dm' | 'group'; voiceServerId?: string | null
    }
    if (!conversationId || (kind !== 'dm' && kind !== 'group')) {
      res.status(400).json({ message: 'conversationId and kind are required' }); return
    }

    // Same membership checks as the token endpoint's dm/group branches, and
    // for the same reason: this writes state that decides where other people's
    // audio goes.
    if (kind === 'group') {
      if (!mongoose.isValidObjectId(conversationId)) { res.status(400).json({ message: 'Invalid group' }); return }
      const group = await Conversation.findById(conversationId).select('members').lean()
      if (!group) { res.status(404).json({ message: 'Group not found' }); return }
      if (!group.members.some(m => m.toString() === userId)) {
        res.status(403).json({ message: 'You are not a member of this group' }); return
      }
    } else {
      if (conversationId === userId) { res.status(400).json({ message: 'Invalid DM' }); return }
      const partner = await User.findById(conversationId).select('_id').lean()
      if (!partner) { res.status(404).json({ message: 'User not found' }); return }
      if (!await canDM(userId, conversationId)) { res.status(403).json({ message: 'You cannot call this person' }); return }
    }

    const room = roomFor(kind, conversationId, userId)
    const voice = await resolveForConversation(
      voiceServerId,
      (await Server.find({ members: userId }).select('_id').lean()).map(s => s._id),
    )
    if (!voice) { res.status(503).json({ message: 'Voice is not configured on this server' }); return }

    setCallVoiceServer(room, voice.id)
    // Announced before responding so the mover is not the only one who has
    // rejoined by the time the others are told.
    announceCallVoiceServer(room, { id: voice.id, name: voice.name })
    res.json({ voiceServer: { id: voice.id, name: voice.name } })
  } catch (err) { next(err) }
}

// ── Stream previews ─────────────────────────────────────────────────────────
// The sharer's client sends one small JPEG every few seconds; the hover card and
// the server rail show the newest. Kept in memory only (utils/streamPreviews.ts).

/**
 * PUT /voice/stream-preview — the caller's latest picture of their own share.
 *
 * The call is never named: it is the voice channel the caller is seated in, as
 * voice:state and stream:watching work it out, so a client cannot write a
 * picture into a channel it is not in. Only while the server has been told the
 * caller is sharing. The checks that cost nothing run first and the gap gate
 * last, so a refused picture does not use up the gap.
 *
 * The body is raw bytes (the route's express.raw), at most 48 KB, and must be
 * a JPEG by its own first bytes whatever the label says: a viewer is handed
 * these bytes back as a picture.
 */
export const putStreamPreview = (req: Request, res: Response): void => {
  const userId = req.user!.sub
  const room = voiceRoomOfUser(userId)
  if (!room || !isSharingIn(room, userId)) {
    res.status(403).json({ message: 'You are not sharing your screen in a call' }); return
  }
  // "Let others see a preview of my screen" is off: take nothing. Checked in the
  // same synchronous run as the store below, so a voice:state that turns it off
  // either comes first (refused here) or after (and drops what was stored).
  if (isPreviewOffIn(room, userId)) {
    res.status(403).json({ message: 'Previews are turned off' }); return
  }
  const body: unknown = req.body
  if (!Buffer.isBuffer(body) || !isJpeg(body)) {
    res.status(415).json({ message: 'A preview must be a JPEG' }); return
  }
  const now = Date.now()
  if (!streamPreviews.allowUpload(userId, now)) {
    res.set('Retry-After', String(Math.ceil(PREVIEW_MIN_GAP_MS / 1000)))
    res.status(429).json({ message: 'Slow down a moment' }); return
  }
  streamPreviews.put(room, userId, body, now)
  res.status(204).end()
}

/**
 * Whether this person may see the voice channel at all: a member of its server
 * with ViewChannels, resolved through the category and the channel exactly as a
 * voice token is. The same people are told who sits in the channel, and a
 * picture of what one of them is sharing is no more public than that. Any
 * lookup failure (a malformed id, a deleted channel) reads as "may not".
 */
const canViewVoiceChannel = async (channelId: string, userId: string): Promise<boolean> => {
  try {
    if (!mongoose.isValidObjectId(channelId)) return false
    const channel = await Channel.findById(channelId).select('server type category overwrites').lean()
    if (!channel || channel.type !== 'voice') return false
    const server = await Server.findById(channel.server)
    if (!server || !server.members.some(m => m.toString() === userId)) return false
    const access = await loadAccess(server, userId)
    const cat = channel.category ? await Category.findById(channel.category) : null
    const bits = channelBits(access, parseOverwrites(cat?.overwrites), parseOverwrites((channel as any).overwrites))
    return has(bits, 'ViewChannels')
  } catch {
    return false
  }
}

/**
 * GET /voice/stream-preview/:channelId/:userId — the sharer's latest picture.
 *
 * 404 for everything that is not a picture you may see (no such channel, a
 * channel you cannot see, no picture yet), so this cannot be used to learn
 * what a private channel holds. Never cached, and served as an image only:
 * nosniff keeps a browser from reading the bytes as anything else.
 */
export const getStreamPreview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const channelId = String(req.params.channelId)
    const sharerId = String(req.params.userId)
    if (!await canViewVoiceChannel(channelId, req.user!.sub)) {
      res.status(404).json({ message: 'No preview' }); return
    }
    // Never served while the sharer has it off, whatever the store holds.
    if (isPreviewOffIn(`voice:${channelId}`, sharerId)) { res.status(404).json({ message: 'No preview' }); return }
    const preview = streamPreviews.get(`voice:${channelId}`, sharerId)
    if (!preview) { res.status(404).json({ message: 'No preview' }); return }
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.status(200).send(preview.bytes)
  } catch (err) { next(err) }
}
