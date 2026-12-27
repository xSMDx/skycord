import type { Request, Response, NextFunction } from 'express'
import { Types } from 'mongoose'
import { Server, MAX_SERVER_MEMBERS } from '../models/Server'
import { Channel } from '../models/Channel'
import { MusicHistory } from '../models/MusicHistory'
import { Category } from '../models/Category'
import { ServerInvite } from '../models/ServerInvite'
import { ServerBan } from '../models/ServerBan'
import { VoiceServer } from '../models/VoiceServer'
import { Role } from '../models/Role'
import { User } from '../models/User'
import { effectiveStatus } from '../state/presence'
import { getIO, voiceRoomOfUser, dropFromCall, rebroadcastMusic } from '../sockets/chatSocket'
import { resolveForChannel } from '../utils/resolveVoiceServer'
import { evictFromVoice } from '../utils/voiceModeration'
import { emptyVoiceChannels } from '../sockets/callAccess'
import * as bans from '../utils/bans'
import { markRead, serverBaseline } from '../utils/unread'
import { readReason, tellFromServer } from '../services/serverNotices'
import {
  loadAccess, channelBits, categoryOverwriteMap, channelViewOf, hiddenByRules, has, requirePerm,
} from '../utils/access'
import { parseOverwrites, canActOnMember, serializeBits } from '../permissions'
import { wellFormed } from '../utils/wellFormed'
import { mergeMusicSettings, parseMusicSettings, applyMusicSettings } from '../utils/musicSettings'
import { capsFromEnv } from '../utils/musicLimits'

/** Discover is a directory, not a feed: one page, no pagination yet. */
const DISCOVER_LIMIT = 50

/** Client shape for a server row. `memberCount` rather than the id array. */
export const shapeServer = (s: any) => ({
  id:          s._id.toString(),
  name:        s.name,
  icon:        s.icon ?? null,
  iconCrop:    s.iconCrop ?? null,
  bannerColor: s.bannerColor ?? null,
  description: s.description ?? null,
  owner:       s.owner.toString(),
  memberCount: s.members.length,
  isPublic:    !!s.isPublic,
  music:       mergeMusicSettings(s.music),
  createdAt:   s.createdAt,
})

/**
 * @param locked The caller may not View this channel, but it is shown anyway
 *   because the channel opted out of hiding. Always present so the client
 *   never has to distinguish "not locked" from "an older payload".
 */
export const shapeChannel = (c: any, locked = false) => ({
  id:       c._id.toString(),
  server:   c.server.toString(),
  name:     c.name,
  type:     c.type,
  position: c.position,
  // Overview settings. `??` rather than `||` throughout: 0 is a real value for
  // slowmode and userLimit ("off" and "unlimited"), and `||` would replace it
  // with the default on every channel that has them switched off. Defaults are
  // spelled out because a channel created before these existed has none of
  // them stored — `.lean()` skips hydration, so Mongoose defaults never apply.
  topic:     c.topic ?? null,
  slowmode:  c.slowmode ?? 0,
  userLimit: c.userLimit ?? 0,
  bitrate:   c.bitrate ?? 64,
  // Same `? … : null` guard as `category`, and for the same reason.
  voiceServer: c.voiceServer ? c.voiceServer.toString() : null,
  // The `c.category ? … : null` guard is load-bearing; do not shorten it to
  // `c.category.toString()`. A Mongoose `default` is applied when a document
  // is created or hydrated, never retroactively to rows already stored, and
  // every read that reaches this helper goes through `.lean()`, which skips
  // hydration entirely. So a channel written before `category` existed — which
  // is every channel that predates this feature — arrives here as `undefined`
  // rather than `null`, and an unguarded `.toString()` would throw on the very
  // first server anyone opens. Pinned by categoryModel.test.ts and by the
  // legacy-row case in categories.test.ts.
  category: c.category ? c.category.toString() : null,
  locked,
  hideWhenDenied: c.hideWhenDenied ?? true,
  // Empty for a locked stub: someone who cannot see the channel has no
  // business reading which roles can.
  overwrites: locked ? [] : shapeOverwrites(c.overwrites),
})

