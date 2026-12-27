import { describe, it, expect } from 'vitest'
import { noteLast, copyLine, isGroupRow } from '../lastLine'
import type { DM, Group } from '@/types'

const dm = (over: Partial<DM> = {}): DM => ({ id: 'd', name: 'Sam', avatar: '', status: 'online', lastMsg: 'old', lastAuthorId: 'u9', ...over })
const group = (over: Partial<Group> = {}): Group => ({
  id: 'g', name: null, avatar: null, owner: 'u1', memberCount: 2, members: [], lastMessageAt: 't0',
  lastMsg: 'old', lastAuthorId: 'u9', lastAuthorName: 'Ola', lastSystem: null, ...over,
})
const now = Date.UTC(2026, 11, 27, 12)

describe('noteLast: a row’s last message, written whole', () => {
  it('writes text, author and time on a chat', () => {
    const row = dm()
    noteLast(row, { content: 'hi', authorId: 'u2', authorName: 'Sam', createdAt: 't9' }, now)
    expect(row).toEqual(dm({ lastMsg: 'hi', lastAuthorId: 'u2', lastActiveAt: now }))
  })

  it('writes the name too on a group, and takes the message’s own time', () => {
    const row = group()
    noteLast(row, { content: 'hi', authorId: 'u2', authorName: 'Sam Vale', createdAt: 't9' }, now)
    expect(row).toEqual(group({ lastMsg: 'hi', lastAuthorId: 'u2', lastAuthorName: 'Sam Vale', lastMessageAt: 't9' }))
  })

  it('says what was sent when there is no text', () => {
    const row = group()
    noteLast(row, { content: '', attachments: [{ kind: 'image', name: 'a.png', mime: 'image/png' } as any], authorId: 'u2', authorName: 'Sam' }, now)
    expect(row.lastMsg).toBe('Sent a photo')
    expect(row.lastMessageAt).toBe(new Date(now).toISOString())
  })

  it('a system line has a kind and no speaker', () => {
    const row = group()
    noteLast(row, { kind: 'system', systemType: 'call', content: 'Call ended', authorId: 'u1', authorName: 'Me' }, now)
    expect([row.lastMsg, row.lastAuthorId, row.lastAuthorName, row.lastSystem]).toEqual(['Call ended', null, null, 'call'])
  })

  it('a system line in a chat clears the speaker, so it never reads "You: Call ended"', () => {
    const row = dm()
    noteLast(row, { kind: 'system', systemType: 'call', content: 'Call ended', authorId: 'u1' }, now)
    expect([row.lastMsg, row.lastAuthorId]).toEqual(['Call ended', null])
  })

  it('an ordinary message after a system line clears its kind', () => {
    const row = group({ lastSystem: 'rename' })
    noteLast(row, { content: 'hi', authorId: 'u2', authorName: 'Sam' }, now)
    expect(row.lastSystem).toBeNull()
  })

  it('leaves nothing of the previous speaker when the message names none', () => {
    const row = group()
    noteLast(row, { content: 'hi' }, now)
    expect([row.lastAuthorId, row.lastAuthorName]).toEqual([null, null])
  })
})

describe('copyLine: a line and who wrote it move together', () => {
  it('takes text, author, name and kind, nulls included', () => {
    const row = group({ lastSystem: 'call' })
    copyLine(row, { lastMsg: 'new', lastAuthorId: null, lastAuthorName: null, lastSystem: null })
    expect([row.lastMsg, row.lastAuthorId, row.lastAuthorName, row.lastSystem]).toEqual(['new', null, null, null])
  })
})

describe('isGroupRow: a group’s row, which keeps a name and counts mentions', () => {
  it('is told from a chat of two by the time of its last message', () => {
    expect(isGroupRow(group())).toBe(true)
    expect(isGroupRow({ id: 'd', name: 'Ana', avatar: '', status: 'online', lastMsg: '' })).toBe(false)
  })
})
