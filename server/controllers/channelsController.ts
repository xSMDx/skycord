import type { Request, Response, NextFunction } from 'express'
import { Types } from 'mongoose'
import { MusicHistory } from '../models/MusicHistory'
import { Channel, MAX_SLOWMODE, MAX_USER_LIMIT, MIN_BITRATE, MAX_BITRATE } from '../models/Channel'
import { VoiceServer } from '../models/VoiceServer'
import { findInstanceVoiceServer, isInstanceVoiceId } from '../config/instanceVoice'
import { Category } from '../models/Category'
import { loadServer, requireOwner, shapeChannel, emitToServer } from './serversController'
import { Message } from '../models/Message'
import { User } from '../models/User'
import { resolveMessages, toReplyPreview } from './messagesController'
import { createWithAttachments, hasKeys, wireAttachments } from '../services/attachments'
import { getIO, rememberChannelServer, forgetChannelServer } from '../sockets/chatSocket'
import { emptyVoiceChannels } from '../sockets/callAccess'
import {
  loadAccess, channelBits, has, requirePerm, requireBits, validateOverwrites,
  overwritesKey, STALE_OVERWRITES, hiddenByRules,
} from '../utils/access'
import { parseOverwrites, serializeBits, PERMISSIONS, type StoredOverwrite } from '../permissions'
import { emitChannelEvent, refreshChannelAccess } from '../sockets/visibility'
import { loadHistoryWindow, type HistoryQuery } from '../utils/historyWindow'
import { wellFormed } from '../utils/wellFormed'
import { keyedLock } from '../utils/keyedLock'
import { roleMentionNames } from '../utils/searchFields'
import { resolveRoleMentions } from '../utils/roleMentions'

/**
 * Serializes callbacks per server id, within this process only. Guards every
 * check-then-act sequence in this file and in categoriesController.ts that
 * reads something about a server's channels/categories and then writes based
 * on what it read:
 *  - `deleteChannel`'s last-text-channel count-then-delete, against two
 *    concurrent deletes both reading the same count before either writes.
 *  - `createChannel` and `updateChannel`'s category resolution: both resolve
 *    a category id to prove it exists on this server, then persist that id
 *    on a channel. Locked against `deleteCategory`, whose reparent-then-delete
 *    could otherwise slip in between the resolve and the persist and leave
 *    the channel pointing at a category that no longer exists.
 *  - `createCategory`'s MAX_CATEGORIES count and highest-position read, both
 *    check-then-act against concurrent creates the same way.
 *  - `deleteCategory`'s reparent-then-delete itself, so it can't interleave
 *    with any of the above.
 *
 * Exported so categoriesController.ts can take the same per-server lock
 * rather than a second, uncoordinated one — two independent locks would not
 * serialize against each other and would defeat the point.
 *
 * PER-PROCESS ONLY: the lock lives in one Node process's memory and
 * coordinates nothing beyond it. It is enough today because the API runs as
 * a single pm2 process and Mongo here is a standalone instance (no replica
 * set, so no multi-document transactions are available). If the API is ever
 * run as more than one instance, this guard stops being sufficient — the
 * invariant would need a distributed lock (e.g. Redis) or a replica-set
 * transaction to close the same race across processes.
 */
export const withServerLock = keyedLock()

/**
 * Resolve a channel, prove it belongs to the server in the path, and decide
 * whether the caller may see it at all.
 *
 * The server check is not incidental: without it a member of any server could
 * address a channel in any other by id.
 *
 * The single gate for every channel operation — fetching messages, sending
 * one, editing and deleting all pass through here — so ViewChannels is
 * enforced once rather than remembered at four call sites.
 *
 * A denied channel answers **404, not 403**. 403 confirms the channel exists,
 * which for a private channel leaks the very thing it was made private to
 * hide: that there is a #incidents in this server at all. The same reason the
 * id-not-found and wrong-server branches above already answer 404.
 *
 * The resolved bitfield is returned so callers can ask further questions —
 * SendMessages, Connect — without re-running the queries.
 */