/**
 * Client shape for a category. Lives here beside shapeServer/shapeChannel
 * rather than in categoriesController so that serversController (getServer)
 * and categoriesController do not have to import each other — the same reason
 * shapeChannel lives here and not in channelsController.
 */
/** Wire form of an overwrite: ids as strings, bits as decimal strings. */
export const shapeOverwrites = (raw: any[] | undefined) =>
  (raw ?? []).map(o => ({
    id:    o.id.toString(),
    type:  o.type as 'role' | 'member',
    allow: String(o.allow ?? '0'),
    deny:  String(o.deny ?? '0'),
  }))

export const shapeCategory = (c: any) => ({
  id:       c._id.toString(),
  server:   c.server.toString(),
  name:     c.name,
  position: c.position,
  overwrites: shapeOverwrites(c.overwrites),
})

/**
 * Reach every connected member of a server. There is no `server:<id>` room —
 * rooms are per channel — so this fans out over the personal `user:<id>`
 * rooms the socket layer already maintains.
 */
export const emitToServer = (server: { members: unknown[] }, event: string, payload: unknown): void => {
  const io = getIO(); if (!io) return
  for (const m of server.members) io.to(`user:${m!.toString()}`).emit(event, payload)
}

/**
 * The one authorisation rule this cycle: you may act on a server if you are a
 * member of it. Responds 404/403 itself and returns null so callers can bail
 * with a single `if`.
 */
export const loadServer = async (req: Request, res: Response) => {
  const { sid } = req.params
  if (!Types.ObjectId.isValid(sid)) { res.status(404).json({ message: 'Server not found' }); return null }
  const server = await Server.findById(sid)
  if (!server) { res.status(404).json({ message: 'Server not found' }); return null }
  const me = req.user!.sub
  if (!server.members.some(m => m.toString() === me)) {
    res.status(403).json({ message: 'You are not a member of this server' }); return null
  }
  return server
}

/** Narrower check for destructive and structural actions. */
export const requireOwner = (server: any, userId: string, res: Response): boolean => {
  if (server.owner.toString() !== userId) {
    res.status(403).json({ message: 'Only the server owner can do that' })
    return false
  }
  return true
}

export const createServer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.sub
    const name = wellFormed(String(req.body.name ?? '').trim())
    if (!name || name.length > 100) { res.status(400).json({ message: 'Give the server a name' }); return }

    const server = await Server.create({ name, owner: userId, members: [userId] })
    // A new server is never an empty screen.
    await Channel.insertMany([
      { server: server._id, name: 'general', type: 'text',  position: 0 },
      { server: server._id, name: 'General', type: 'voice', position: 0 },
    ])

    // The same detail GET /servers/:sid sends. The client enters the new
    // server on this 201 without refetching, so anything missing here stays
    // missing: without `me`, the creator's own access read as unknown and
    // every permission-gated control was hidden from the person who owns the
    // server until they reloaded.
    const { body, viewable } = await serverDetailFor(server, userId)

    // The creator's own sockets have to join these rooms now. Sockets join
    // chan: rooms at connect time (chatSocket) and neither of these channels
    // existed then, so without this the person who just made the server is the
    // one member who receives nothing from it — no messages, no edits, no
    // pins — until they reload. It is the same join createChannel and
    // joinViaInvite already do; only createServer was missing it, which hid
    // the gap behind the reload every other path happens to involve.
    joinChannelRooms(userId, viewable)

    res.status(201).json(body)
  } catch (err) { next(err) }
}

export const getMyServers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const servers = await Server.find({ members: req.user!.sub }).sort({ createdAt: 1 }).lean()
    res.json({ servers: servers.map(shapeServer) })
  } catch (err) { next(err) }
}

/**
 * Discover: servers whose owner has published them.
 *
 * `isPublic: true` is the whole filter, deliberately. There is no "popular"
 * or "suggested" heuristic that could quietly surface a server the owner
 * never listed — if it is here, someone chose to put it here.
 *
 * Servers the caller is already in are excluded rather than shown as joined:
 * they are one click away in the rail, and a directory of places you have
 * already been is noise.
 */
