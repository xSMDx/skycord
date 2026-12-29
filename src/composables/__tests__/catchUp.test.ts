import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CATCH_UP_PAGES, CATCH_UP_RETRY_MS, catchUp, catchUpAnchors, type CatchUpPage } from '../catchUp'

describe('catchUpAnchors: the messages to top a conversation up from', () => {
  const m = (dbId: string | undefined, authorId = 'them') => ({ dbId, authorId })

  it('gives the newest that are not mine, newest first, and then the oldest there is', () => {
    const have = ['1', '2', '3', '4', '5', '6', '7', '8'].map(id => m(id))
    expect(catchUpAnchors(have, 'me')).toEqual(['8', '7', '6', '5', '4', '1'])
  })

  it('leaves mine out: sent over HTTP with the socket down, it would hide what others wrote before it', () => {
    expect(catchUpAnchors([m('1'), m('2'), m('3', 'me')], 'me')).toEqual(['2', '1'])
  })

  it('falls back to the oldest when all of it is mine', () => {
    expect(catchUpAnchors([m('1', 'me'), m('2', 'me')], 'me')).toEqual(['1'])
  })

  it('does not give the oldest twice', () => {
    expect(catchUpAnchors([m('1'), m('2')], 'me')).toEqual(['2', '1'])
  })

  it('skips what has not reached the server, and has nothing for an empty list', () => {
    expect(catchUpAnchors([m(undefined, 'me'), m('1'), m(undefined, 'me')], 'me')).toEqual(['1'])
    // Nor as the oldest: a file of mine still going up can head the list.
    expect(catchUpAnchors([m(undefined, 'me'), m('1', 'me')], 'me')).toEqual(['1'])
    expect(catchUpAnchors([], 'me')).toEqual([])
  })
})

