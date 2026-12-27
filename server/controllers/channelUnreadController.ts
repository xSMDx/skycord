/**
 * Server channels in the chat list: the last thing said in each, how much is
 * unread and how much of that mentions the person, and marking them read.
 */
import type { Request, Response, NextFunction } from 'express'
import mongoose from 'mongoose'
import { Message } from '../models/Message'
import { Server } from '../models/Server'
import { Channel } from '../models/Channel'
import { Category } from '../models/Category'
import { toReplyPreview } from './messagesController'
import { readableTextChannels } from '../utils/readableChannels'
import { loadAccess, categoryOverwriteMap, channelViewOf } from '../utils/access'
import {
  channelLines, countUnread, inBatches, markRead, mayBeUnread, serverBaseline, type UnreadAsk,
} from '../utils/unread'

/** Queries in flight at once. One per channel is cheap; hundreds together are not. */
const PARALLEL = 20

export const getChannelList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const channels = await readableTextChannels(userId)
    const lines = await channelLines(userId, channels)

    // The newest message is both the preview and the test for whether a count
    // is needed, so a quiet channel costs this one read and nothing else.
    const newest = await inBatches(channels, PARALLEL, c =>
      Message.findOne({ conversationId: c.id, kind: 'channel' })
        .sort({ createdAt: -1 })
        .select('authorId authorName content attachments createdAt')
        .lean())

    const asks: UnreadAsk[] = []
    channels.forEach((c, i) => {
      const since = lines.get(c.id)!
      if (mayBeUnread(newest[i]?.createdAt, since)) asks.push({ conversationId: c.id, kind: 'channel', since })
    })
    const unread = await countUnread(userId, asks)
    // Nothing unread means nothing unread that mentions you either.
    const mentions = await countUnread(userId,
      asks.filter(a => unread.has(a.conversationId)).map(a => ({ ...a, mentionsOnly: true })))

    res.json({
      channels: channels.map((c, i) => {
        const last = newest[i]
        const preview = last ? toReplyPreview(last) : null
        return {
          id:              c.id,
          serverId:        c.serverId,
          category:        c.categoryId,
          unread:          unread.get(c.id),
          mentions:        mentions.get(c.id),
          lastMessageAt:   last ? last.createdAt : null,
          lastMessage:     preview?.content ?? '',
          lastAttachments: preview?.attachments ?? null,
          lastAuthorId:    last ? last.authorId.toString() : null,
          lastAuthorName:  last?.authorName ?? null,
        }
      }),
    })
  } catch (err) { next(err) }
}

export const markChannelRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { channelId } = req.params
    if (!mongoose.isObjectIdOrHexString(channelId)) { res.status(400).json({ message: 'Invalid channel' }); return }

    const channel = await Channel.findById(channelId)
      .select('server type category overwrites hideWhenDenied').lean()
    const server = channel?.type === 'text'
      ? await Server.findOne({ _id: channel.server, members: userId }).select('_id owner memberRoles').lean()
      : null
    let visible = false
    if (channel && server) {
      const [access, categories] = await Promise.all([
        loadAccess(server, userId),
        Category.find({ server: server._id }).select('_id overwrites').lean(),
      ])
      visible = channelViewOf(access, channel, await categoryOverwriteMap(categories)) === 'full'
    }
    // One answer for every way of not having the channel, so a hidden one
    // cannot be told apart from one that does not exist.
    if (!channel || !visible) { res.status(404).json({ message: 'Channel not found' }); return }

    // The stored id, not the request's: an id typed in capitals would otherwise
    // make a marker the list never finds.
    await markRead(userId, channel._id.toString())
    res.json({ ok: true })
  } catch (err) { next(err) }
}

export const markServerRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.sub
    const { serverId } = req.params
    if (!mongoose.isObjectIdOrHexString(serverId)) { res.status(400).json({ message: 'Invalid server' }); return }
    const server = await Server.findOne({ _id: serverId, members: userId }).select('_id').lean()
    if (!server) { res.status(404).json({ message: 'Server not found' }); return }
    // Every channel's line is at least the baseline, so moving it is one write
    // however many channels there are.
    await markRead(userId, serverBaseline(server._id.toString()))
    res.json({ ok: true })
  } catch (err) { next(err) }
}