export const getDiscoverServers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const servers = await Server
      .find({ isPublic: true, members: { $ne: req.user!.sub } })
      .sort({ createdAt: -1 })
      .limit(DISCOVER_LIMIT)
      .lean()
    res.json({ servers: servers.map(shapeServer) })
  } catch (err) { next(err) }
}

/**
 * Join a published server without an invite.
 *
 * The `isPublic: true` in the update filter is load-bearing and is NOT a
 * repeat of the read below it: checking first and writing after leaves a
 * window where an owner un-publishes between the two and the join still
 * lands. One atomic update, with the member cap in the same filter, closes
 * both races at once — the same shape invite acceptance uses.
 */
export const joinPublicServer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.sub
    const { sid } = req.params
    if (!Types.ObjectId.isValid(sid)) { res.status(404).json({ message: 'Server not found' }); return }

    const target = await Server.findOne({ _id: sid, isPublic: true }).lean()
    if (!target) { res.status(404).json({ message: 'Server not found' }); return }

    const already = target.members.some((m: any) => m.toString() === userId)
    if (!already) {
      // BEFORE the atomic update, so a ban is never reported as "full" (the
      // update's filter cannot say why it failed to match).
      if (await bans.isBanned(target._id, userId)) {
        res.status(403).json({ message: BANNED_MESSAGE }); return
      }
      const upd = await Server.updateOne(
        {
          _id: sid,
          isPublic: true,
          members: { $ne: userId },
          [`members.${MAX_SERVER_MEMBERS - 1}`]: { $exists: false },
        },
        { $addToSet: { members: userId } }
      )
      if (upd.modifiedCount !== 1) { res.status(409).json({ message: 'That server is full' }); return }
      // A ban that landed between the check above and this write.
      if (await undoJoinIfBanned(target, userId)) {
        res.status(403).json({ message: BANNED_MESSAGE }); return
      }
      // What was said before they came (or while they were gone) is not unread.
      await markRead(userId, serverBaseline(target._id.toString()))
    }

    const fresh = await Server.findById(sid)
    if (!fresh) { res.status(404).json({ message: 'Server not found' }); return }

    if (!already) {
      const joiner = await User.findById(userId)
        .select('username displayName avatar avatarCrop status statusUntil').lean()
      if (joiner) {
        emitToServer(fresh, 'server:memberJoined', {
          serverId: fresh._id.toString(),
          member: {
            id:          userId,
            username:    (joiner as any).username,
            displayName: (joiner as any).displayName,
            avatar:      (joiner as any).avatar ?? null,
            avatarCrop:  (joiner as any).avatarCrop ?? null,
            status:      effectiveStatus((joiner as any).status, userId, (joiner as any).statusUntil),
            isOwner:     false,
          },
        })
      }
    }

    // Built by serverDetailFor, like every payload a client enters a server on.
    const { body, viewable } = await serverDetailFor(fresh, userId)

    // Same reason invite acceptance does this: sockets join `chan:` rooms once,
    // at connect time, and this membership did not exist then. Without it the
    // person who just joined is the one member who receives nothing from the
    // server until they reconnect. Only the rooms of channels they may see.
    // Gated on an actual join, never on the idempotent already-a-member path
    // whose sockets are already in the rooms.
    const refused = already ? null : await enterChannelRooms(fresh, userId, viewable)
    if (refused) { res.status(403).json({ message: refused }); return }

    res.json({ ...body, joined: !already })
  } catch (err) { next(err) }
}

/**
 * A server as one member sees it: the channels they may see, every category,
 * what they may do there, and who is under a voice restriction.
 *
 * One function for every response that hands a client a server to enter —
 * GET /servers/:sid, create, invite join and Discover join — because the
 * client folds all of them in with the same `receiveDetail` and caches the
 * result. They were four copies and had drifted: the joins sent every
 * channel, private ones included, and only the GET said what the caller may
 * do, so someone who had just created or joined a server had no permissions
 * on the client until they reloaded.
 *
 * `viewable` is not sent. It is the channel rooms this member's sockets
 * belong in, for the paths that have to join them.
 */
