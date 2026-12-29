import { Request, Response, NextFunction } from 'express'
import mongoose from 'mongoose'
import { Conversation, MAX_GROUP_MEMBERS } from '../models/Conversation'
import { GroupInvite, generateInviteCode, inviteExpiry } from '../models/GroupInvite'
import { Message, SystemType } from '../models/Message'
import { User } from '../models/User'
import { Friendship } from '../models/Friendship'
import { resolveMessages, toReplyPreview, dmConvId } from './messagesController'
import { loadMarks, readLine, mayBeUnread, countUnread, inBatches, markRead, type UnreadAsk } from '../utils/unread'
import { createWithAttachments, hasKeys, wireAttachments, summarize } from '../services/attachments'
import { effectiveStatus } from '../state/presence'
import { getIO } from '../sockets/chatSocket'
import { loadHistoryWindow, type HistoryQuery } from '../utils/historyWindow'
import { wellFormed } from '../utils/wellFormed'

/** Newest-message reads in flight at once, one per group. */
const PARALLEL = 20

// Shape a group doc into what the client's conversation list expects. The
// client renders a fallback name from member display names when `name` is
// null, so we send the member summary alongside.
const shapeGroup = (group: any, memberDocs: any[]) => ({
  id:            group._id.toString(),
  type:          'group' as const,
  name:          group.name ?? null,
  avatar:        group.avatar ?? null,
  owner:         group.owner.toString(),
  memberCount:   group.members.length,
  members: memberDocs.map(m => ({
    id:          m._id.toString(),
    username:    m.username,
    displayName: m.displayName,
    avatar:      m.avatar ?? null,
    avatarCrop:  m.avatarCrop ?? null,
    status:      effectiveStatus(m.status, m._id.toString(), m.statusUntil),
  })),
  lastMessageAt: group.lastMessageAt,
  createdAt:     group.createdAt,
})

// Create + broadcast a system log message (join/leave/add/rename/icon) into a
// group. Stored as a real Message (kind 'system') so it persists and reloads
// alongside chat, and broadcast live to everyone in the room.
const postGroupSystem = async (
  groupId: string, actorId: string, actorName: string, systemType: SystemType, content: string,
) => {
  const msg = await Message.create({
    conversationId: groupId,
    kind:           'system',
    authorId:       actorId,
    authorName:     actorName,
    authorAvatar:   null,
    content,
    systemType,
  })
  const payload = {
    _id:            msg._id.toString(),
    conversationId: groupId,
    kind:           'system',
    systemType,
    authorId:       actorId,
    authorName:     actorName,
    authorAvatar:   null,
    content,
    reactions:      [],
    pinned:         false,
    edited:         false,
    replyTo:        null,
    createdAt:      msg.createdAt.toISOString(),
  }
  const io = getIO()
  if (io) io.to(`group:${groupId}`).emit('group:receive', payload)
}

const actorNameOf = async (userId: string): Promise<string> => {
  const u = await User.findById(userId).select('displayName username').lean()
  return u?.displayName || u?.username || 'Someone'
}

/**
 * Take a person's open sockets out of a group's socket room.
 *
 * A socket joins `group:<id>` once, when it connects (or on `group:subscribe`),
 * and a membership change in the database does not reach the sockets already
 * open. The ones that matter live longest: the phone's background socket stays
 * up for days, so without this a former member kept getting the group's messages
 * and its `call:state` until the socket happened to reconnect, and the phone
 * rings for a group whose `call:state` it hears. `user:<id>` names every socket
 * the person has, whichever device or tab.
 *
 * Called once the membership change is stored, and before the "left the group"
 * line goes out, so the person who left is not sent their own departure.
 */
const dropFromGroupRoom = (userId: string, groupId: string): void => {
  getIO()?.in(`user:${userId}`).socketsLeave(`group:${groupId}`)
}

