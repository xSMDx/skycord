import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'

/**
 * Covers behind the sign-in: fetched with the token, shown from an object URL.
 * What matters is how it ends (a picture, or a plain "none" the caller answers
 * with its fallback art) and what it holds on to.
 */

const realFetch = globalThis.fetch
const image = () => new Response(new Blob(['x'], { type: 'image/webp' }), { status: 200 })
const missing = () => new Response(JSON.stringify({ message: 'No such cover.' }), { status: 404 })

let revoked: string[]
let scopes: EffectScope[]

beforeEach(() => {
  revoked = []
  scopes = []
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++n}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(u => { revoked.push(u) })
})
afterEach(() => {
  for (const s of scopes) s.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
  globalThis.fetch = realFetch
})

const serve = (reply: (path: string) => Response | Promise<Response>) => {
  const f = vi.fn(async (path: string, _init?: RequestInit) => reply(path))
  globalThis.fetch = f as unknown as typeof fetch
  return f
}
/** The module with nothing kept yet, and a way to use it as a component would. */
const fresh = async () => {
  vi.resetModules()
  const { useAuthedImage, MAX_IMAGES, RETRY_AFTER_MS } = await import('../useAuthedImage')
  const { useAuth } = await import('../useAuth')
  useAuth().accessToken.value = 'token-1'
  const mount = (path: Parameters<typeof useAuthedImage>[0]) => {
    const scope = effectScope()
    scopes.push(scope)
    return { ...scope.run(() => useAuthedImage(path))!, unmount: () => scope.stop() }
  }
  return { mount, MAX_IMAGES, RETRY_AFTER_MS }
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }

describe('useAuthedImage', () => {
  it('fetches with the token, and ends with a picture', async () => {
    const f = serve(image)
    const { mount } = await fresh()
    const img = mount('/music/cover/catalog/a')
    expect(img.state.value).toBe('loading')
    expect(img.src.value).toBeNull()
    await vi.waitFor(() => expect(img.state.value).toBe('ready'))
    expect(img.src.value).toBe('blob:1')
    expect(f.mock.calls[0]).toMatchObject(['/music/cover/catalog/a', { headers: { Authorization: 'Bearer token-1' } }])
  })

  it('no path is no image, and asks nobody', async () => {
    const f = serve(image)
    const { mount } = await fresh()
    for (const none of [null, undefined, '']) {
      const img = mount(none)
      expect([img.state.value, img.src.value]).toEqual(['none', null])
    }
    expect(f).not.toHaveBeenCalled()
  })

  it.each([
    ['a 404', missing],
    ['a dead connection', () => { throw new TypeError('Failed to fetch') }],
    ['a page where a picture should be', () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ])('%s ends in "none", for everyone waiting, and is not asked again', async (_name, reply) => {
    const f = serve(reply)
    const { mount } = await fresh()
    const one = mount('/c/gone')
    const two = mount('/c/gone')
    await vi.waitFor(() => expect(one.state.value).toBe('none'))
    expect([two.state.value, one.src.value, two.src.value]).toEqual(['none', null, null])
    // Rows come and go as a list scrolls: that is not a reason to ask again.
    one.unmount()
    for (let i = 0; i < 5; i++) mount('/c/gone').unmount()
    await settle()
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('a cover that was missing is asked for once more when it is shown again later', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    let up = false
    const f = serve(() => (up ? image() : missing()))
    const { mount, RETRY_AFTER_MS } = await fresh()
    const first = mount('/c/a')
    await vi.waitFor(() => expect(first.state.value).toBe('none'))
    up = true
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS)
    // Time alone does nothing; showing it does.
    expect(f).toHaveBeenCalledTimes(1)
    const later = mount('/c/a')
    await vi.waitFor(() => expect(later.state.value).toBe('ready'))
    expect(first.src.value).toBe(later.src.value)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('shares one request and one picture per path', async () => {
    const f = serve(image)
    const { mount } = await fresh()
    const rows = [mount('/c/a'), mount('/c/a'), mount('/c/a')]
    await vi.waitFor(() => expect(rows[2].state.value).toBe('ready'))
    expect(new Set(rows.map(r => r.src.value))).toEqual(new Set(['blob:1']))
    // And one that comes later has it at once.
    expect(mount('/c/a').src.value).toBe('blob:1')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('follows a path that changes, and shows nothing of the old one', async () => {
    serve(image)
    const { mount } = await fresh()
    const path = ref<string | null>('/c/a')
    const img = mount(path)
    await vi.waitFor(() => expect(img.src.value).toBe('blob:1'))
    path.value = '/c/b'
    await nextTick()
    expect([img.state.value, img.src.value]).toEqual(['loading', null])
    await vi.waitFor(() => expect(img.src.value).toBe('blob:2'))
    path.value = null
    await nextTick()
    expect([img.state.value, img.src.value]).toEqual(['none', null])
  })

  it('an answer for the old path does not land on the new one', async () => {
    const waiting = new Map<string, (r: Response) => void>()
    serve(path => new Promise<Response>(r => { waiting.set(path, r) }))
    const { mount } = await fresh()
    const path = ref('/c/slow')
    const img = mount(path)
    path.value = '/c/quick'
    await nextTick()
    waiting.get('/c/quick')!(image())
    await vi.waitFor(() => expect(img.src.value).toBe('blob:1'))
    waiting.get('/c/slow')!(image())
    await settle()
    expect(img.src.value).toBe('blob:1')
  })

  it('keeps a bounded number, dropping the ones nobody shows and revoking them', async () => {
    serve(image)
    const { mount, MAX_IMAGES } = await fresh()
    const kept = mount('/c/on-screen')
    await vi.waitFor(() => expect(kept.state.value).toBe('ready'))
    for (let i = 0; i < MAX_IMAGES + 10; i++) {
      const img = mount(`/c/${i}`)
      await vi.waitFor(() => expect(img.state.value).toBe('ready'))
      img.unmount()
    }
    // The oldest go, except the one on screen, which is older than all of them.
    expect(revoked).toHaveLength(11)
    expect(revoked).not.toContain(kept.src.value)
    expect(revoked[0]).toBe('blob:2')
  })

  it('never revokes one in use, however many there are, and drops the surplus as they go', async () => {
    serve(image)
    const { mount, MAX_IMAGES } = await fresh()
    const rows = Array.from({ length: MAX_IMAGES + 5 }, (_, i) => mount(`/c/${i}`))
    await vi.waitFor(() => expect(rows.every(r => r.state.value === 'ready')).toBe(true))
    expect(revoked).toEqual([])
    const shown = rows.map(r => r.src.value)
    for (const r of rows) r.unmount()
    expect(revoked).toEqual(shown.slice(0, 5))
  })

  it('does not count missing covers for ever either', async () => {
    const f = serve(missing)
    const { mount, MAX_IMAGES } = await fresh()
    for (let i = 0; i < MAX_IMAGES + 1; i++) {
      const img = mount(`/c/${i}`)
      await vi.waitFor(() => expect(img.state.value).toBe('none'))
      img.unmount()
    }
    f.mockClear()
    // The first was let go of, so it is new again; the last is remembered.
    mount(`/c/${MAX_IMAGES}`)
    expect(f).not.toHaveBeenCalled()
    mount('/c/0')
    expect(f).toHaveBeenCalledTimes(1)
  })
})