export const serverDetailFor = async (server: any, userId: string) => {
  // Sorted the way the sidebar draws, so the client renders the order the
  // owner built without sorting anything itself.
  const [channels, categories, access] = await Promise.all([
    Channel.find({ server: server._id }).sort({ type: 1, position: 1 }).lean(),
    Category.find({ server: server._id }).sort({ position: 1 }).lean(),
    loadAccess(server, userId),
  ])

  /*
   * Filter to what this member may actually see.
   *
   * Server-side, and this is the whole point: hiding a channel in the client
   * is decoration, since the payload that drew it also contained everything
   * needed to open it. A channel denied here never reaches the browser.
   *
   * Access is loaded ONCE and the overwrite map built ONCE — resolution
   * itself is pure, so a server with fifty channels stays three queries
   * rather than fifty.
   */
  const catOverwrites = await categoryOverwriteMap(categories as never)
  const shown: ReturnType<typeof shapeChannel>[] = []
  const viewable: string[] = []
  const mine: Record<string, string> = {}
  const privateChannels: string[] = []
  for (const c of channels) {
    // A locked stub carries the name and nothing else; messages and voice
    // tokens are refused separately, so a visible lock cannot be talked through.
    const view = channelViewOf(access, c, catOverwrites)
    if (view === 'none') continue
    shown.push(shapeChannel(c, view === 'locked'))
    const id = c._id.toString()
    const outer = catOverwrites.get(c.category ? String(c.category) : '') ?? []
    const inner = parseOverwrites(c.overwrites)
    mine[id] = serializeBits(channelBits(access, outer, inner))
    if (hiddenByRules(access, outer, inner)) privateChannels.push(id)
    if (view === 'full') viewable.push(id)
  }

  return {
    viewable,
    body: {
      server:     shapeServer(server),
      channels:   shown,
      categories: categories.map(shapeCategory),
      /** Hidden from @everyone: the app marks these with a lock. */
      privateChannels,
      /*
       * What the CALLER may do here, resolved server-side.
       *
       * The client had no way to answer this before, which is why every
       * moderation row had to be either always shown or always hidden. Sending
       * the resolved answer rather than the raw material — roles, assignments,
       * positions — keeps one implementation of the resolution rules instead of
       * a second one in TypeScript that can disagree with this one.
       *
       * It gates presentation ONLY. Every endpoint re-checks, because a value
       * that arrives over the wire is a claim about what the UI should draw,
       * never a permission.
       *
       * `highestPosition` rides along because half the rules are comparisons
       * against the target's position, not flat bit tests — a moderator with
       * MuteMembers still may not touch a peer.
       */
      me: {
        isOwner:         access.isOwner,
        permissions:     serializeBits(access.base),
        highestPosition: access.highestPosition,
        /** The same, per channel shown, after the channel's and category's overwrites. */
        channels:        mine,
      },
      /*
       * Who is under a voice restriction, so the sidebar can badge them and the
       * occupant menu can render its rows as toggles. Only members actually
       * restricted appear, which is almost always none of them.
       */
      voiceRestrictions: (server.memberVoice ?? []).map((v: any) => ({
        userId: v.user.toString(), mute: !!v.mute, deafen: !!v.deafen,
      })),
    },
  }
}

/**
 * Put one member's sockets in these channels' rooms.
 *
 * For the paths that create a membership while its sockets are already
 * connected: sockets join `chan:` rooms at connect time, and this membership
 * did not exist then. A no-op for an empty list, never "every room".
 */
export const joinChannelRooms = (userId: string, channelIds: string[]): void => {
  if (channelIds.length) getIO()?.in(`user:${userId}`).socketsJoin(channelIds.map(id => `chan:${id}`))
}

/**
 * The last step of a join: into the rooms, then a look at whether the person is
 * still a member. A kick or a ban that ran since the join was written has
 * already emptied their rooms, and this would have quietly put them back, to
 * go on receiving a server they were just removed from. The others are told
 * they left once more too: this join may have announced them after the removal
 * did, which would leave someone in the member list who is not there. Returns
 * what to refuse the join with, or null when it stands.
 */