/**
 * Which of `ids` are accepted friends of `userId`.
 *
 * The one rule for putting someone in a group, whether it is being started or
 * already exists: you can only add your own friends. Anyone else comes in
 * through an invite link they choose to open (joinViaInvite). Sharing a group
 * is also what lets two people message each other (canDM), so this rule
 * decides that as well.
 */
const friendsAmong = async (userId: string, ids: string[]): Promise<Set<string>> => {
  const friendships = await Friendship.find({
    status: 'accepted',
    $or: [
      { requester: userId, receiver: { $in: ids } },
      { receiver: userId, requester: { $in: ids } },
    ],
  }).lean()
  return new Set(friendships.flatMap(f => [f.requester.toString(), f.receiver.toString()]))
}

// ── Create a group ────────────────────────────────────────────────────────────
export const createGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { memberIds, name } = req.body as { memberIds: string[]; name?: string }

    if (!Array.isArray(memberIds) || memberIds.length === 0) {
      res.status(400).json({ message: 'Select at least one person to start a group' }); return
    }

    // Always include the creator; dedupe in case the client sent them too.
    const uniqueMembers = [...new Set([userId, ...memberIds])]

    if (uniqueMembers.length > MAX_GROUP_MEMBERS) {
      res.status(400).json({ message: `Group DMs can have up to ${MAX_GROUP_MEMBERS} members` }); return
    }

    // Every invited member must actually be a friend of the creator — you
    // can't pull a stranger into a group out of nowhere. (Invite links are
    // the path for adding non-friends; see joinViaInvite.)
    const others = uniqueMembers.filter(id => id !== userId)
    const friendIds = await friendsAmong(userId, others)
    const allAreFriends = others.every(id => friendIds.has(id))
    if (!allAreFriends) {
      res.status(403).json({ message: 'You can only add friends to a group' }); return
    }

    const group = await Conversation.create({
      type:    'group',
      name:    wellFormed(name?.trim() ?? '') || null,
      owner:   userId,
      members: uniqueMembers,
      lastMessageAt: new Date(),
    })

    const memberDocs = await User.find({ _id: { $in: uniqueMembers } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()

    // Notify every other member in real time so the group shows up in their
    // conversation list immediately.
    const io = getIO()
    if (io) {
      const shaped = shapeGroup(group, memberDocs)
      others.forEach(id => io.to(`user:${id}`).emit('group:created', shaped))
    }

    res.status(201).json({ group: shapeGroup(group, memberDocs) })
  } catch (err) { next(err) }
}

// ── List my conversations (groups only — DMs come from the existing path) ─────
export const getMyConversations = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const groups = await Conversation.find({ members: userId })
      .sort({ lastMessageAt: -1 })
      .lean()

    const allMemberIds = [...new Set(groups.flatMap(g => g.members.map(m => m.toString())))]
    const memberDocs = await User.find({ _id: { $in: allMemberIds } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()
    const memberById = new Map(memberDocs.map(m => [m._id.toString(), m]))

    // What each group has had since you last read it (utils/unread.ts). A group
    // is counted whether or not its lastMessageAt moved, so a path that forgot to
    // update that field cannot hide unread messages.
    const { baseline, marks } = await loadMarks(userId)
    const asks: UnreadAsk[] = groups.map(g => ({
      conversationId: g._id.toString(), kind: 'group', since: readLine(marks, baseline, g._id.toString()),
    }))
    const unread = await countUnread(userId, asks)
    const mentions = await countUnread(userId,
      asks.filter(a => unread.has(a.conversationId)).map(a => ({ ...a, mentionsOnly: true })))

    // The last thing in each group, so its row can say more than how many are in it.
    const newest = await inBatches(groups, PARALLEL, g =>
      Message.findOne({ conversationId: g._id.toString(), kind: { $in: ['group', 'system'] } })
        .sort({ createdAt: -1 })
        .select('kind systemType authorId authorName content attachments')
        .lean())

    // Added here and not in shapeGroup, which also feeds the socket events: what
    // is unread and what was last said belong to the list, per person.
    const shaped = groups.map((g, i) => {
      const last = newest[i]
      const preview = last ? toReplyPreview(last) : null
      // A system line has an actor, not a speaker: naming one would let a row
      // read as if they had typed it.
      const said = last && last.kind !== 'system' ? last : null
      return {
        ...shapeGroup(g, g.members.map(m => memberById.get(m.toString())).filter(Boolean)),
        unread:          unread.get(g._id.toString()),
        mentions:        mentions.get(g._id.toString()),
        lastMessage:     preview?.content ?? '',
        lastAttachments: preview?.attachments ?? null,
        lastAuthorId:    said ? said.authorId.toString() : null,
        lastAuthorName:  said?.authorName ?? null,
        lastSystem:      last?.kind === 'system' ? last.systemType : null,
      }
    })
    res.json({ groups: shaped })
  } catch (err) { next(err) }
}