export const loadChannel = async (req: Request, res: Response) => {
  const server = await loadServer(req, res)
  if (!server) return null
  const { cid } = req.params
  if (!Types.ObjectId.isValid(cid)) { res.status(404).json({ message: 'Channel not found' }); return null }
  const channel = await Channel.findById(cid)
  if (!channel || channel.server.toString() !== server._id.toString()) {
    res.status(404).json({ message: 'Channel not found' }); return null
  }

  const access = await loadAccess(server, req.user!.sub)
  const category = channel.category ? await Category.findById(channel.category) : null
  const bits = channelBits(
    access,
    parseOverwrites(category?.overwrites),
    parseOverwrites(channel.overwrites),
  )
  if (!has(bits, 'ViewChannels')) {
    res.status(404).json({ message: 'Channel not found' }); return null
  }

  return { server, channel, access, bits }
}

/**
 * Turn a `category` from a request body into something storable.
 *
 * Returns the ObjectId when the value names a category of THIS server, `null`
 * for explicitly uncategorised, and `false` for anything else — a malformed
 * id, an id that resolves to nothing, and (the case that matters) an id that
 * resolves to a category belonging to a DIFFERENT server. That last one has to
 * be refused rather than silently stored: a channel filed under a category
 * that its own server does not render, and that the other server has no
 * channel of, disappears from both sidebars with nothing to click to get it
 * back.
 *
 * `false` rather than a thrown error so the callers stay in the same
 * validate-then-respond shape as the name check beside them.
 */
const resolveCategory = async (
  raw: unknown, serverId: Types.ObjectId
): Promise<Types.ObjectId | null | false> => {
  // `null` is the one spelling of "uncategorised" — the same value the
  // channel document itself stores. An empty string is deliberately NOT a
  // second spelling: it falls through to the ObjectId.isValid check below,
  // fails it, and comes back `false` (a 400) like any other malformed id. In
  // a JSON API a client sending `''` almost always means "I forgot to set
  // this" or "I have a stale/empty selection", not "explicitly none" — and
  // treating it as valid would hide that bug behind a silent success.
  if (raw === null) return null
  if (typeof raw !== 'string' || !Types.ObjectId.isValid(raw)) return false
  const category = await Category.findById(raw).select('server').lean()
  if (!category || category.server.toString() !== serverId.toString()) return false
  return category._id
}

const CATEGORY_REJECTED = 'That category does not belong to this server'

/**
 * What makes a new channel private: @everyone loses View Channels (and Connect
 * in a voice channel, the same bits the Permissions tab calls private), and the
 * creator is let in by name if that would shut them out too. Nothing at all
 * when the category already hides it, so the roles the category lets in keep it.
 */
const privateOverwrites = async (
  server: any, userId: string, type: 'text' | 'voice', categoryRules: StoredOverwrite[],
) => {
  const access = await loadAccess(server, userId)
  const outer = parseOverwrites(categoryRules)
  if (hiddenByRules(access, outer, [])) return []
  const lock = type === 'voice' ? PERMISSIONS.ViewChannels | PERMISSIONS.Connect : PERMISSIONS.ViewChannels
  const rows: { id: Types.ObjectId; type: 'role' | 'member'; allow: string; deny: string }[] =
    [{ id: new Types.ObjectId(access.everyoneRoleId), type: 'role', allow: '0', deny: serializeBits(lock) }]
  if (!has(channelBits(access, outer, parseOverwrites(rows)), 'ViewChannels')) {
    // Only what they hold in this category: letting themselves in adds nothing.
    const mine = lock & channelBits(access, outer, [])
    if (mine) rows.push({ id: new Types.ObjectId(userId), type: 'member', allow: serializeBits(mine), deny: '0' })
  }
  return rows
}