export const enterChannelRooms = async (server: any, userId: string, channelIds: string[]): Promise<string | null> => {
  joinChannelRooms(userId, channelIds)
  if (await Server.exists({ _id: server._id, members: userId })) return null
  emitToServer(server, 'server:memberLeft', { serverId: server._id.toString(), userId })
  if (channelIds.length) getIO()?.in(`user:${userId}`).socketsLeave(channelIds.map(id => `chan:${id}`))
  return await bans.isBanned(server._id, userId) ? BANNED_MESSAGE : 'You were removed from this server'
}

export const getServer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    res.json((await serverDetailFor(server, req.user!.sub)).body)
  } catch (err) { next(err) }
}

export const updateServer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'ManageServer', res)) return

    const { name, icon, iconCrop, bannerColor, description, isPublic, music } = req.body
    let musicValue: ReturnType<typeof mergeMusicSettings> | null = null
    if (music !== undefined) {
      const parsed = parseMusicSettings(music, mergeMusicSettings(server.music), capsFromEnv())
      if (!parsed.ok) { res.status(400).json({ message: parsed.reason }); return }
      musicValue = parsed.value
    }
    if (name !== undefined) {
      const n = wellFormed(String(name).trim())
      if (!n || n.length > 100) { res.status(400).json({ message: 'Give the server a name' }); return }
      server.name = n
    }
    if (icon !== undefined) {
      // Same cap and message as the group-icon update in conversationsController.
      if (icon && String(icon).length > 1_500_000) { res.status(400).json({ message: 'Image is too large' }); return }
      server.icon = icon === null ? null : String(icon)
    }
    if (bannerColor !== undefined) {
      // Same validation as the profile bannerColor in usersController: a
      // strict #rrggbb hex, lowercased, or reject with a friendly 400.
      if (bannerColor === null) server.bannerColor = null
      else if (/^#[0-9a-f]{6}$/i.test(String(bannerColor))) server.bannerColor = String(bannerColor).toLowerCase()
      else { res.status(400).json({ message: 'Banner colour must be a #rrggbb hex' }); return }
    }
    if (description !== undefined) server.description = description === null ? null : wellFormed(String(description).slice(0, 300))
    // Manage Server, checked above. Coerced rather than trusted: this one field
    // decides whether the server is visible to everyone on the instance.
    if (isPublic !== undefined) server.isPublic = Boolean(isPublic)
    if (iconCrop !== undefined) {
      const c = iconCrop
      server.iconCrop = c && typeof c === 'object'
        ? { zoom: Number(c.zoom) || 1, x: Number(c.x) || 0, y: Number(c.y) || 0 }
        : null
    }
    if (musicValue) server.music = musicValue
    await server.save()
    // Rooms that already have music are told again: the new rules change who
    // may control a channel, and which votes still count.
    if (musicValue) for (const room of applyMusicSettings(server._id.toString(), musicValue)) rebroadcastMusic(room)
    emitToServer(server, 'server:updated', { server: shapeServer(server) })
    res.json({ server: shapeServer(server) })
  } catch (err) { next(err) }
}

