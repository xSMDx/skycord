/**
 * The group list loaded again, laid over the rows that are there. Things go on
 * while it is on its way, so each row is weighed against how it stood when the
 * list was asked for. A plain function, so the rules can be tested alone.
 */
import { copyLine, type LastLine } from './lastLine'

export interface MergeRow extends LastLine { id: string; unread?: number; mentions?: number; lastMessageAt: string }

export const mergeGroups = <R extends MergeRow>(
  asked: readonly Pick<MergeRow, 'id' | 'lastMessageAt'>[],
  now: readonly R[],
  /** The list's rows, with the server's counts. */
  answer: readonly R[],
  count: (id: string, now: number, server: number) => number,
  /** Whether the group was read here after the list was asked for. */
  readSince: (id: string) => boolean = () => false,
): R[] => {
  const askedAt = new Map(asked.map(r => [r.id, r.lastMessageAt]))
  const here = new Map(now.map(r => [r.id, r]))
  const listed = new Set(answer.map(r => r.id))
  // Made while the list was on its way, so not in it. One that was there and is
  // not in the answer has been left.
  const made = now.filter(r => !askedAt.has(r.id) && !listed.has(r.id))
  const merged = answer
    // Left here meanwhile: the answer is from before that.
    .filter(r => here.has(r.id) || !askedAt.has(r.id))
    .map(r => {
      const old = here.get(r.id)
      const unread = count(r.id, old?.unread ?? 0, r.unread ?? 0)
      // Once read here, the server's number is from before that. Otherwise the
      // higher of the two, and either way only mentions that are still unread.
      const mentions = readSince(r.id) ? old?.mentions ?? 0 : Math.max(old?.mentions ?? 0, r.mentions ?? 0)
      const row = { ...r, unread: unread || undefined, mentions: Math.min(mentions, unread) || undefined }
      // Something said here while the list was on its way is newer than its line.
      if (old?.lastMsg && old.lastMessageAt !== askedAt.get(r.id)) {
        copyLine(row, old)
        row.lastMessageAt = old.lastMessageAt
      }
      return row
    })
  return [...made, ...merged]
}
