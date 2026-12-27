/**
 * The answer to `message:previews:ask`, and the lines that wire it up. The
 * lookup is mocked, so nothing here reaches the internet.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'

// Same reason as linkPreviewSync.test.ts: the colour library does not load in Node.
vi.mock('../materialScheme', () => ({
  SCHEME_TOKEN_KEYS: [],
  buildSchemeTokens: () => ({}),
}))
const { lookUp, here, forget } = vi.hoisted(() => ({ lookUp: vi.fn(), here: vi.fn(), forget: vi.fn() }))
vi.mock('../../utils/youtubeLookup', () => ({ lookUpYouTube: lookUp }))
vi.mock('../sentHere', () => ({ wasSentHere: here, resetSentHere: forget }))

let answerPreviewAsk: typeof import('../previewAsk').answerPreviewAsk
let resetPreviewAsks: typeof import('../previewAsk').resetPreviewAsks
let appearance: typeof import('../useAppearance').appearance

beforeAll(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} } as unknown as Storage
  ;({ answerPreviewAsk, resetPreviewAsks } = await import('../previewAsk'))
  ;({ appearance } = await import('../useAppearance'))
})

beforeEach(() => {
  appearance.linkPreviews = true
  here.mockReset().mockResolvedValue(true)
  lookUp.mockReset().mockImplementation(async (link: { videoId: string }) => facts(link.videoId))
})

const facts = (title: string) => ({ title, author: null, picture: null })
const link = (videoId: string) => ({ videoId, listId: null })
const question = (...ids: string[]) => ({ messageId: 'm1', links: ids.map(link) })
/** Everything `reply` was called with, one entry per call. */
const answer = async (ask: unknown) => {
  const reply = vi.fn()
  await answerPreviewAsk({ ask, reply })
  return reply.mock.calls.map(c => c[0])
}

describe('answerPreviewAsk', () => {
  it('answers in the order asked, with null for a miss', async () => {
    lookUp.mockImplementation(async (l: { videoId: string }) => (l.videoId === 'b' ? null : facts(l.videoId)))
    expect(await answer(question('a', 'b', 'c'))).toEqual([{ links: [facts('a'), null, facts('c')] }])
    expect(here).toHaveBeenCalledWith('m1')
    expect(lookUp.mock.calls.map(c => c[0])).toEqual([link('a'), link('b'), link('c')])
  })

  it('answers null when every link was missed', async () => {
    lookUp.mockResolvedValue(null)
    expect(await answer(question('a', 'b'))).toEqual([null])
  })

  it('asks nothing with the setting off', async () => {
    appearance.linkPreviews = false
    expect(await answer(question('a'))).toEqual([null])
    expect(here).not.toHaveBeenCalled()
    expect(lookUp).not.toHaveBeenCalled()
  })

  it('asks nothing about a message that was not sent here', async () => {
    here.mockResolvedValue(false)
    expect(await answer(question('a'))).toEqual([null])
    expect(lookUp).not.toHaveBeenCalled()
  })

  it('asks nothing when the setting went off while waiting', async () => {
    here.mockImplementation(async () => { appearance.linkPreviews = false; return true })
    expect(await answer(question('a'))).toEqual([null])
    expect(lookUp).not.toHaveBeenCalled()
  })

  it('looks up the first 4 links and still answers one entry a link', async () => {
    const out = await answer(question('a', 'b', 'c', 'd', 'e', 'f'))
    expect(out).toEqual([{ links: [facts('a'), facts('b'), facts('c'), facts('d'), null, null] }])
    expect(lookUp).toHaveBeenCalledTimes(4)
    expect(lookUp.mock.calls[0][1]).toBe(150 * 1024)
  })

  it.each([1, 2, 3])('shares 600 KB of pictures between %i links', async n => {
    await answer(question(...['a', 'b', 'c'].slice(0, n)))
    expect(lookUp.mock.calls.map(c => c[1])).toEqual(Array(n).fill(600 * 1024 / n))
  })

  it('looks the links up side by side', async () => {
    lookUp.mockImplementation(() => new Promise(() => {}))
    answerPreviewAsk({ ask: question('a', 'b'), reply: () => {} })
    await vi.waitFor(() => expect(lookUp).toHaveBeenCalledTimes(2))
  })

  it.each([
    undefined, null, 'x', {}, { messageId: 'm1' }, { messageId: 'm1', links: 'a' },
    { messageId: 'm1', links: [] }, { links: [link('a')] },
  ])('answers null to the broken question %j', async ask => {
    expect(await answer(ask)).toEqual([null])
    expect(lookUp).not.toHaveBeenCalled()
  })

  describe('signing out', () => {
    it('drops a lookup under way: no card in the answer, whatever it had found', async () => {
      lookUp.mockImplementation((_l, _share, _get, dropped: AbortSignal) =>
        new Promise(done => dropped.addEventListener('abort', () => done(facts('too late')))))
      const given = answer(question('a'))
      await vi.waitFor(() => expect(lookUp).toHaveBeenCalledTimes(1))
      resetPreviewAsks()
      expect(await given).toEqual([null])
      expect(forget).toHaveBeenCalled()
    })

    it('looks nothing up for a question that was still waiting for its send', async () => {
      here.mockImplementation(async () => { resetPreviewAsks(); return true })
      expect(await answer(question('a'))).toEqual([null])
      expect(lookUp).not.toHaveBeenCalled()
    })

    it('answers the next account as always', async () => {
      resetPreviewAsks()
      lookUp.mockImplementation(async (l, _share, _get, dropped: AbortSignal) => (dropped.aborted ? null : facts(l.videoId)))
      expect(await answer(question('a'))).toEqual([{ links: [facts('a')] }])
    })
  })

  it('does nothing without a reply', async () => {
    await expect(answerPreviewAsk({ ask: question('a'), reply: undefined })).resolves.toBeUndefined()
    expect(lookUp).not.toHaveBeenCalled()
  })

  it('still replies once when something throws', async () => {
    lookUp.mockRejectedValue(new Error('boom'))
    expect(await answer(question('a'))).toEqual([null])
    here.mockRejectedValue(new Error('boom'))
    expect(await answer(question('a'))).toEqual([null])
  })

  it('does not reply again when reply itself throws', async () => {
    const reply = vi.fn(() => { throw new Error('boom') })
    await expect(answerPreviewAsk({ ask: question('a'), reply })).resolves.toBeUndefined()
    expect(reply).toHaveBeenCalledTimes(1)
  })
})