export const deleteServer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    /*
     * The ONE check that stays owner-only, and deliberately so.
     *
     * Every other requireOwner in this codebase became a permission check, but
     * there is no permission that should mean "destroy this server and
     * everyone's history in it". Routing it through one would hand it to
     * Administrator, which grants every bit — so an admin could delete the
     * server out from under the person who owns it. That is precisely what the
     * owner short-circuit in resolve() exists to prevent, and it would be odd
     * to defend the owner from being kicked and not from being deleted.
     */
    if (!requireOwner(server, req.user!.sub, res)) return

    // Gathered before anything is deleted: emitToServer reads the member
    // list off the document, and the room list needs the channel ids —
    // both are gone once the deletes below run.
    const channels = await Channel.find({ server: server._id }).select('_id').lean()
    const rooms = channels.map(c => `chan:${c._id.toString()}`)

    // Running calls end first, while the channels still say where they are and
    // members' apps still have the server to leave from.
    await emptyVoiceChannels(server._id.toString(), channels.map(c => c._id.toString()))

    // There was no event at all for this, so a member's client had no way
    // to make the server disappear from their rail. Must fire before the
    // documents are removed, for the same reason the room list above is
    // gathered early.
    emitToServer(server, 'server:deleted', { serverId: server._id.toString() })

    // Evict every member's sockets from this server's channel rooms — the
    // analogue of the removeMember eviction below, but for all members at
    // once since the whole server is going away. Without this, chan: traffic
    // (there is none left to emit, but the rooms themselves persist on the
    // socket) would otherwise linger until each socket happens to reconnect.
    // One call across every member room, mirroring createChannel's join.
    // Guarded on a non-empty member list too: Socket.IO treats io.in([]) as
    // "every connected socket", not "nobody" — an empty array here would
    // silently evict every connected user from these rooms. Unreachable
    // today (the owner can never leave, so a server's member list can't be
    // emptied), but structurally safe rather than incidentally safe.
    if (rooms.length && server.members.length) {
      const io = getIO()
      if (io) io.in(server.members.map(m => `user:${m.toString()}`)).socketsLeave(rooms)
    }

    // Channel history, by channel id: voiceChannelId is the indexed key, and
    // the ids were gathered above, before the channels were deleted.
    await MusicHistory.deleteMany({ voiceChannelId: { $in: channels.map(c => c._id) } })
    await Channel.deleteMany({ server: server._id })
    // Categories have nothing to outlive once the channels they grouped are
    // gone, and nothing else ever reads them — same reasoning as the invite
    // sweep below, which exists so nothing is left pointing at a server that
    // no longer exists.
    await Category.deleteMany({ server: server._id })
    // Invites with expiresAt: null are skipped by the TTL index and would
    // otherwise outlive the server they point at.
    await ServerInvite.deleteMany({ server: server._id })
    await ServerBan.deleteMany({ server: server._id })
    // Same sweep, and the one with the sharpest edge: a VoiceServer row holds
    // an ENCRYPTED API SECRET. Left behind it is unreachable — nothing lists
    // rows except through their server — so it would sit in the database
    // indefinitely, belonging to nobody, with no UI that could ever delete it.
    await VoiceServer.deleteMany({ server: server._id })
    await server.deleteOne()
    res.json({ ok: true })
  } catch (err) { next(err) }
}

export const getServerMembers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const users = await User.find({ _id: { $in: server.members } })
      .select('username displayName discriminator avatar avatarCrop status statusUntil').lean()

    /*
     * Each member's highest role position, for the client's presentation gates.
     *
     * Built from ONE roles query and the memberRoles side-car rather than
     * calling loadAccess per member: that helper hits the database twice each
     * time, so a hundred-member server would open two hundred round trips to
     * render a list.
     *
     * -1 for someone holding nothing, matching ServerAccess.highestPosition —
     * @everyone sits at 0 and the comparisons are strictly greater-than, so a
     * member with no roles must not come out equal to the role everybody has.
     */
    const roles = await Role.find({ server: server._id }).select('position').lean()
    const positionOf = new Map(roles.map(r => [r._id.toString(), r.position]))
    const highestOf = new Map<string, number>()
    /*
     * Which roles each member holds — what the Roles page lists under Members.
     *
     * Filtered through `positionOf`, i.e. to roles that still EXIST. Deleting a
     * role does not rewrite every member's side-car entry, so a stored id can
     * outlive its role; sending it would put a phantom into the client that no
     * role row could ever explain.
     */
    const rolesOf = new Map<string, string[]>()
    for (const entry of (server.memberRoles ?? []) as any[]) {
      const live = (entry.roles ?? [])
        .map((r: any) => r.toString())
        .filter((id: string) => positionOf.has(id))
      rolesOf.set(entry.user.toString(), live)
      const held = live.map((id: string) => positionOf.get(id)!)
      if (held.length) highestOf.set(entry.user.toString(), Math.max(...held))
    }

    res.json({
      members: users.map((u: any) => ({
        id:          u._id.toString(),
        username:    u.username,
        displayName: u.displayName,
        avatar:      u.avatar ?? null,
        avatarCrop:  u.avatarCrop ?? null,
        // Computed, never the stored column — that column is only ever the
        // user's chosen status, not whether they are reachable.
        status:      effectiveStatus(u.status, u._id.toString(), u.statusUntil),
        isOwner:     server.owner.toString() === u._id.toString(),
        highestPosition: highestOf.get(u._id.toString()) ?? -1,
        roles:       rolesOf.get(u._id.toString()) ?? [],
      })),
    })
  } catch (err) { next(err) }
}