export const createChannel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const server = await loadServer(req, res); if (!server) return
    if (!await requirePerm(server, req.user!.sub, 'ManageChannels', res)) return
    // Starting a channel private decides who may see it, which is Manage Roles
    // wherever else it is done.
    const wantsPrivate = req.body.private === true
    if (wantsPrivate && !await requirePerm(server, req.user!.sub, 'ManageRoles', res)) return

    const name = wellFormed(String(req.body.name ?? '').trim())
    const type = req.body.type === 'voice' ? 'voice' : req.body.type === 'text' ? 'text' : null
    if (!name || name.length > 100) { res.status(400).json({ message: 'Give the channel a name' }); return }
    if (!type) { res.status(400).json({ message: 'A channel is either text or voice' }); return }

    // Resolving the category and persisting it on the new channel must be
    // atomic with respect to deleteCategory's reparent-then-delete — without
    // the lock, resolveCategory can read a category that still exists, then
    // deleteCategory can reparent + remove it, then Channel.create would
    // still store the now-dead id, stranding a dangling reference. The
    // highest-position read a few lines down rides along in the same
    // critical section; that also happens to close a pre-existing (and
    // separately harmless, writeLimit-bounded) duplicate-position race
    // between two concurrent creates, at no extra cost.
    const serverId = server._id.toString()
    const result = await withServerLock(serverId, async () => {
      // Absent means uncategorised, the same thing an explicit null means —
      // a channel created before there was anywhere to put it.
      const category = await resolveCategory(req.body.category ?? null, server._id)
      if (category === false) return { error: CATEGORY_REJECTED } as const

      // Appended to the end of its own type group.
      const last = await Channel.find({ server: server._id, type }).sort({ position: -1 }).limit(1).lean()
      const position = last.length ? last[0].position + 1 : 0

      const parent = category ? await Category.findById(category).select('overwrites').lean() : null
      const categoryRules = (parent?.overwrites ?? []) as unknown as StoredOverwrite[]
      const overwrites = wantsPrivate
        ? await privateOverwrites(server, req.user!.sub, type, categoryRules) : []

      const channel = await Channel.create({ server: server._id, name, type, position, category, overwrites })
      return { channel, ruled: overwrites.length > 0 || categoryRules.length > 0 } as const
    })
    if ('error' in result) { res.status(400).json({ message: result.error }); return }

    const channel = result.channel
    const shaped = shapeChannel(channel)

    // Remember which server it belongs to before anyone can be in it: the
    // map is filled at connect time from the channels that existed then, and
    // this one did not. Without it the first call:state for this channel
    // would arrive with no serverId and the rail could not attribute it.
    rememberChannelServer(channel._id.toString(), server._id.toString())

    // Announced member by member, to those who may see it. A channel created
    // inside a private category is as private as the category, and
    // announcing it to the whole server put its name in every sidebar.
    await emitChannelEvent(server._id, 'channel:created', channel)

    // Members with the app open must also start RECEIVING the new channel,
    // not merely see it appear: their sockets joined rooms at connect time,
    // and this channel did not exist then. Only those who may see it.
    // The app holds what each person may do per channel. With no rules of its
    // own or its category's, the server-wide answer it falls back on is right;
    // with some, only a refetch can tell it.
    await refreshChannelAccess(server._id, { announce: result.ruled })
    res.status(201).json({ channel: shaped })
  } catch (err) { next(err) }
}

