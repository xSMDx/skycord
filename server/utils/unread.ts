/**
 * Unread counts for DMs, group chats and server channels, from per-person read markers.
 *
 * The rule, in one place so the list endpoints and the live client agree:
 * a message is unread when someone ELSE wrote it, it is an ordinary message
 * (a DM or a group message, never a system line like "Call ended"), and it is
 * newer than the person's marker for that conversation. A conversation with no
 * marker falls back to the person's baseline, set the first time they ask, so
 * history from before markers existed is read, not unread.
 *
 * Channels use a baseline per server instead, made the first time the person's
 * list includes that server: that way an old account and a newly joined server
 * both start as read.
 *
 * The count stops at UNREAD_CAP: the badge says 99+ and nothing needs the rest.
 */
import { Types } from 'mongoose'
import { Message } from '../models/Message'
import { ReadMark } from '../models/ReadMark'

export const UNREAD_CAP = 100
/** Reserved conversationId of the baseline marker. */
export const BASELINE = '*'
/** Reserved conversationId of a server's baseline marker. */
export const serverBaseline = (serverId: string): string => `s:${serverId}`
/** Count queries in flight at once. One per conversation is cheap; hundreds together are not. */
const PARALLEL = 20

/** The moment after which a conversation's messages are unread. */
export const readLine = (marks: ReadonlyMap<string, Date>, baseline: Date, conversationId: string): Date => {
  const own = marks.get(conversationId)
  return own && +own > +baseline ? own : baseline
}

/** Whether the newest message in a conversation is after the line (else no count is needed). */
export const mayBeUnread = (newest: Date | null | undefined, line: Date): boolean =>
  !!newest && +newest > +line

/** Map in chunks of `size`: results in input order, never more than `size` running. */
export const inBatches = async <T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)))
  return out
}

const isDuplicateKey = (err: unknown): boolean => (err as { code?: number } | null)?.code === 11000

/** An unordered bulk write reports one error per row, and its own code is only the first. */
const onlyDuplicates = (err: unknown): boolean => {
  const rows = [(err as { writeErrors?: unknown } | null)?.writeErrors ?? []].flat()
  return rows.length ? rows.every(isDuplicateKey) : isDuplicateKey(err)
}

/**
 * Move a marker forward to `at` (now by default), creating it if need be.
 * $max makes it atomic and one-way: an older request arriving late changes
 * nothing. Two first writes can race on the unique index; the loser's retry
 * then finds the marker and only has to move it.
 */
export const markRead = async (userId: string, conversationId: string, at: Date = new Date()): Promise<void> => {
  const user = new Types.ObjectId(userId)
  for (let attempt = 0; ; attempt++) {
    try {
      await ReadMark.updateOne({ user, conversationId }, { $max: { readAt: at } }, { upsert: true })
      return
    } catch (err) {
      if (!isDuplicateKey(err) || attempt >= 2) throw err
    }
  }
}

/**
 * Everything the list endpoints need: this person's markers, and their
 * baseline. The baseline is made on first use ($setOnInsert, so a later call
 * never moves it), which is "now": from then on, what arrives is unread, and
 * what was already there is not.
 */
export const loadMarks = async (userId: string): Promise<{ baseline: Date; marks: Map<string, Date> }> => {
  const user = new Types.ObjectId(userId)
  const rows = await ReadMark.find({ user }).select('conversationId readAt').lean()
  const marks = new Map<string, Date>(rows.map(r => [r.conversationId, r.readAt]))
  let baseline = marks.get(BASELINE)
  if (!baseline) {
    const now = new Date()
    try {
      await ReadMark.updateOne({ user, conversationId: BASELINE }, { $setOnInsert: { readAt: now } }, { upsert: true })
    } catch (err) {
      if (!isDuplicateKey(err)) throw err
    }
    // Whoever won the race made it; read it back rather than trust our own clock.
    const made = await ReadMark.findOne({ user, conversationId: BASELINE }).select('readAt').lean()
    baseline = made?.readAt ?? now
  }
  marks.delete(BASELINE)
  return { baseline, marks }
}

/**
 * The line for each channel: its own marker, or its server's baseline,
 * whichever is later. Marking a whole server read only has to move the
 * baseline. A missing baseline is made here as "now" ($setOnInsert, so a later
 * call never moves it).
 */
export const channelLines = async (
  userId: string, channels: readonly { id: string; serverId: string }[],
): Promise<Map<string, Date>> => {
  if (!channels.length) return new Map()
  const user = new Types.ObjectId(userId)
  const baselines = [...new Set(channels.map(c => serverBaseline(c.serverId)))]
  const find = async (ids: string[]) =>
    ReadMark.find({ user, conversationId: { $in: ids } }).select('conversationId readAt').lean()

  const rows = await find([...channels.map(c => c.id), ...baselines])
  const marks = new Map<string, Date>(rows.map(r => [r.conversationId, r.readAt]))

  const missing = baselines.filter(id => !marks.has(id))
  const now = new Date()
  if (missing.length) {
    try {
      await ReadMark.bulkWrite(missing.map(conversationId => ({
        updateOne: { filter: { user, conversationId }, update: { $setOnInsert: { readAt: now } }, upsert: true },
      })), { ordered: false })
    } catch (err) {
      if (!onlyDuplicates(err)) throw err
    }
    // Whoever won a race made it; read it back rather than trust our own clock.
    for (const r of await find(missing)) marks.set(r.conversationId, r.readAt)
  }

  return new Map(channels.map(c => [c.id, readLine(marks, marks.get(serverBaseline(c.serverId)) ?? now, c.id)]))
}

/**
 * Someone came into a server, perhaps not for the first time: what was said
 * while they were out of it is not unread. This only moves a baseline that is
 * already there. With none, the first list makes it, and drawing one here
 * would count what they go on to read in an app that has no channel markers.
 */
export const joinedServer = async (userId: string, serverId: string): Promise<void> => {
  await ReadMark.updateOne(
    { user: new Types.ObjectId(userId), conversationId: serverBaseline(serverId) }, { $max: { readAt: new Date() } })
}

export interface UnreadAsk {
  conversationId: string
  kind: 'dm' | 'group' | 'channel'
  /** Only messages after this count. */
  since: Date
  /** Count only messages that mention the person by name or role, or (channels) @everyone. */
  mentionsOnly?: boolean
}

/** Unread counts by conversationId, up to UNREAD_CAP each. Zero is simply absent. */
export const countUnread = async (userId: string, asks: readonly UnreadAsk[]): Promise<Map<string, number>> => {
  const me = new Types.ObjectId(userId)
  const forMe = [{ mentions: me }, { mentionsEveryone: true }]
  const counts = await inBatches(asks, PARALLEL, a => Message.countDocuments(
    {
      conversationId: a.conversationId, kind: a.kind, authorId: { $ne: me }, createdAt: { $gt: a.since },
      ...(a.mentionsOnly ? { $or: forMe } : {}),
    },
    { limit: UNREAD_CAP },
  ))
  const out = new Map<string, number>()
  asks.forEach((a, i) => { if (counts[i] > 0) out.set(a.conversationId, counts[i]) })
  return out
}