/**
 * Take one person out of a server: kick, leave and ban all end here, so the
 * three cannot drift apart. Authorisation is the caller's job; this only
 * does the removal. `server` is the document loaded BEFORE the removal —
 * the departure is announced to its member list, which still holds the
 * person, so their own client hears it too.
 *
 * `because` is given for a kick and a ban, and only then does the server tell
 * the person (serverNotices.ts): a leave needs no telling, and an undone join
 * was already answered with the reason. It is told only when they were really
 * a member, so a ban of a stranger sends that stranger nothing.
 *
 * Returns true when a member was actually removed.
 */
export const removeFromServer = async (
  server: any, targetId: string,
  because?: { kind: 'kick' | 'ban'; byId: string; reason: string | null },
): Promise<boolean> => {
  // Atomic $pull, not read/filter/save: a plain save() would emit a full
  // $set of the array, and versionKey: false means there is no optimistic-
  // concurrency backstop — a kick racing a concurrent join could silently
  // drop the joiner. $pull removes exactly the one id, however the
  // document has changed underneath since it was loaded.
  // The filter includes `members: targetId`, not just `_id`, so a target
  // that isn't in the array fails to match the DOCUMENT at all — not just
  // the array element. That distinction matters because the schema has
  // `timestamps: true`: with a filter of only `{ _id }`, Mongoose bumps
  // `updatedAt` on every call regardless of whether $pull found anything,
  // which makes modifiedCount read 1 even on a genuine no-op. Folding the
  // membership check into the filter (the same trick joinViaInvite uses
  // for its `$ne` condition) means a non-match skips the write entirely,
  // so modifiedCount stays a trustworthy signal.
  // All THREE arrays in ONE $pull, which is what makes the side-cars safe.
  // Membership, roles and voice restrictions are stored separately, so the
  // obvious risk is a leaver whose rows survive them — orphans that silently
  // hand the roles back, or re-impose a server mute, if that account ever
  // rejoins. A single atomic update has no window in which one succeeded and
  // another did not. Joining needs no counterpart: a member with no entry in
  // either side-car holds no roles and is under no restriction, which is
  // exactly true of someone who just arrived.
  const upd = await Server.updateOne(
    { _id: server._id, members: targetId },
    { $pull: { members: targetId, memberRoles: { user: targetId }, memberVoice: { user: targetId } } }
  )
  const removed = upd.modifiedCount === 1
  // Only announce a departure when the $pull actually removed someone — a
  // target who was never a member, or one a racing request already
  // removed, is a no-op and must not tell every client someone left. The
  // HTTP response stays the idempotent-DELETE `{ ok: true }` either way.
  if (removed) {
    // First, so the message is already there when the server leaves their list.
    if (because) await tellFromServer(server, targetId, because)
    const left = { serverId: server._id.toString(), userId: targetId }
    emitToServer(server, 'server:memberLeft', left)
    // `server` was read before the removal, and maybe before a join that was
    // under way: then it does not list them, and only they would not hear.
    if (!server.members.some((m: any) => m.toString() === targetId)) {
      getIO()?.to(`user:${targetId}`).emit('server:memberLeft', left)
    }
    // REST is already 403'd for this user going forward, but their sockets
    // joined chan: rooms at connect time and nothing evicted them — live
    // channel traffic kept reaching them for the rest of the socket's
    // life. Mirrors deleteChannel's socketsLeave, scoped to this one user
    // across every channel of this server, in a single call.
    const channels = await Channel.find({ server: server._id }).select('_id').lean()
    const rooms = channels.map(c => `chan:${c._id.toString()}`)
    if (rooms.length) getIO()?.in(`user:${targetId}`).socketsLeave(rooms)
  }

  /*
   * A voice call outlives a membership unless it is ended here: the LiveKit
   * session and the seat in the server's voice occupancy would otherwise
   * carry on until the person pressed leave, and a banned person would sit in
   * the channel they were just banned from. Same steps as disconnectMember.
   * Not gated on `removed` — a ban of someone a racing request already
   * removed must still end their call. Only a call in THIS server is touched;
   * the channel's server is checked, so someone kicked here keeps a call in
   * another server.
   *
   * Best effort after the removal: the membership is already gone and the
   * caller must still answer success, so a failure here is logged, not thrown.
   */
  try {
    const room = voiceRoomOfUser(targetId)
    if (room) {
      const channelId = room.slice(6)
      const channel = await Channel.findById(channelId).select('server voiceServer').lean()
      if (channel && channel.server.toString() === server._id.toString()) {
        const voice = await resolveForChannel(channel.server, channel.voiceServer ?? null)
        if (voice) await evictFromVoice(voice, room, targetId)
        // Dropped locally whatever the media server said, as disconnectMember
        // does: a stale occupancy list is the more visible wrong.
        dropFromCall(room, targetId)
        emitToServer(server, 'voice:disconnected', {
          serverId: server._id.toString(), userId: targetId, channelId,
        })
      }
    }
  } catch (err) {
    console.error('[servers] ending the call of a removed member failed', err)
  }
  return removed
}