describe('the wiring', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  /** `name`'s own body starts with sentFromHere, not the next function's. */
  const wrapped = (name: string) => new RegExp(`const ${name}\\b(?:(?!\\bconst\\b)[\\s\\S])*?=>\\s*sentFromHere\\(`)

  it('hands the question and its answer function to onPreviewAsk, which says no by default', () => {
    const socket = read('../useSocket.ts')
    expect(socket).toMatch(/on\('message:previews:ask', \(ask[^\n]*, reply[^\n]*\) => _h\.onPreviewAsk\(\{ ask, reply \}\)\)/)
    expect(socket).toMatch(/onPreviewAsk:[^\n]*reply\?\.\(null\)/)
  })

  it('is answered by the chat view', () => {
    const chat = read('../../views/ChatApp.vue')
    expect(chat).toMatch(/import \{ answerPreviewAsk, resetPreviewAsks \} from '@\/composables\/previewAsk'/)
    expect(chat).toMatch(/socketOn\('onPreviewAsk', answerPreviewAsk\)/)
  })

  it.each(['sendDMSocket', 'sendReplySocket', 'sendGroupSocket', 'sendEditSocket'])('remembers %s', name => {
    expect(read('../useSocket.ts')).toMatch(wrapped(name))
  })

  it('remembers an edit by its id', () => {
    expect(read('../useSocket.ts')).toMatch(/sentFromHere\(call[^\n]*'message:edit'[^\n]*, messageId\)/)
  })

  it.each(['sendDMRest', 'sendGroupRest', 'sendChannelRest'])('remembers %s', name => {
    expect(read('../useApi.ts')).toMatch(wrapped(name))
  })

  it('keeps sentHere free of imports, for the tests that run without a page', () => {
    expect(read('../sentHere.ts')).not.toMatch(/^import|\bfrom '/m)
  })
})