// ── DM conversations you actually have ───────────────────────────────────────
// Sourced from message history, NOT from the friends list. The client used to
// rebuild its DM list purely from friends, so unfriending someone made the
// whole conversation vanish on the next load even though every message was
// still here. A conversation exists because you talked, not because you're
// currently friends; only hiding it should take it off the list.
export const getMyDMs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub

    // conversationId for a DM is the two user ids sorted and joined with '_',
    // so the caller is either the prefix or the suffix. Anchored so the prefix
    // form can use the conversationId index. `userId` comes from a verified
    // JWT and is checked here anyway — it interpolates into a regex.
    if (!/^[a-f0-9]{24}$/i.test(userId)) { res.status(400).json({ message: 'Invalid user' }); return }

    const rows = await Message.aggregate([
      { $match: {
        kind: 'dm',
        $or: [
          { conversationId: { $regex: `^${userId}_` } },
          { conversationId: { $regex: `_${userId}$` } },
        ],
      }},
      { $sort: { createdAt: -1 } },
      { $group: {
        _id:           '$conversationId',
        lastMessageAt: { $first: '$createdAt' },
        lastMessage:   { $first: '$content' },
        lastKind:      { $first: '$systemType' },
        lastAttachments: { $first: '$attachments' },
        lastAuthorId:  { $first: '$authorId' },
      }},
    ])

    // Map each conversation to the other participant.
    const byPartner = new Map<string, typeof rows[number]>()
    for (const r of rows) {
      const [a, b] = String(r._id).split('_')
      const other  = a === userId ? b : a
      if (!other || other === userId || !mongoose.isValidObjectId(other)) continue
      byPartner.set(other, r)
    }

    const partners = await User.find({ _id: { $in: [...byPartner.keys()] } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()

    // A deleted account leaves messages behind; skip those rather than
    // shipping a row the client can't render a name for.
    const dms = partners.map(p => {
      const r = byPartner.get(p._id.toString())!
      return {
        id:            p._id.toString(),
        username:      p.username,
        displayName:   p.displayName,
        avatar:        p.avatar,
        avatarCrop:    p.avatarCrop ?? null,
        status:        effectiveStatus(p.status, p._id.toString(), p.statusUntil),
        lastMessage:   r.lastKind ? '' : String(r.lastMessage || ''),
        // So the list can say "Sent a photo" for a message with no text.
        lastAttachments: r.lastKind ? null : summarize(r.lastAttachments),
        lastMessageAt: r.lastMessageAt,
        // So the list can say "You: ..." for your own.
        lastAuthorId:  r.lastAuthorId ? String(r.lastAuthorId) : null,
      }
    }).sort((x, y) => +new Date(y.lastMessageAt) - +new Date(x.lastMessageAt))

    // Unread, from this person's read markers. A conversation is only counted
    // when its newest message is later than its marker, so a long list of quiet
    // chats costs no queries (utils/unread.ts has the rule).
    const { baseline, marks } = await loadMarks(userId)
    const asks: UnreadAsk[] = []
    for (const d of dms) {
      const conversationId = dmConvId(userId, d.id)
      const since = readLine(marks, baseline, conversationId)
      if (mayBeUnread(d.lastMessageAt, since)) asks.push({ conversationId, kind: 'dm', since })
    }
    const unread = await countUnread(userId, asks)

    res.json({ dms: dms.map(d => ({ ...d, unread: unread.get(dmConvId(userId, d.id)) })) })
  } catch (err) { next(err) }
}