/** What every join refused for a ban answers. One string, so the client can match it. */
export const BANNED_MESSAGE = 'You are banned from this server'

/**
 * The second ban check of a join, run right after the write that added the
 * person. The first check (before the write) cannot see a ban that lands
 * between it and the write, and the write itself is one atomic update on the
 * Server document that cannot see the separate ban collection. Reading again
 * afterwards closes the gap: a ban that exists by now undoes the join through
 * the same removal a kick uses. Returns true when it undid one, in which case
 * the caller answers 403 instead of success.
 */
export const undoJoinIfBanned = async (server: any, userId: string): Promise<boolean> => {
  if (!await bans.isBanned(server._id, userId)) return false
  await removeFromServer(server, userId)
  return true
}

/**
 * Kick when someone else, leave when yourself. The owner may do neither. A kick
 * may carry `{ reason }`, which is shown to the person kicked; a leave ignores it.
 */
export const removeMember = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    const me = req.user!.sub
    const target = req.params.uid
    const isSelf = target === me

    if (target === server.owner.toString()) {
      res.status(400).json({ message: 'The owner cannot leave their own server' }); return
    }
    /*
     * Kicking is the one check that is not a flat permission.
     *
     * KickMembers alone is not enough — a moderator must also outrank the
     * person they are removing, or two peers can remove each other and the tie
     * goes to whoever clicks first. canActOnMember applies both, and refuses
     * the owner outright before either: an administrator holds every bit, so
     * only an explicit ownership test stops one kicking the person whose
     * server it is. (The owner is already rejected above with a clearer 400;
     * this is the second lock on the same door.)
     *
     * Leaving is always allowed — isSelf skips all of it.
     */
    if (!isSelf) {
      if (!Types.ObjectId.isValid(target)) { res.json({ ok: true }); return }
      const actor = await loadAccess(server, me)
      const victim = await loadAccess(server, target)
      const allowed = canActOnMember(
        { isOwner: actor.isOwner, highestPosition: actor.highestPosition, bits: actor.base },
        { isOwner: victim.isOwner, highestPosition: victim.highestPosition },
        'KickMembers',
      )
      if (!allowed) {
        res.status(403).json({ message: 'You cannot remove that member' }); return
      }
    }
    const given = isSelf ? { reason: null } : readReason(req.body?.reason)
    if ('error' in given) { res.status(400).json({ message: given.error }); return }

    // Guard against malformed ids that Mongoose would try to cast, throwing
    // a CastError. This keeps the endpoint idempotent: a non-castable id
    // matches nothing and succeeds with 200 OK.
    if (!Types.ObjectId.isValid(target)) { res.json({ ok: true }); return }

    await removeFromServer(server, target, isSelf ? undefined : { kind: 'kick', byId: me, reason: given.reason })
    res.json({ ok: true })
  } catch (err) { next(err) }
}