export const updateChannel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const found = await loadChannel(req, res); if (!found) return

    // Per-field, in the shape updateServer already uses, so a channel can be
    // moved between categories without also being renamed. A body that names
    // neither field is still the 400 it has always been: the endpoint asks for
    // something to change, and "nothing" is a client bug, not a no-op worth a
    // 200 and a broadcast.
    const wantsName     = req.body.name !== undefined
    const wantsCategory = req.body.category !== undefined
    const wantsPerms    = req.body.overwrites !== undefined || req.body.hideWhenDenied !== undefined
    // The Overview form submits whichever fields it shows, so the "nothing to
    // change" guard has to count these too or saving only a topic 400s.
    const OVERVIEW = ['topic', 'slowmode', 'userLimit', 'bitrate', 'voiceServer'] as const
    const wantsOverview = OVERVIEW.some(k => req.body[k] !== undefined)
    if (!wantsName && !wantsCategory && !wantsOverview && !wantsPerms) {
      res.status(400).json({ message: 'Give the channel a name' }); return
    }

    /*
     * Two different powers, checked against what the body actually changes.
     *
     * Manage Channels covers the name, the category and the overview fields.
     * Manage Roles covers who may see the channel. Demanding both for a
     * permissions-only edit — which is what an unconditional Manage Channels
     * gate did — would mean nobody could be trusted with the Permissions tab
     * without also being handed the ability to rename and delete the channel.
     */
    if (wantsName || wantsCategory || wantsOverview) {
      if (!requireBits(found.bits, 'ManageChannels', res)) return
    }

    /*
     * Permission edits need Manage Roles, not Manage Channels.
     *
     * Renaming a channel and deciding who may see it are different powers.
     * Someone trusted to tidy the channel list is not thereby trusted to
     * unlock #incidents, and the reference splits them the same way.
     */
    let overwrites: Awaited<ReturnType<typeof validateOverwrites>> = null
    // The list this save was judged against — it must still be the stored one
    // when the write happens (see overwritesKey).
    let judged = ''
    if (wantsPerms) {
      if (!requireBits(found.bits, 'ManageRoles', res)) return
      if (req.body.overwrites !== undefined) {
        judged = overwritesKey(found.channel.overwrites as never)
        overwrites = await validateOverwrites(
          req.body.overwrites, found.server, found.access, res, found.channel.overwrites as never,
        )
        if (!overwrites) return
      }
    }

    // Validate everything before writing anything: a blank name arriving
    // alongside a valid category must not leave the category moved.
    let name: string | undefined
    if (wantsName) {
      name = wellFormed(String(req.body.name ?? '').trim())
      if (!name || name.length > 100) { res.status(400).json({ message: 'Give the channel a name' }); return }
    }

    /**
     * Overview fields, clamped rather than rejected.
     *
     * A slider that cannot produce an out-of-range value has no legitimate way
     * to send one, so a 400 here would only ever answer a malformed client or a
     * hand-rolled request — and silently pinning to the nearest legal value is
     * the friendlier outcome for both. Names and categories still 400, because
     * an empty name is a real thing a user can type.
     *
     * Validated as a block before anything is written, for the reason the
     * comment above already gives: a bad bitrate must not leave a topic saved.
     */
    const clamp = (v: unknown, lo: number, hi: number, fallback: number) => {
      const n = Number(v)
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback
    }
    const overview: Partial<Record<typeof OVERVIEW[number], unknown>> = {}
    if (req.body.topic !== undefined) {
      // Empty string clears it. Stored as null so "no topic" is one value
      // rather than two the header would have to test for separately.
      const t = req.body.topic === null ? null : wellFormed(String(req.body.topic).slice(0, 1024).trim())
      overview.topic = t ? t : null
    }
    if (req.body.slowmode  !== undefined) overview.slowmode  = clamp(req.body.slowmode,  0, MAX_SLOWMODE,   0)
    if (req.body.userLimit !== undefined) overview.userLimit = clamp(req.body.userLimit, 0, MAX_USER_LIMIT, 0)
    if (req.body.bitrate   !== undefined) overview.bitrate   = clamp(req.body.bitrate,   MIN_BITRATE, MAX_BITRATE, 64)
    if (req.body.voiceServer !== undefined) {
      const raw = req.body.voiceServer
      // null clears it back to "follow the server default". Anything that is
      // not a real entry of THIS server is refused rather than stored: a
      // channel pointing at another guild's media server would be resolved
      // away at call time anyway, so storing it only creates a setting that
      // silently does nothing.
      if (raw === null || raw === '') {
        overview.voiceServer = null
      } else if (isInstanceVoiceId(raw)) {
        // Offered to every guild by whoever runs the instance, so there is no
        // ownership to check — only that it still exists in the file.
        if (!findInstanceVoiceServer(raw)) {
          res.status(400).json({ message: 'This instance does not offer that voice server' }); return
        }
        overview.voiceServer = raw
      } else if (typeof raw === 'string' && Types.ObjectId.isValid(raw)) {
        const owned = await VoiceServer.exists({ _id: raw, server: found.server._id })
        if (!owned) { res.status(400).json({ message: 'That voice server does not belong to this server' }); return }
        overview.voiceServer = raw
      } else {
        res.status(400).json({ message: 'That voice server does not belong to this server' }); return
      }
    }
    // This save() moves the channel into a category (or out of one); it has
    // the same race as createChannel against deleteCategory's
    // reparent-then-delete — resolve-then-persist has to be atomic with that,
    // or the save can land after a concurrent delete and store a dead
    // category id. Locked with the same per-server mutex only when a category
    // is actually being touched; a name-only rename never reads or writes
    // `category`, so it has nothing to race and no need to queue behind it.
    const applyUpdate = async (): Promise<{ error: string; status?: number } | { ok: true }> => {
      if (overwrites !== null) {
        const now = await Channel.findOne({ _id: found.channel._id, server: found.server._id })
          .select('overwrites').lean()
        if (!now) return { error: 'Channel not found', status: 404 }
        if (overwritesKey(now.overwrites as never) !== judged) return { error: STALE_OVERWRITES, status: 409 }
      }
      let category: Types.ObjectId | null | undefined
      if (wantsCategory) {
        const resolved = await resolveCategory(req.body.category, found.server._id)
        if (resolved === false) return { error: CATEGORY_REJECTED }
        category = resolved
      }

      if (name !== undefined) found.channel.name = name
      if (category !== undefined) found.channel.category = category
      // Applied here, inside the same save, so a channel move and a settings
      // change submitted together are one write rather than two.
      Object.assign(found.channel, overview)
      if (overwrites !== null) found.channel.overwrites = overwrites
      if (req.body.hideWhenDenied !== undefined) {
        found.channel.hideWhenDenied = !!req.body.hideWhenDenied
      }
      await found.channel.save()
      return { ok: true }
    }

    // Locked for a permission save too: every permission list is written under
    // this lock, so the stored-list check inside applyUpdate and the write
    // after it cannot be split by another save.
    const result = wantsCategory || overwrites !== null
      ? await withServerLock(found.server._id.toString(), applyUpdate)
      : await applyUpdate()
    if ('error' in result) { res.status(result.status ?? 400).json({ message: result.error }); return }

    await emitChannelEvent(found.server._id, 'channel:updated', found.channel)
    // Who may see this channel can just have changed — its own overwrites, or
    // the category whose overwrites it now inherits. Rooms follow, and every
    // member is told to refetch, so a sidebar drops it or gains it.
    if (wantsPerms || wantsCategory) await refreshChannelAccess(found.server._id)
    res.json({ channel: shapeChannel(found.channel) })
  } catch (err) { next(err) }
}

