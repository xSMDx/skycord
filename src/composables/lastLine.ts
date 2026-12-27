/**
 * The last message a chat row holds: its text and who wrote it. They are only
 * ever written together, or a line would end up under somebody else's name.
 */
import type { Attachment, DM, Group } from '@/types'
import { previewText } from '@/utils/attachments'

export interface LastLine {
  lastMsg?: string
  lastAuthorId?: string | null
  lastAuthorName?: string | null
  lastSystem?: string | null
}

/** A group's row, which keeps who by name and counts mentions; a chat of two has no last message time. */
export const isGroupRow = (row: DM | Group): row is Group => 'lastMessageAt' in row

/** Put one row's line on another, with its author, nulls included. */
export const copyLine = (to: LastLine, from: LastLine): void => {
  to.lastMsg = from.lastMsg
  to.lastAuthorId = from.lastAuthorId
  to.lastAuthorName = from.lastAuthorName
  to.lastSystem = from.lastSystem
}

/** A message as it arrives, or as you send it. */
export interface LastPayload {
  content?: string | null
  attachments?: readonly Attachment[] | null
  authorId?: string | null
  authorName?: string | null
  kind?: string | null
  systemType?: string | null
  createdAt?: string | null
}

/** Make a message the last one of a chat or a group. */
export const noteLast = (row: DM | Group, payload: LastPayload, now = Date.now()): void => {
  // A call, a rename or a join has somebody who did it, not somebody who said
  // it: named, a row would read "You: Call ended". The server's list does the same.
  const system = payload.kind === 'system'
  row.lastMsg = previewText(payload)
  row.lastAuthorId = system ? null : payload.authorId ?? null
  if (isGroupRow(row)) {
    row.lastAuthorName = system ? null : payload.authorName ?? null
    row.lastSystem = system ? payload.systemType ?? null : null
    row.lastMessageAt = payload.createdAt || new Date(now).toISOString()
  } else {
    row.lastActiveAt = now
  }
}