// ── Read markers ─────────────────────────────────────────────────────────────
// "I have read this chat up to now." The server's own clock, not the client's:
// the messages are stamped by it too, so nothing can be read that is not yet
// here, and a skewed phone cannot mark the future as read. Only ever moves
// forward (utils/unread.ts), so two devices and a slow request are harmless.
export const markDMRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { partnerId } = req.params
    if (!mongoose.isValidObjectId(partnerId) || partnerId === userId) { res.status(400).json({ message: 'Invalid user' }); return }
    // Only a real person: a marker for an id that is nobody's would be a row for nothing.
    if (!(await User.exists({ _id: partnerId }))) { res.status(404).json({ message: 'User not found' }); return }
    await markRead(userId, dmConvId(userId, partnerId))
    res.json({ ok: true })
  } catch (err) { next(err) }
}

export const markGroupRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }
    const group = await Conversation.findById(groupId).select('members').lean()
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }
    await markRead(userId, groupId)
    res.json({ ok: true })
  } catch (err) { next(err) }
}

// ── Get a group's messages (paginated) ────────────────────────────────────────
export const getGroupMessages = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params

    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    // Membership check — you can't read a group you're not in.
    const group = await Conversation.findById(groupId).lean()
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    const win = await loadHistoryWindow(
      { conversationId: groupId, kind: { $in: ['group', 'system'] } }, req.query as HistoryQuery,
    )
    if (!win.ok) { res.status(win.status).json({ message: win.message }); return }
    const resolved = await resolveMessages(win.messages, groupId)
    res.json({ messages: resolved, hasOlder: win.hasOlder, hasNewer: win.hasNewer })
  } catch (err) { next(err) }
}