export const deleteChannel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const found = await loadChannel(req, res); if (!found) return
    // Channel-scoped, not server-scoped: an overwrite can grant Manage
    // Channels for this channel alone.
    if (!requireBits(found.bits, 'ManageChannels', res)) return

    const serverId = found.server._id.toString()
    await withServerLock(serverId, async () => {
      // A server always has somewhere to talk.
      if (found.channel.type === 'text') {
        const texts = await Channel.countDocuments({ server: found.server._id, type: 'text' })
        if (texts <= 1) {
          res.status(400).json({ message: 'You cannot delete the last text channel' }); return
        }
      }
      const channelId = found.channel._id.toString()
      // Before the delete: the channel says which media server its call is on.
      if (found.channel.type === 'voice') await emptyVoiceChannels(serverId, [channelId])
      await found.channel.deleteOne()
      // Messages are addressed by conversationId, which for a channel IS the
      // channel id — so once the channel is gone nothing can ever reach them
      // again. Left behind they were unreachable AND permanent, growing the
      // collection by every message of every channel anyone ever deleted.
      // deleteServer already cascades this way; only deleteChannel did not.
      await Message.deleteMany({ conversationId: channelId, kind: 'channel' })
      // What played in a deleted voice channel is listening data nobody can
      // reach again (the history route 404s a missing channel), so it goes
      // with the channel. Harmless for a text channel: nothing matches.
      await MusicHistory.deleteOne({ voiceChannelId: found.channel._id })
      emitToServer(found.server, 'channel:deleted', {
        serverId: found.server._id.toString(), channelId,
      })
      getIO()?.in(`chan:${channelId}`).socketsLeave(`chan:${channelId}`)
      // Nothing can reach this id again, so drop it rather than growing the
      // map by one entry per channel anyone ever deletes.
      forgetChannelServer(channelId)
      res.json({ ok: true })
    })
  } catch (err) { next(err) }
}

/**
 * Oldest-first, resolved so author data is live rather than the frozen
 * snapshot. Paginated with the same contract as getDMMessages
 * (messagesController.ts): `limit` defaults to 50 and caps at 100, `before`
 * filters to messages older than that timestamp. Without a cap this loaded
 * an entire channel's history in one query, and resolveMessages then ran an
 * unbounded $in across every reply target in that history.
 */
