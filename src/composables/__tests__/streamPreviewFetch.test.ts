import { describe, it, expect } from 'vitest'
import { createPreviewFetcher, isPreviewOff } from '../streamPreviewFetch'

/**
 * The LIVE card's picture: fetched once when the card opens, again every
 * twenty seconds while it stays open, and never for a card that closed. The
 * request carries the person's token (an <img> cannot), so the picture comes
 * back as bytes and is shown from a blob URL; every URL made is revoked.
 */
type Call = { url: string; init: RequestInit & { headers: Record<string, string> } }

const rig = (answers: Array<{ status: number } | 'throw'> = [{ status: 200 }], token: string | null = 'tok') => {
  let next = 1
  const timers = new Map<number, { fn: () => void; ms: number }>()
  const calls: Call[] = []
  const made: string[] = []
  const revoked: string[] = []
  let n = 0
  const fetchFn = (async (url: string, init: Call['init']) => {
    calls.push({ url, init })
    const a = answers[Math.min(n++, answers.length - 1)]
    if (a === 'throw') throw new Error('offline')
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    return { ok: a.status >= 200 && a.status < 300, status: a.status, blob: async () => new Blob(['jpeg']) } as Response
  }) as unknown as typeof fetch
  const f = createPreviewFetcher({
    fetch: fetchFn,
    token: () => token,
    url: (c, u) => `/voice/stream-preview/${c}/${u}`,
    setTimer: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id },
    clearTimer: t => { timers.delete(t as number) },
    toUrl: () => { const u = `blob:${made.length + 1}`; made.push(u); return u },
    revoke: u => { revoked.push(u) },
  })
  const settle = () => new Promise(r => setTimeout(r, 0))
  const fire = async () => {
    const [id, t] = [...timers.entries()][0] ?? []
    if (id === undefined) throw new Error('no timer waiting')
    timers.delete(id)
    t!.fn()
    await settle()
  }
  return { f, calls, made, revoked, timers, settle, fire }
}

