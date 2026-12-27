import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'
import api from '@/composables/useApi.ts?raw'

/**
 * Each chat row keeps who wrote its last line. The rules are tested in
 * lastLine.test.ts and groupMerge.test.ts; read from the source here, like the
 * other ChatApp tests, is that the view goes through them.
 */
const app = source.replace(/\r\n/g, '\n')
/** From one marker up to the next: a declaration or a socket handler. */
const between = (start: string, end: string): string => {
  const from = app.indexOf(start)
  const to = app.indexOf(end, from + start.length)
  // Nothing found must not pass for "does not contain".
  if (from === -1 || to === -1) throw new Error(`not in ChatApp.vue: ${start} … ${end}`)
  return app.slice(from, to)
}
const count = (text: string, part: string): number => text.split(part).length - 1

describe('loading the lists keeps who wrote last', () => {
  it('the DM list takes the author', () => {
    // A call line comes with its caller and no text: nobody said it.
    expect(between('api.getMyDMs()', '.catch('))
      .toContain('lastAuthorId: d.lastMessage || d.lastAttachments ? d.lastAuthorId ?? null : null,')
    expect(api).toMatch(/export interface ApiDM \{[\s\S]*?lastAuthorId\?: +string \| null/)
  })

  it('a DM answer’s line is taken whole, empty or not, and a friend row’s never', () => {
    const merge = between('const mergeDMs = ', 'const friendsAnswer')
    expect(merge).toContain(`if (asked && cur.lastActiveAt === asked.activeAt.get(next.id)) {
        copyLine(cur, next)
        cur.lastActiveAt = next.lastActiveAt
      }`)
    expect(count(merge, 'copyLine(')).toBe(1)
    expect(merge).not.toContain('next.lastMsg')
    expect(merge).not.toContain('cur.lastAuthorId')
  })

  it('the group list takes the author, the name, the kind and the mentions', () => {
    const load = between('const loadMyGroups = ', '\n// ')
    expect(load).toContain('lastAuthorId: g.lastAuthorId ?? null,')
    expect(load).toContain('lastAuthorName: g.lastAuthorName ?? null,')
    expect(load).toContain('lastSystem: g.lastSystem ?? null,')
    expect(load).toContain('mentions: g.mentions,')
    // Weighed like the count, against the mentions as they were when asked.
    const noted = load.indexOf('const mentioned = chatReads.asked(groupsData.value.map(g => ({ id: g.id, unread: g.mentions })))')
    expect(noted).toBeGreaterThan(-1)
    expect(noted).toBeLessThan(load.indexOf('await getMyGroups()'))
    expect(load).toContain('(id, now, server) => lookingAt(\'group\', id) ? 0 : count(id, now, server), mentioned)')
  })

  it('toGroup carries none of them, so a group:updated cannot erase them', () => {
    expect(between('const toGroup = ', 'const loadMyGroups')).not.toMatch(/lastAuthor|lastSystem|mentions/)
  })
})

describe('one function writes a row’s last message', () => {
  it('nothing in the view assigns the line by hand', () => {
    expect(app).not.toMatch(/\.lastMsg\s*=[^=]/)
    expect(app).not.toMatch(/\.lastAuthorId\s*=[^=]/)
    expect(app).not.toContain('lastMsg: previewText(payload)')
  })

  it('a live DM: mine from elsewhere, one in the list, and a new row', () => {
    const handler = between("socketOn('onMessage'", "socketOn('onPresence'")
    expect(handler).toContain('if (mine) noteLast(mine, payload)')
    expect(handler).toContain('noteLast(dm, payload)')
    expect(handler).toContain('noteLast(row, payload)')
    expect(handler).toContain('dmsData.value.unshift(row)')
  })

  it('a live group message', () => {
    expect(between("socketOn('onGroupMessage'", "socketOn('onChannelMessage'")).toContain('noteLast(g, payload)')
  })

  it('what you send is yours', () => {
    const send = between('const doSend = async', "} else if (view.value === 'server'")
    expect(send).toContain('if (dm) noteLast(dm, { content: text, attachments: ready, authorId: userId, authorName: name })')
    expect(send).toContain('if (gEntry) noteLast(gEntry, { content: text, attachments: ready, authorId: userId, authorName: name })')
    expect(count(app, 'noteLast(')).toBe(6)
  })
})

describe('mentions in a group', () => {
  it('a mention that arrives off screen is counted beside the unread', () => {
    const handler = between("socketOn('onGroupMessage'", "socketOn('onChannelMessage'")
    const counted = /if \(!lookingAt\('group', groupId\)\) \{\n +g\.unread = \(g\.unread \|\| 0\) \+ 1\n(?: +\/\/.*\n)* +if \(mentionsMe\(payload\.content, noticeMe\(\)\)\) g\.mentions = \(g\.mentions \|\| 0\) \+ 1\n +\}/
    expect(handler).toMatch(counted)
    expect(count(app, '.mentions = (')).toBe(1)
  })

  it('reading the group clears them', () => {
    expect(between('const readConversation = ', 'const readChannel'))
      .toContain("if (row && 'lastMessageAt' in row) row.mentions = undefined")
  })
})