describe('catchUp: asking for what was missed', () => {
  const page = (ids: string[], hasNewer = false): CatchUpPage<{ dbId?: string }> =>
    ({ messages: ids.map(dbId => ({ dbId })), hasNewer })
  const gone = () => Promise.reject(Object.assign(new Error('gone'), { status: 404 }))
  const offline = () => Promise.reject(new Error('offline'))

  let open: boolean
  let loading: boolean
  let live: boolean
  /** Messages no longer in the list. */
  let left: Set<string>
  const fetchAfter = vi.fn<(id: string) => Promise<CatchUpPage<{ dbId?: string }>>>()
  const merge = vi.fn()
  const jumpToPresent = vi.fn(async () => {})
  const run = (anchors: string[]) => catchUp(anchors, {
    onScreen: () => open, loading: () => loading, has: id => !left.has(id), live: () => live,
    fetchAfter, merge, jumpToPresent,
  })
  const asked = () => fetchAfter.mock.calls.map(c => c[0])

  beforeEach(() => {
    open = true; loading = false; live = true; left = new Set()
    fetchAfter.mockReset(); merge.mockReset(); jumpToPresent.mockClear()
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('asks after the first and follows the pages to the end', async () => {
    fetchAfter.mockResolvedValueOnce(page(['3', '4'], true)).mockResolvedValueOnce(page(['5']))
    await run(['2', '1'])
    expect(asked()).toEqual(['2', '4'])
    expect(merge.mock.calls.map(c => c[0])).toEqual([page(['3', '4'], true), page(['5'])])
  })

  it('stops after a limit, so a very long absence cannot loop', async () => {
    fetchAfter.mockResolvedValue(page(['x'], true))
    await run(['1'])
    expect(CATCH_UP_PAGES).toBe(20)
    expect(fetchAfter).toHaveBeenCalledTimes(CATCH_UP_PAGES)
  })

  it('takes the next one when a message it asks after has been deleted', async () => {
    fetchAfter.mockImplementationOnce(gone).mockImplementationOnce(gone).mockResolvedValueOnce(page(['9']))
    await run(['3', '2', '1'])
    expect(asked()).toEqual(['3', '2', '1'])
    expect(merge).toHaveBeenCalledTimes(1)
    expect(jumpToPresent).not.toHaveBeenCalled()
  })

  it('loads the newest when every one of them has been deleted', async () => {
    fetchAfter.mockImplementation(gone)
    await run(['2', '1'])
    expect(jumpToPresent).toHaveBeenCalledTimes(1)
    expect(merge).not.toHaveBeenCalled()
  })

  it('tries once more after two seconds from the same message, then gives up', async () => {
    fetchAfter.mockImplementation(offline)
    const done = run(['2', '1'])
    await vi.advanceTimersByTimeAsync(CATCH_UP_RETRY_MS - 1)
    expect(CATCH_UP_RETRY_MS).toBe(2000)
    expect(asked()).toEqual(['2'])
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(asked()).toEqual(['2', '2'])
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(jumpToPresent).not.toHaveBeenCalled()
  })

  it('carries on when the second try works, and gives a later page its own', async () => {
    fetchAfter.mockImplementationOnce(offline).mockResolvedValueOnce(page(['3'], true))
      .mockImplementationOnce(offline).mockResolvedValueOnce(page(['4']))
    const done = run(['2'])
    await vi.advanceTimersByTimeAsync(2 * CATCH_UP_RETRY_MS)
    await done
    expect(asked()).toEqual(['2', '2', '3', '3'])
    expect(merge).toHaveBeenCalledTimes(2)
  })

  it('gives each starting point its own second try', async () => {
    fetchAfter.mockImplementationOnce(offline).mockImplementationOnce(gone)
      .mockImplementationOnce(offline).mockResolvedValueOnce(page(['9']))
    const done = run(['2', '1'])
    await vi.advanceTimersByTimeAsync(2 * CATCH_UP_RETRY_MS)
    await done
    expect(asked()).toEqual(['2', '2', '1', '1'])
    expect(merge).toHaveBeenCalledTimes(1)
  })

  // A tap on a reply quote or a pin loads another part of the chat while the
  // page is on its way: merged there, it would leave a gap in the middle.
  it('stops when the message asked after has left a window back in history', async () => {
    fetchAfter.mockImplementation(async () => { left.add('2'); live = false; return page(['3']) })
    await run(['2', '1'])
    expect(asked()).toEqual(['2'])
    expect(merge).not.toHaveBeenCalled()
    expect(jumpToPresent).not.toHaveBeenCalled()
  })

  it('takes the next one when it has left a window at the present: deleted just then', async () => {
    fetchAfter.mockImplementationOnce(async () => { left.add('2'); return page(['3']) })
      .mockResolvedValueOnce(page(['4']))
    await run(['2', '1'])
    expect(asked()).toEqual(['2', '1'])
    expect(merge.mock.calls.map(c => c[0])).toEqual([page(['4'])])
  })

  it('loads the newest when the last one has left a window at the present', async () => {
    fetchAfter.mockImplementation(async () => { left.add('2'); return page(['3']) })
    await run(['2'])
    expect(merge).not.toHaveBeenCalled()
    expect(jumpToPresent).toHaveBeenCalledTimes(1)
  })

  it('asks the same of a later page', async () => {
    fetchAfter.mockResolvedValueOnce(page(['3'], true))
      .mockImplementationOnce(async () => { left.add('3'); live = false; return page(['4']) })
    await run(['2'])
    expect(merge).toHaveBeenCalledTimes(1)
  })

  it('does not try again for a conversation that has been left', async () => {
    fetchAfter.mockImplementation(offline)
    const done = run(['2'])
    await vi.advanceTimersByTimeAsync(1)
    open = false
    await vi.advanceTimersByTimeAsync(CATCH_UP_RETRY_MS)
    await done
    expect(asked()).toEqual(['2'])
  })

  it('merges nothing that answers after the conversation was left', async () => {
    fetchAfter.mockImplementation(async () => { open = false; return page(['3'], true) })
    await run(['2'])
    expect(merge).not.toHaveBeenCalled()
    expect(fetchAfter).toHaveBeenCalledTimes(1)
  })

  it('loads the newest when there is nothing to ask after', async () => {
    await run([])
    expect(jumpToPresent).toHaveBeenCalledTimes(1)
    expect(fetchAfter).not.toHaveBeenCalled()
  })

  it('leaves a first load that is still on its way alone', async () => {
    // Another load would throw away the remembered spot and unsent messages.
    loading = true
    await run([])
    expect(jumpToPresent).not.toHaveBeenCalled()
  })

  it('loads nothing for a conversation that is not on screen', async () => {
    open = false
    await run([])
    expect(jumpToPresent).not.toHaveBeenCalled()
  })
})