describe('createPreviewFetcher', () => {
  it('fetches once on open, with the token, and hands over the picture', async () => {
    const r = rig()
    const got: Array<string | null> = []
    r.f.open('c1', 'u1', url => got.push(url))
    await r.settle()
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0].url).toBe('/voice/stream-preview/c1/u1')
    expect(r.calls[0].init.headers.Authorization).toBe('Bearer tok')
    expect(got).toEqual(['blob:1'])
  })

  it('sends no Authorization header when there is no token', async () => {
    const r = rig([{ status: 200 }], null)
    r.f.open('c1', 'u1', () => {})
    await r.settle()
    expect(r.calls[0].init.headers.Authorization).toBeUndefined()
  })

  it('a 404 is no picture: onImage(null), and it asks again later', async () => {
    const r = rig([{ status: 404 }])
    const got: Array<string | null> = []
    r.f.open('c1', 'u1', url => got.push(url))
    await r.settle()
    expect(got).toEqual([null])
    expect(r.made).toHaveLength(0)
    expect(r.timers.size).toBe(1)
  })

  it('fetches again every twenty seconds while open', async () => {
    const r = rig()
    r.f.open('c1', 'u1', () => {})
    await r.settle()
    expect([...r.timers.values()].map(t => t.ms)).toEqual([20_000])
    await r.fire()
    expect(r.calls).toHaveLength(2)
    await r.fire()
    expect(r.calls).toHaveLength(3)
    expect(r.timers.size).toBe(1)
  })

  it('revokes the picture it replaces', async () => {
    const r = rig()
    r.f.open('c1', 'u1', () => {})
    await r.settle()
    await r.fire()
    expect(r.made).toEqual(['blob:1', 'blob:2'])
    expect(r.revoked).toEqual(['blob:1'])
  })

  it('a picture that turns into a 404 is revoked and replaced by null', async () => {
    const r = rig([{ status: 200 }, { status: 404 }])
    const got: Array<string | null> = []
    r.f.open('c1', 'u1', url => got.push(url))
    await r.settle()
    await r.fire()
    expect(got).toEqual(['blob:1', null])
    expect(r.revoked).toEqual(['blob:1'])
  })

  it('a network failure keeps what is showing, and asks again later', async () => {
    const r = rig([{ status: 200 }, 'throw'])
    const got: Array<string | null> = []
    r.f.open('c1', 'u1', url => got.push(url))
    await r.settle()
    await r.fire()
    expect(got).toEqual(['blob:1'])
    expect(r.revoked).toEqual([])
    expect(r.timers.size).toBe(1)
  })

  it('close aborts a request in flight, revokes the picture and stops asking', async () => {
    const r = rig()
    r.f.open('c1', 'u1', () => {})
    await r.settle()
    // A second request, left hanging in flight.
    await r.fire()
    r.f.open('c1', 'u1', () => {})   // reopen so a request is outstanding at close
    const signal = r.calls[r.calls.length - 1].init.signal as AbortSignal
    r.f.close()
    expect(signal.aborted).toBe(true)
    expect(r.timers.size).toBe(0)
    await r.settle()
    // Everything it made is revoked, and nothing it fetched late is shown.
    expect(new Set(r.revoked)).toEqual(new Set(r.made))
  })

  it('close with nothing open is fine', () => {
    const r = rig()
    expect(() => r.f.close()).not.toThrow()
  })

  it('a picture that arrives after close is revoked and never shown', async () => {
    let release: (v: Response) => void = () => {}
    const made: string[] = []
    const revoked: string[] = []
    const f = createPreviewFetcher({
      fetch: (() => new Promise<Response>(res => { release = res })) as unknown as typeof fetch,
      token: () => 't', url: () => '/x',
      setTimer: () => 1, clearTimer: () => {},
      toUrl: () => { const u = `blob:${made.length + 1}`; made.push(u); return u },
      revoke: u => { revoked.push(u) },
    })
    const got: Array<string | null> = []
    f.open('c', 'u', url => got.push(url))
    f.close()
    release({ ok: true, status: 200, blob: async () => new Blob(['late']) } as Response)
    await new Promise(r => setTimeout(r, 0))
    expect(got).toEqual([])
    expect(made.every(u => revoked.includes(u))).toBe(true)
  })

  it('opening for another person aborts the first request and starts over', async () => {
    const r = rig()
    const first: Array<string | null> = [], second: Array<string | null> = []
    r.f.open('c1', 'u1', url => first.push(url))
    const signal = r.calls[0].init.signal as AbortSignal
    r.f.open('c1', 'u2', url => second.push(url))
    expect(signal.aborted).toBe(true)
    await r.settle()
    expect(first).toEqual([])
    expect(second).toEqual(['blob:1'])
    expect(r.calls[1].url).toBe('/voice/stream-preview/c1/u2')
    expect(r.timers.size).toBe(1)
  })

  it('opening for another person revokes the first person\'s picture', async () => {
    const r = rig()
    r.f.open('c1', 'u1', () => {})
    await r.settle()
    r.f.open('c1', 'u2', () => {})
    expect(r.revoked).toEqual(['blob:1'])
  })
})

/**
 * A sharer who turned "Let others see a preview of my screen" off says so with
 * their voice state; the LIVE card then shows a placeholder and asks for no
 * picture. A state without the flag (an older server or client) is "on".
 */
describe('isPreviewOff', () => {
  const states = {
    'voice:c1': {
      ana: { muted: false, deafened: false, sharing: true, preview: false },
      bo:  { muted: false, deafened: false, sharing: true, preview: true },
      cy:  { muted: false, deafened: false, sharing: true },
    },
  }
  it('is off only for someone who said preview: false', () => {
    expect(isPreviewOff(states, 'c1', 'ana')).toBe(true)
  })
  it('is on for preview: true, for no flag at all, and for someone we know nothing of', () => {
    expect(isPreviewOff(states, 'c1', 'bo')).toBe(false)
    expect(isPreviewOff(states, 'c1', 'cy')).toBe(false)
    expect(isPreviewOff(states, 'c1', 'nobody')).toBe(false)
    expect(isPreviewOff(states, 'c9', 'ana')).toBe(false)
    expect(isPreviewOff({}, 'c1', 'ana')).toBe(false)
  })
})