// ── Send a group message (REST fallback when the socket is down) ──────────────
export const sendGroupMessage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    // authorName is still accepted in the body by older clients, and ignored.
    const { content, replyToIds, attachments: keys } = req.body as { content?: string; replyToIds?: string[]; attachments?: unknown }

    if (!content?.trim() && !hasKeys(keys)) { res.status(400).json({ message: 'Content required' }); return }
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    const group = await Conversation.findById(groupId)
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    // Name and avatar both come from the User document, never the request body.
    // The three socket send paths and the DM REST path were hardened when
    // authorName spoofing was fixed; this one was missed, leaving a client able
    // to post into a group as "Skycord System" or as another member.
    const sender = await User.findById(userId).select('avatar avatarCrop displayName username').lean()

    const ids = Array.isArray(replyToIds) ? replyToIds : []
    // Scoped to this group: this endpoint builds its own reply preview inline
    // rather than going through resolveMessages/buildReplyPreviews, so it
    // needed the same conversationId scoping applied directly here. Without
    // it, a reply id naming a message from an unrelated group or DM would
    // resolve anyway, echoing that message's author + a content snippet into
    // this group's preview — both in this response and, since it's persisted
    // below, on every future GET of this group's history too.
    const targets = ids.length
      ? await Message.find({ _id: { $in: ids }, conversationId: groupId }).select('authorName content attachments').lean()
      : []
    const targetById = new Map(targets.map(t => [t._id.toString(), t]))
    const replyPreviews = ids
      .map(id => targetById.get(id))
      .filter((t): t is NonNullable<typeof t> => !!t)
      .map(toReplyPreview)

    const made = await createWithAttachments(keys, userId, groupId, (_id, attachments) => Message.create({
      _id,
      conversationId: groupId,
      kind:           'group',
      authorId:       userId,
      authorName:     sender?.displayName || sender?.username || 'Unknown',
      authorAvatar:   sender?.avatar ?? null,
      authorAvatarCrop: (sender as any)?.avatarCrop ?? null,
      content:        wellFormed((content ?? '').trim()),
      attachments,
      // Persist only the ids that survived scope validation above — matches
      // the channel path's persistence rule, never the raw request-body ids.
      replyToIds:     replyPreviews.map(r => r.id),
    }))
    if (!made.ok) { res.status(made.status).json({ message: made.message }); return }
    const msg = made.value
    group.lastMessageAt = msg.createdAt
    await group.save()

    const payload = {
      _id:            msg._id.toString(),
      conversationId: groupId,
      authorId:       userId,
      authorName:     msg.authorName,
      authorAvatar:   sender?.avatar ?? null,
      authorAvatarCrop: (sender as any)?.avatarCrop ?? null,
      content:        msg.content,
      attachments:    wireAttachments(msg.attachments),
      reactions:      [],
      pinned:         false,
      edited:         false,
      replyTo:        replyPreviews,
      createdAt:      msg.createdAt.toISOString(),
    }

    // Reach connected members live. The sender used REST because their own
    // socket is down, so they won't echo this back to themselves.
    const io = getIO()
    if (io) {
      io.to(`group:${groupId}`).emit('group:receive', payload)
      if (/@everyone\b/.test(msg.content)) io.to(`group:${groupId}`).emit('mention:everyone', { conversationId: groupId, authorName: msg.authorName })
    }

    res.status(201).json({ message: payload })
  } catch (err) { next(err) }
}

// ── Get a group's members ─────────────────────────────────────────────────────
export const getGroupMembers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    const group = await Conversation.findById(groupId).lean()
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    const members = await User.find({ _id: { $in: group.members } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()

    res.json({
      members: members.map(m => ({
        id:          m._id.toString(),
        username:    m.username,
        displayName: m.displayName,
        avatar:      m.avatar ?? null,
        avatarCrop:  m.avatarCrop ?? null,
        status:      effectiveStatus(m.status, m._id.toString(), m.statusUntil),
        isOwner:     group.owner.toString() === m._id.toString(),
      })),
    })
  } catch (err) { next(err) }
}

// ── Add members directly (friend-checkbox path) ───────────────────────────────
export const addGroupMembers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    const { memberIds } = req.body as { memberIds: unknown }

    if (!Array.isArray(memberIds) || memberIds.length === 0) {
      res.status(400).json({ message: 'No members selected' }); return
    }
    // User ids, each once. Anything else is a bad request, not something to
    // look up or cast halfway through the add.
    if (!memberIds.every(id => typeof id === 'string' && mongoose.isObjectIdOrHexString(id))) {
      res.status(400).json({ message: 'Invalid member' }); return
    }
    const wanted = [...new Set(memberIds as string[])]
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    const group = await Conversation.findById(groupId)
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    const existing = new Set(group.members.map(m => m.toString()))
    const toAdd = wanted.filter(id => !existing.has(id))
    if (toAdd.length === 0) { res.status(400).json({ message: 'Those people are already in the group' }); return }

    if (existing.size + toAdd.length > MAX_GROUP_MEMBERS) {
      res.status(400).json({ message: `Group DMs can have up to ${MAX_GROUP_MEMBERS} members` }); return
    }

    // The same rule as starting a group: only the adder's own friends, every
    // one of them, or nobody is added.
    const friendIds = await friendsAmong(userId, toAdd)
    if (!toAdd.every(id => friendIds.has(id))) {
      res.status(403).json({ message: 'You can only add friends to a group' }); return
    }

    group.members.push(...toAdd.map(id => new mongoose.Types.ObjectId(id)))
    await group.save()

    const memberDocs = await User.find({ _id: { $in: group.members } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()

    const io = getIO()
    if (io) {
      const shaped = shapeGroup(group, memberDocs)
      // Newly added members get the full group; existing members get an update.
      group.members.forEach(m => io.to(`user:${m.toString()}`).emit('group:updated', shaped))
    }

    // System log: "{actor} added {names} to the group"
    const actorName  = await actorNameOf(userId)
    const addedNames = memberDocs
      .filter(m => toAdd.includes(m._id.toString()))
      .map(m => m.displayName || m.username)
    await postGroupSystem(groupId, userId, actorName, 'add', `${actorName} added ${addedNames.join(', ')} to the group`)

    res.json({ group: shapeGroup(group, memberDocs) })
  } catch (err) { next(err) }
}

