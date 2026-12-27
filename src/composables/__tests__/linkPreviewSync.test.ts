/**
 * The `message:previews` event landing in the message stores. Fake timers,
 * because the interesting part is what happens when the message is not there
 * yet: the author's own message has no database id until its send returns.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest'
import { computed } from 'vue'
import { readFileSync } from 'node:fs'
import type { Message } from '@/types'

// Same reason as useMessages.window.test.ts: the store pulls in usePerformance,
// which pulls in a colour library Node cannot load.
vi.mock('../materialScheme', () => ({
  SCHEME_TOKEN_KEYS: [],
  buildSchemeTokens: () => ({}),
}))

let useMessages: typeof import('../useMessages').useMessages
let receivePreviews: typeof import('../linkPreviewSync').receivePreviews

beforeAll(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} } as unknown as Storage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: inertEl,
    querySelector: () => null,
    head: inertEl(),
  } as unknown as Document
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia

  ;({ useMessages } = await import('../useMessages'))
  ;({ receivePreviews } = await import('../linkPreviewSync'))
})

const msg = (dbId: string | undefined, id = 1): Message => ({
  id, dbId, author: 'a', authorId: 'u1', content: '', time: '', timestamp: 0, avatar: '', reactions: [],
})
const card = (id: string) => ({ id, kind: 'page', url: `https://${id}.example/` })

let s: ReturnType<typeof import('../useMessages').useMessages>

beforeEach(() => {
  vi.useFakeTimers()
  s = useMessages()
  s.dmMessages.value = {}; s.serverMessages.value = {}; s.groupMessages.value = {}
})
afterEach(() => {
  vi.advanceTimersByTime(20_000)
  vi.useRealTimers()
})

describe('receivePreviews', () => {
  it('is what the socket hands the event to', () => {
    const socket = readFileSync(new URL('../useSocket.ts', import.meta.url), 'utf8')
    expect(socket).toMatch(/on\('message:previews',[^\n]*_h\.onPreviews\(p\)/)
    const chat = readFileSync(new URL('../../views/ChatApp.vue', import.meta.url), 'utf8')
    expect(chat).toMatch(/socketOn\('onPreviews', receivePreviews\)/)
  })

  it.each(['dmMessages', 'groupMessages', 'serverMessages'] as const)('finds a message in %s', store => {
    s[store].value = { c1: [msg('m1')] }
    const seen = computed(() => s[store].value.c1[0].previews?.[0].id)
    expect(seen.value).toBeUndefined()
    receivePreviews({ messageId: 'm1', previews: [card('p1')] })
    expect(seen.value).toBe('p1')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sets every copy', () => {
    s.dmMessages.value = { a: [msg('m1')] }
    s.serverMessages.value = { b: [msg('m1')], c: [msg('m1')] }
    receivePreviews({ messageId: 'm1', previews: [card('p1')] })
    for (const list of [s.dmMessages.value.a, s.serverMessages.value.b, s.serverMessages.value.c]) {
      expect(list[0].previews?.[0].id).toBe('p1')
    }
  })

  it('waits for a message that gets its id two seconds later', () => {
    s.dmMessages.value = { a: [msg(undefined)] }
    receivePreviews({ messageId: 'm1', previews: [card('p1')] })
    vi.advanceTimersByTime(2000)
    expect(s.dmMessages.value.a[0].previews).toBeUndefined()
    s.dmMessages.value.a[0].dbId = 'm1'
    vi.advanceTimersByTime(250)
    expect(s.dmMessages.value.a[0].previews?.[0].id).toBe('p1')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives up after ten seconds and leaves no timer', () => {
    receivePreviews({ messageId: 'm1', previews: [card('p1')] })
    vi.advanceTimersByTime(9750)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(250)
    expect(vi.getTimerCount()).toBe(0)
    s.dmMessages.value = { a: [msg('m1')] }
    vi.advanceTimersByTime(1000)
    expect(s.dmMessages.value.a[0].previews).toBeUndefined()
  })

  it('keeps only the newer of two waiting events', () => {
    receivePreviews({ messageId: 'm1', previews: [card('old')] })
    receivePreviews({ messageId: 'm1', previews: [card('new')] })
    expect(vi.getTimerCount()).toBe(1)
    s.dmMessages.value = { a: [msg('m1')] }
    vi.advanceTimersByTime(250)
    expect(s.dmMessages.value.a[0].previews?.map(p => p.id)).toEqual(['new'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not let an older waiting event overwrite a newer one that applied', () => {
    receivePreviews({ messageId: 'm1', previews: [card('old')] })
    s.dmMessages.value = { a: [msg('m1')] }
    receivePreviews({ messageId: 'm1', previews: [card('new')] })
    vi.advanceTimersByTime(1000)
    expect(s.dmMessages.value.a[0].previews?.map(p => p.id)).toEqual(['new'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes the field for an empty list', () => {
    s.dmMessages.value = { a: [msg('m1')] }
    receivePreviews({ messageId: 'm1', previews: [card('p1')] })
    receivePreviews({ messageId: 'm1', previews: [] })
    expect('previews' in s.dmMessages.value.a[0]).toBe(false)
  })

  it('ignores junk', () => {
    s.dmMessages.value = { a: [msg('m1'), msg(undefined, 2)] }
    for (const junk of [null, undefined, 'm1', 4, [], {}, { messageId: 'm1' }, { previews: [card('p')] },
      { messageId: 1, previews: [] }, { messageId: '', previews: [card('p')] }, { messageId: 'm1', previews: 'x' }]) {
      receivePreviews(junk)
    }
    expect(s.dmMessages.value.a.every(m => m.previews === undefined)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})
