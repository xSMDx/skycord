/**
 * Taking previews off a message: the request, the store, and the one toast.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import type { Message } from '@/types'

const api = vi.hoisted(() => ({ removePreview: vi.fn() }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('../useApi', () => ({ useApi: () => api }))
vi.mock('../useToasts', () => ({ pushToast: toast }))

vi.mock('../materialScheme', () => ({
  SCHEME_TOKEN_KEYS: [],
  buildSchemeTokens: () => ({}),
}))

let useMessages: typeof import('../useMessages').useMessages
let removePreview: typeof import('../removePreviews').removePreview
let removePreviewsOf: typeof import('../removePreviews').removePreviewsOf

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
  ;({ removePreview, removePreviewsOf } = await import('../removePreviews'))
})

const card = (id: string) => ({ id }) as never
const msg = (...ids: string[]) => ({ id: 1, dbId: 'm1', previews: ids.map(card) }) as unknown as Message
const stored = () => useMessages().dmMessages.value.c1[0]

beforeEach(() => {
  api.removePreview.mockReset().mockResolvedValue({ ok: true })
  toast.mockReset()
  useMessages().dmMessages.value = { c1: [msg('a', 'b')] }
})

describe('removePreview', () => {
  it('takes the card off the message once the server has said yes', async () => {
    let answer!: (v: unknown) => void
    api.removePreview.mockReturnValue(new Promise(r => { answer = r }))
    const done = removePreview('m1', 'a')
    expect(stored().previews).toHaveLength(2)
    answer({ ok: true })
    await expect(done).resolves.toBe(true)
    expect(stored().previews?.map(p => p.id)).toEqual(['b'])
  })

  it('leaves no empty list behind', async () => {
    await removePreview('m1', 'a')
    await removePreview('m1', 'b')
    expect(stored().previews).toBeUndefined()
  })

  it('keeps the card and says so when the request fails', async () => {
    api.removePreview.mockRejectedValue(new Error('no'))
    await expect(removePreview('m1', 'a')).resolves.toBe(false)
    expect(stored().previews).toHaveLength(2)
    expect(toast).toHaveBeenCalledExactlyOnceWith("Couldn't remove the preview.", { tone: 'warn' })
  })
})

describe('removePreviewsOf', () => {
  it('asks one after the other', async () => {
    const order: string[] = []
    api.removePreview.mockImplementation(async (_m: string, id: string) => {
      order.push(`ask ${id}`)
      await Promise.resolve()
      order.push(`answer ${id}`)
    })
    await removePreviewsOf(stored())
    expect(order).toEqual(['ask a', 'answer a', 'ask b', 'answer b'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('tries them all and shows one toast however many fail', async () => {
    api.removePreview.mockRejectedValue(new Error('no'))
    await removePreviewsOf(stored())
    expect(api.removePreview).toHaveBeenCalledTimes(2)
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('does nothing for a message the server does not have yet', async () => {
    await removePreviewsOf({ id: 2, previews: [card('a')] } as unknown as Message)
    expect(api.removePreview).not.toHaveBeenCalled()
  })
})