// ── Update a group (rename / set avatar) ──────────────────────────────────────
export const updateGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    const { name, avatar } = req.body as { name?: string | null; avatar?: string | null }

    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }
    if (name === undefined && avatar === undefined) {
      res.status(400).json({ message: 'Nothing to update' }); return
    }

    const group = await Conversation.findById(groupId)
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    let nameChanged = false
    let iconChanged = false
    if (name !== undefined) {
      const trimmed = wellFormed((name ?? '').trim())
      if (trimmed.length > 100) { res.status(400).json({ message: 'Group name is too long' }); return }
      const next = trimmed || null
      nameChanged = next !== (group.name ?? null)
      group.name = next
    }
    if (avatar !== undefined) {
      // Stored as a base64 data URL (same approach as user/sticker avatars).
      // Guard against oversized payloads slipping past the body-size limit.
      if (avatar && avatar.length > 1_500_000) { res.status(400).json({ message: 'Image is too large' }); return }
      const next = avatar || null
      iconChanged = next !== (group.avatar ?? null)
      group.avatar = next
    }
    await group.save()

    const memberDocs = await User.find({ _id: { $in: group.members } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()
    const shaped = shapeGroup(group, memberDocs)

    const io = getIO()
    if (io) group.members.forEach(m => io.to(`user:${m.toString()}`).emit('group:updated', shaped))

    // System logs for whatever actually changed.
    if (nameChanged || iconChanged) {
      const actorName = await actorNameOf(userId)
      if (nameChanged) {
        const text = group.name ? `${actorName} changed the group name: ${group.name}` : `${actorName} removed the group name`
        await postGroupSystem(groupId, userId, actorName, 'rename', text)
      }
      if (iconChanged) await postGroupSystem(groupId, userId, actorName, 'icon', `${actorName} changed the group icon`)
    }

    res.json({ group: shaped })
  } catch (err) { next(err) }
}

// ── Leave a group ─────────────────────────────────────────────────────────────
export const leaveGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    const group = await Conversation.findById(groupId)
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    group.members = group.members.filter(m => m.toString() !== userId)

    const io = getIO()

    // If the group is now empty, delete it entirely (and its invites).
    if (group.members.length === 0) {
      await Conversation.deleteOne({ _id: group._id })
      await GroupInvite.deleteMany({ group: group._id })
      dropFromGroupRoom(userId, groupId)
      res.json({ left: true, deleted: true }); return
    }

    // If the owner left, hand ownership to the oldest remaining member so the
    // group never ends up ownerless.
    if (group.owner.toString() === userId) {
      group.owner = group.members[0]
    }
    await group.save()
    dropFromGroupRoom(userId, groupId)

    if (io) {
      const memberDocs = await User.find({ _id: { $in: group.members } })
        .select('username displayName avatar avatarCrop status statusUntil').lean()
      const shaped = shapeGroup(group, memberDocs)
      group.members.forEach(m => io.to(`user:${m.toString()}`).emit('group:updated', shaped))
    }

    // System log: "{name} left the group"
    const leaverName = await actorNameOf(userId)
    await postGroupSystem(group._id.toString(), userId, leaverName, 'leave', `${leaverName} left the group`)

    res.json({ left: true, deleted: false })
  } catch (err) { next(err) }
}