export const getChannelMessages = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const found = await loadChannel(req, res); if (!found) return

    /*
     * Read Message History.
     *
     * An empty list rather than a 403, because that IS the permission: the copy
     * says "a channel looks empty until somebody posts again", and that is only
     * true if the channel still opens. Refusing the request would make it
     * indistinguishable from a broken one, and would take away the composer of
     * somebody who can still perfectly well send.
     *
     * Live messages arriving over the socket are a separate path and are not
     * suppressed — which is exactly the promised behaviour: nothing before you
     * arrived, everything after.
     */
    if (!has(found.bits, 'ReadMessageHistory')) {
      res.json({ messages: [], hasOlder: false, hasNewer: false }); return
    }

    const channelId = found.channel._id.toString()
    const win = await loadHistoryWindow({ conversationId: channelId }, req.query as HistoryQuery)
    if (!win.ok) { res.status(win.status).json({ message: win.message }); return }
    const resolved = await resolveMessages(win.messages, channelId)
    res.json({ messages: resolved, hasOlder: win.hasOlder, hasNewer: win.hasNewer })
  } catch (err) { next(err) }
}

export const sendChannelMessage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const found = await loadChannel(req, res); if (!found) return
    const userId = req.user!.sub

    // A voice channel is one thing. Text-in-voice is deliberately out of scope.
    if (found.channel.type !== 'text') {
      res.status(400).json({ message: 'You cannot post messages in a voice channel' }); return
    }

    // 403 here, not 404: loadChannel already proved they may SEE the channel,
    // so its existence is not a secret from them. A read-only channel should
    // say it is read-only rather than pretend to have vanished.
    if (!has(found.bits, 'SendMessages')) {
      res.status(403).json({ message: 'You cannot send messages in this channel' }); return
    }

    const { content, replyToIds, attachments: keys } = req.body as { content?: string; replyToIds?: string[]; attachments?: unknown }
    if (!content?.trim() && !hasKeys(keys)) { res.status(400).json({ message: 'Content required' }); return }

    // Before slowmode and before anything is claimed, so a refusal costs the
    // member nothing: their uploads stay theirs to send somewhere else.
    if (hasKeys(keys) && !has(found.bits, 'AttachFiles')) {
      res.status(403).json({ message: 'You can’t attach files in this channel.' }); return
    }

    /**
     * Slowmode.
     *
     * Enforced HERE and only here: this is the single path by which a channel
     * message is created (the socket paths in chatSocket.ts create DM, group
     * and call-system messages, never channel ones), so there is no second
     * door to hold shut. If a socket send is ever added for channels, this
     * check has to move somewhere both can reach.
     *
     * The owner is exempt, and so is anybody who may manage messages here: the
     * app shows them "Slowmode Immune". Slowmode exists so one person cannot
     * flood a room, and they are the people who keep it.
     *
     * Measured from the last message that person actually landed, not from a
     * timer the client keeps — a refresh, a second tab, or a script would all
     * reset a client-side clock, and none of them can move a stored timestamp.
     */
    const slowmode = found.channel.slowmode ?? 0
    const exempt = found.server.owner.toString() === userId || has(found.bits, 'ManageMessages')
    if (slowmode > 0 && !exempt) {
      const last = await Message
        .findOne({ conversationId: found.channel._id.toString(), authorId: userId })
        .sort({ createdAt: -1 }).select('createdAt').lean()
      if (last) {
        const elapsed = (Date.now() - new Date(last.createdAt).getTime()) / 1000
        const remaining = Math.ceil(slowmode - elapsed)
        if (remaining > 0) {
          // 429 rather than 403: this is "not yet", not "not allowed", and the
          // client shows a countdown rather than an error. retryAfter is the
          // authority for that countdown — a client clock can drift or be
          // reloaded, and this number cannot.
          res.status(429).json({ message: `Slowmode is on — wait ${remaining}s`, retryAfter: remaining })
          return
        }
      }
    }

    // Name and avatar come from the User document, never the request body —
    // accepting them from the client is how an author-spoofing hole was opened
    // on the other send paths.
    const sender = await User.findById(userId)
      .select('avatar avatarCrop displayName username').lean()

    const ids = Array.isArray(replyToIds) ? replyToIds : []
    // Scoped to this channel: without the conversationId filter, a caller could
    // name a message id from someone else's DM or an unrelated group/channel and
    // have its authorName + a content snippet echoed into this channel's
    // replyTo preview for every member to see. An id that resolves but belongs
    // to a different conversation is treated the same as an id that resolves to
    // nothing at all — silently dropped, never leaked.
    const targets = ids.length
      ? await Message.find({ _id: { $in: ids }, conversationId: found.channel._id.toString() })
          .select('authorName content attachments').lean()
      : []
    const byId = new Map(targets.map(t => [t._id.toString(), t]))
    const replyTo = ids
      .map(id => byId.get(id))
      .filter((t): t is NonNullable<typeof t> => !!t)
      .map(toReplyPreview)

    const channelId = found.channel._id.toString()
    /*
     * Whether this `@everyone` is a real mention, decided once, here.
     *
     * The text is left exactly as typed — stripping it would edit somebody's
     * words to enforce a permission, which is a worse trade than letting the
     * word appear without lighting up the channel. What the permission controls
     * is the NOTIFICATION, and this flag is what carries that.
     *
     * The pattern matches the client's old inline regex so the visible
     * behaviour is unchanged for anyone who does hold the bit.
     */
    const mentionsEveryone = /@(everyone|here)\b/.test(content ?? '')
      && has(found.bits, 'MentionEveryone')

    /*
     * Which roles this message really pings, decided once, here, and by the same
     * principle: the text stays as typed and only the ping is filtered. A role
     * can be pinged if it is mentionable or the author may mention everyone
     * (the owner holds every bit). The model's hook turns the roles into the
     * people who hold them.
     */
    const text = wellFormed((content ?? '').trim())
    const mentionRoles = await resolveRoleMentions(
      found.server._id, roleMentionNames(text), has(found.bits, 'MentionEveryone'),
    )

    const made = await createWithAttachments(keys, userId, channelId, (_id, attachments) => Message.create({
      _id,
      attachments,
      conversationId:   channelId,
      kind:             'channel',
      authorId:         userId,
      authorName:       sender?.displayName || sender?.username || 'Unknown',
      authorAvatar:     sender?.avatar ?? null,
      authorAvatarCrop: (sender as any)?.avatarCrop ?? null,
      content:          text,
      mentionsEveryone,
      mentionRoles,
      // Persist only the ids that survived the channel-scoped validation
      // above (replyTo.map), never the raw request-body ids. Storing `ids`
      // here let a client name a message from an unrelated channel or a DM
      // it has no part in: the POST response was already scrubbed, but the
      // stored document wasn't, so resolveMessages' conversation-blind $in
      // lookup would resolve that other conversation's author + content
      // snippet back in on every future GET of this channel — a permanent
      // leak, not merely a one-time echo.
      replyToIds:       replyTo.map(r => r.id),
    }))
    if (!made.ok) { res.status(made.status).json({ message: made.message }); return }
    const msg = made.value

    const payload = {
      _id:              msg._id.toString(),
      conversationId:   channelId,
      // So a client can name a mention's server and channel, and open it,
      // for a server whose channel list it has not loaded.
      serverId:         found.server._id.toString(),
      // And its category, whose mute and notification level apply to it.
      categoryId:       found.channel.category ? found.channel.category.toString() : null,
      kind:             'channel',
      authorId:         userId,
      authorName:       msg.authorName,
      authorAvatar:     sender?.avatar ?? null,
      authorAvatarCrop: (sender as any)?.avatarCrop ?? null,
      content:          msg.content,
      attachments:      wireAttachments(msg.attachments),
      reactions:        [],
      pinned:           false,
      mentionsEveryone,
      // Who this message pings by name or by role, resolved at send. A client
      // decides "for me" from this, since a role token names no one.
      mentionIds:       msg.mentions.map(String),
      edited:           false,
      replyTo,
      createdAt:        msg.createdAt.toISOString(),
    }

    // Reach connected members live, excluding the sender's own socket(s):
    // they already have this payload from the 201 response below, and
    // io.to(room) reaches every socket in the room including the sender's —
    // without the exclusion every message rendered twice for its own author.
    // Mirrors the fix already applied to group:send in chatSocket.ts.
    getIO()?.to(`chan:${channelId}`).except(`user:${userId}`).emit('channel:receive', payload)

    res.status(201).json({ message: payload })
  } catch (err) { next(err) }
}