// ── Create an invite link ─────────────────────────────────────────────────────
export const createGroupInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { groupId } = req.params
    if (!mongoose.isValidObjectId(groupId)) { res.status(400).json({ message: 'Invalid group' }); return }

    const group = await Conversation.findById(groupId).lean()
    if (!group) { res.status(404).json({ message: 'Group not found' }); return }
    if (!group.members.some(m => m.toString() === userId)) {
      res.status(403).json({ message: 'You are not a member of this group' }); return
    }

    // Generate a code, retrying on the (astronomically unlikely) collision.
    let code = generateInviteCode()
    for (let i = 0; i < 5; i++) {
      const clash = await GroupInvite.exists({ code })
      if (!clash) break
      code = generateInviteCode()
    }

    const invite = await GroupInvite.create({
      code,
      group:     group._id,
      createdBy: userId,
      expiresAt: inviteExpiry(),
    })

    res.status(201).json({ code: invite.code, expiresAt: invite.expiresAt })
  } catch (err) { next(err) }
}

// ── Look up an invite (for rendering the join card before joining) ────────────
export const getInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { code } = req.params
    const invite = await GroupInvite.findOne({ code }).lean()
    if (!invite) { res.status(404).json({ message: 'This invite is invalid or has expired' }); return }
    if (invite.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ message: 'This invite has expired' }); return
    }

    const group = await Conversation.findById(invite.group).lean()
    if (!group) { res.status(404).json({ message: 'This group no longer exists' }); return }

    const memberDocs = await User.find({ _id: { $in: group.members } })
      .select('username displayName avatar avatarCrop').lean()

    res.json({
      code:        invite.code,
      group: {
        id:          group._id.toString(),
        name:        group.name ?? null,
        memberCount: group.members.length,
        memberNames: memberDocs.map(m => m.displayName || m.username),
        // Lets the in-chat join card render "Joined" up front for someone who's
        // already in the group, instead of a useless "Join".
        isMember:    group.members.some(m => m.toString() === userId),
      },
    })
  } catch (err) { next(err) }
}

// ── Join a group via invite code ──────────────────────────────────────────────
export const joinViaInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { code } = req.params

    const invite = await GroupInvite.findOne({ code }).lean()
    if (!invite) { res.status(404).json({ message: 'This invite is invalid or has expired' }); return }
    if (invite.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ message: 'This invite has expired' }); return
    }

    const group = await Conversation.findById(invite.group)
    if (!group) { res.status(404).json({ message: 'This group no longer exists' }); return }

    // Already a member — treat as success (idempotent), just return the group.
    const alreadyIn = group.members.some(m => m.toString() === userId)
    if (!alreadyIn) {
      if (group.members.length >= MAX_GROUP_MEMBERS) {
        res.status(400).json({ message: 'This group is full' }); return
      }
      group.members.push(new mongoose.Types.ObjectId(userId))
      await group.save()
    }

    const memberDocs = await User.find({ _id: { $in: group.members } })
      .select('username displayName avatar avatarCrop status statusUntil').lean()
    const shaped = shapeGroup(group, memberDocs)

    if (!alreadyIn) {
      const io = getIO()
      if (io) group.members.forEach(m => io.to(`user:${m.toString()}`).emit('group:updated', shaped))
      // System log: "{name} joined the group"
      const joinerName = await actorNameOf(userId)
      await postGroupSystem(group._id.toString(), userId, joinerName, 'join', `${joinerName} joined the group`)
    }

    res.json({ group: shaped, alreadyMember: alreadyIn })
  } catch (err) { next(err) }
}