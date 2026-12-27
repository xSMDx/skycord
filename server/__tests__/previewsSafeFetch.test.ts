/**
 * The fetcher against real servers on 127.0.0.1. The approval step is replaced
 * by one that points made-up hosts at those servers, so the address and port
 * rules belong to previewsUrlGuard.test.ts and not here.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import http from 'http'
import https from 'https'
import net from 'net'
import type { AddressInfo, Socket } from 'net'
import { createFetcher, fetchPublic, sameAddress } from '../previews/safeFetch'
import { approve } from '../previews/urlGuard'
import type { FetchRequest, ReadRule } from '../previews/types'
import { TEST_CERT, TEST_KEY } from './fixtures/previews-tls'

type Approve = typeof approve
interface Running { port: number; sockets: Socket[]; requests: string[] }

const open: { server: net.Server; sockets: Socket[] }[] = []

afterEach(async () => {
  for (const { server, sockets } of open.splice(0)) {
    for (const s of sockets) s.destroy()
    await new Promise(done => server.close(done))
  }
})

const listen = async (server: net.Server): Promise<Running> => {
  const running: Running = { port: 0, sockets: [], requests: [] }
  server.on('connection', (s: Socket) => { running.sockets.push(s); s.on('error', () => {}) })
  server.on('request', (req: http.IncomingMessage) => { running.requests.push(req.url ?? '') })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  open.push({ server, sockets: running.sockets })
  running.port = (server.address() as AddressInfo).port
  return running
}
const serve = (handler: http.RequestListener) => listen(http.createServer(handler))

const closed = (s: Socket): Promise<unknown> =>
  s.destroyed ? Promise.resolve() : new Promise(done => s.once('close', done))

/** Stands in for the guard: every name leads to the test server's port. */
const to = (port: number | Record<string, number>, addresses = ['127.0.0.1']): Approve => async raw => {
  const url = new URL(String(raw))
  const target = typeof port === 'number' ? port : port[url.hostname]
  if (target === undefined) return { ok: false, reason: 'blocked' }
  url.port = String(target)
  return { ok: true, value: { url, addresses: addresses.map(address => ({ address, family: net.isIP(address) as 4 | 6 })) } }
}

const page: ReadRule = { maxBytes: 512 * 1024, over: 'cut', stopAtHeadEnd: true }
const ask = (rule: ReadRule | null = page, more: Partial<FetchRequest> = {}): FetchRequest =>
  ({ accept: 'text/html', rule: () => rule, deadline: Date.now() + 10_000, ...more })

const html = (res: http.ServerResponse, body: string, headers: http.OutgoingHttpHeaders = {}) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8', 'content-length': Buffer.byteLength(body), ...headers })
  res.end(body)
}
const redirect = (res: http.ServerResponse, location: string, status = 302) => {
  res.writeHead(status, { location })
  res.end()
}
const get = (server: Running, path = '/', rule: ReadRule | null = page, more: Partial<FetchRequest> = {}, requestMs?: number) =>
  createFetcher({ approve: to(server.port), requestMs })(`http://a.example${path}`, ask(rule, more))

const timed = async <T>(work: Promise<T>): Promise<[T, number]> => {
  const start = Date.now()
  return [await work, Date.now() - start]
}

describe('reading', () => {
  it('reads a small page', async () => {
    const s = await serve((_q, res) => html(res, '<title>hi</title>', { 'content-type': 'Text/HTML; Charset="UTF-8"' }))
    const got = await get(s, '/x?y=1')
    expect(got).toMatchObject({ ok: true, url: `http://a.example:${s.port}/x?y=1`, type: 'text/html', charset: 'utf-8', complete: true })
    expect(got.ok && got.body.toString()).toBe('<title>hi</title>')
    expect(got.ok && got.length).toBe(17)
    expect(s.requests).toEqual(['/x?y=1'])
  })

  it('reads an answer in chunks to its end', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write('a')
      setTimeout(() => res.end('b'), 20)
    })
    const got = await get(s)
    expect(got.ok && [got.body.toString(), got.length, got.complete]).toEqual(['ab', null, true])
  })

  it('stops at the end of head', async () => {
    const s = await serve((_q, res) => html(res, `<head></HEAD>${'x'.repeat(5 * 1024 * 1024)}`))
    const got = await get(s)
    expect(got.ok && got.complete).toBe(false)
    expect(got.ok && got.body.length).toBeLessThan(100_000)
  })

  it.each([['</he', 'ad>'], ['<bo', 'dy>']])('stops when </head is split over two chunks (%s + %s)', async (a, b) => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write(`<head>${a}`)
      setTimeout(() => res.write(b), 30)   // never ended: only the marker can finish it
    })
    const got = await get(s, '/', page, {}, 1000)
    expect(got.ok && got.body.toString()).toBe(`<head>${a}${b}`)
  })

  it('cuts a page over the cap', async () => {
    const s = await serve((_q, res) => html(res, 'x'.repeat(5000)))
    const got = await get(s, '/', { maxBytes: 1000, over: 'cut' })
    expect(got.ok && [got.body.length, got.complete, got.length]).toEqual([1000, false, 5000])
  })

  it('takes a body of exactly the cap', async () => {
    const s = await serve((_q, res) => html(res, 'x'.repeat(1000)))
    const got = await get(s, '/', { maxBytes: 1000, over: 'fail' })
    expect(got.ok && [got.body.length, got.complete]).toEqual([1000, true])
  })

  it('fails a picture over the cap', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.write('x'.repeat(5000))          // chunked, so no length is declared
    })
    expect(await get(s, '/', { maxBytes: 1000, over: 'fail' })).toEqual({ ok: false, reason: 'too-big' })
    await closed(s.sockets[0])
  })

  it('refuses by declared length without reading', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': '10000000' })
      res.flushHeaders()                   // not one byte of body ever comes
    })
    const [got, ms] = await timed(get(s, '/', { maxBytes: 1000, over: 'fail' }))
    expect(got).toEqual({ ok: false, reason: 'too-big' })
    expect(ms).toBeLessThan(1000)
  })
})

describe('refusing', () => {
  it('403 page is not a result', async () => {
    const s = await serve((_q, res) => { res.writeHead(403, { 'content-type': 'text/html' }); res.end('<title>Checking</title>') })
    expect(await get(s)).toEqual({ ok: false, reason: 'status', status: 403 })
  })

  it.each([300, 304, 404, 500, 302])('answers status for %i without a Location', async status => {
    const s = await serve((_q, res) => { res.writeHead(status); res.end() })
    expect(await get(s)).toEqual({ ok: false, reason: 'status', status })
  })

  it('refuses an unwanted type and closes the connection', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'application/zip' })
      res.write('x')                       // never ended
    })
    expect(await get(s, '/', null)).toEqual({ ok: false, reason: 'type' })
    await closed(s.sockets[0])
  })

  it('refuses no content type and 204', async () => {
    const s = await serve((q, res) => {
      res.writeHead(q.url === '/empty' ? 204 : 200, q.url === '/empty' ? { 'content-type': 'text/html' } : {})
      res.end()
    })
    expect(await get(s, '/')).toEqual({ ok: false, reason: 'type' })
    expect(await get(s, '/empty')).toEqual({ ok: false, reason: 'type' })
  })

  it.each(['gzip', 'br', 'identity, gzip'])('refuses a compressed answer: %s', async encoding => {
    const s = await serve((_q, res) => html(res, 'x', { 'content-encoding': encoding }))
    expect(await get(s)).toEqual({ ok: false, reason: 'encoding' })
  })

  it('accepts identity', async () => {
    const s = await serve((_q, res) => html(res, 'x', { 'content-encoding': 'Identity' }))
    expect((await get(s)).ok).toBe(true)
  })

  it('by default refuses this machine before connecting', async () => {
    const s = await serve((_q, res) => html(res, 'x'))
    expect(await fetchPublic('http://127.0.0.1/', ask())).toEqual({ ok: false, reason: 'blocked' })
    expect(await fetchPublic(`http://127.0.0.1:${s.port}/`, ask())).toEqual({ ok: false, reason: 'url' })
    expect(s.sockets).toHaveLength(0)
  })
})

describe('what is sent', () => {
  it('sends no cookie, referrer or authorization', async () => {
    let seen: http.IncomingHttpHeaders = {}
    let method = ''
    const s = await serve((q, res) => { seen = q.headers; method = q.method ?? ''; html(res, 'x') })
    await get(s)
    const allowed = ['host', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'connection']
    expect(Object.keys(seen).filter(name => !allowed.includes(name))).toEqual([])
    expect(method).toBe('GET')
    expect(seen).toMatchObject({
      host: `a.example:${s.port}`, accept: 'text/html', 'accept-language': 'en', 'accept-encoding': 'identity',
      connection: 'close', 'user-agent': expect.stringMatching(/^Skycord\/\S+ \(\+link preview\)$/),
    })
  })

  it('hangs up on a server that wants to keep the connection', async () => {
    const s = await serve((_q, res) => {
      res.shouldKeepAlive = true
      html(res, 'x', { connection: 'keep-alive', 'content-length': 1 })
    })
    expect((await get(s)).ok).toBe(true)
    await closed(s.sockets[0])
  })
})

describe('time', () => {
  it('gives up on a server that never answers', async () => {
    const s = await serve(() => {})
    const [got, ms] = await timed(get(s, '/', page, {}, 200))
    expect(got).toEqual({ ok: false, reason: 'timeout' })
    expect(ms).toBeLessThan(1000)
    await closed(s.sockets[0])
  })

  it('gives up on a server that drips one byte at a time', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      const drip = setInterval(() => res.write('x'), 50)
      res.on('close', () => clearInterval(drip))
    })
    const [got, ms] = await timed(get(s, '/', page, {}, 300))
    expect(got).toEqual({ ok: false, reason: 'timeout' })
    expect(ms).toBeLessThan(1000)
    await closed(s.sockets[0])
  })

  it('never runs past the deadline', async () => {
    const s = await serve(() => {})
    const [got, ms] = await timed(get(s, '/', page, { deadline: Date.now() + 200 }))
    expect(got).toEqual({ ok: false, reason: 'timeout' })
    expect(ms).toBeLessThan(1000)
  })

  it('does nothing at all after the deadline', async () => {
    const approval = vi.fn(to(1))
    const got = await createFetcher({ approve: approval })('http://a.example/', ask(page, { deadline: Date.now() - 1 }))
    expect(got).toEqual({ ok: false, reason: 'timeout' })
    expect(approval).not.toHaveBeenCalled()
  })

  it('covers a look-up that never ends', async () => {
    const [got, ms] = await timed(createFetcher({ approve: () => new Promise(() => {}), requestMs: 200 })('http://a.example/', ask()))
    expect(got).toEqual({ ok: false, reason: 'timeout' })
    expect(ms).toBeLessThan(1000)
  })

  it('opens no connection for a look-up that answers late', async () => {
    const s = await serve((_q, res) => html(res, 'x'))
    const late: Approve = async raw => {
      await new Promise(done => setTimeout(done, 200))
      return to(s.port)(raw)
    }
    expect(await createFetcher({ approve: late, requestMs: 100 })('http://a.example/', ask()))
      .toEqual({ ok: false, reason: 'timeout' })
    await new Promise(done => setTimeout(done, 250))
    expect(s.sockets).toHaveLength(0)
  })
})

describe('redirects', () => {
  const chain = () => serve((q, res) => {
    const n = Number((q.url ?? '/0').slice(1))
    if (n > 0) redirect(res, `/${n - 1}`, [301, 303, 307, 308][n % 4])
    else html(res, 'end')
  })

  it('follows three redirects, not four', async () => {
    const s = await chain()
    expect(await get(s, '/3')).toMatchObject({ ok: true, url: `http://a.example:${s.port}/0` })
    s.requests.length = 0
    expect(await get(s, '/4')).toEqual({ ok: false, reason: 'redirects' })
    expect(s.requests).toEqual(['/4', '/3', '/2', '/1'])
  })

  it('relative redirect', async () => {
    const s = await serve((q, res) => {
      if (q.url === '/a/b') redirect(res, '../c?d=1#e')
      else html(res, 'x')
    })
    expect(await get(s, '/a/b')).toMatchObject({ ok: true, url: `http://a.example:${s.port}/c?d=1` })
  })

  it('judges every redirect again', async () => {
    const second = await serve((_q, res) => html(res, 'secret'))
    const first = await serve((_q, res) => redirect(res, `http://b.example:${second.port}/`))
    const approval = vi.fn<Approve>(async raw => new URL(String(raw)).hostname === 'a.example'
      ? to(first.port)(raw)
      : { ok: false, reason: 'blocked' })
    expect(await createFetcher({ approve: approval })('http://a.example/', ask())).toEqual({ ok: false, reason: 'blocked' })
    expect(approval).toHaveBeenCalledTimes(2)
    expect(second.sockets).toHaveLength(0)
  })

  it('checks allowHost on a redirect', async () => {
    const second = await serve((_q, res) => html(res, 'x'))
    const first = await serve((_q, res) => redirect(res, 'http://b.example/'))
    const approval = vi.fn(to({ 'a.example': first.port, 'b.example': second.port }))
    const got = await createFetcher({ approve: approval })(
      'http://a.example/', ask(page, { allowHost: host => host === 'a.example' }))
    expect(got).toEqual({ ok: false, reason: 'blocked' })
    expect(approval).toHaveBeenCalledTimes(1)
    expect(second.sockets).toHaveLength(0)
  })

  it('does not read the body of a redirect', async () => {
    const s = await serve((q, res) => {
      if (q.url !== '/') return html(res, 'x')
      res.writeHead(302, { location: '/next' })
      const flood = setInterval(() => res.write('x'.repeat(64 * 1024)), 5)
      res.on('close', () => clearInterval(flood))
    })
    const [got, ms] = await timed(get(s))
    expect(got.ok).toBe(true)
    expect(ms).toBeLessThan(1000)
    await closed(s.sockets[0])
  })

  it('answers url for a Location that cannot be read', async () => {
    const s = await serve((_q, res) => redirect(res, 'http://['))
    expect(await get(s)).toEqual({ ok: false, reason: 'url' })
  })
})

describe('connecting', () => {
  it.each([
    ['::ffff:1.2.3.4', '1.2.3.4', true],
    ['2A00:1450:0:0:0:0:0:1', '2a00:1450::1', true],
    ['1.2.3.4', '1.2.3.4', true],
    ['1.2.3.4', '1.2.3.5', false],
    ['::1', '127.0.0.1', false],
    [undefined, '1.2.3.4', false],
    ['nonsense', 'nonsense', false],
  ])('a socket that is not where it should be: sameAddress(%s, %s) is %s', (a, b, same) => {
    expect(sameAddress(a, b)).toBe(same)
  })

  // Nothing listens on ::1 at the test port, so the first address refuses.
  it('tries the second address when the first refuses', async () => {
    const s = await serve((_q, res) => html(res, 'x'))
    const got = await createFetcher({ approve: to(s.port, ['::1', '127.0.0.1']) })('http://a.example/', ask())
    expect(got.ok).toBe(true)
  })

  it('tries no third address', async () => {
    const s = await serve((_q, res) => html(res, 'x'))
    const got = await createFetcher({ approve: to(s.port, ['::1', '::1', '127.0.0.1']) })('http://a.example/', ask())
    expect(got).toEqual({ ok: false, reason: 'unreachable' })
    expect(s.sockets).toHaveLength(0)
  })

  it('does not try again once connected', async () => {
    const s = await serve((q) => { q.socket.destroy() })
    const got = await createFetcher({ approve: to(s.port, ['127.0.0.1', '127.0.0.1']) })('http://a.example/', ask())
    expect(got).toEqual({ ok: false, reason: 'unreachable' })
    expect(s.sockets).toHaveLength(1)
  })

  it.each([['with a declared length', { 'content-length': '100' }], ['in chunks', {}]])(
    'hangs up half way %s', async (_name, headers) => {
      const s = await serve((_q, res) => {
        res.writeHead(200, { 'content-type': 'text/html', ...headers })
        res.write('0123456789', () => res.socket?.destroy())
      })
      expect(await get(s)).toEqual({ ok: false, reason: 'unreachable' })
    })

  it('stays quiet when the server resets after the cut', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write('x'.repeat(100), () => setTimeout(() => res.socket?.resetAndDestroy(), 20))
    })
    expect((await get(s, '/', { maxBytes: 10, over: 'cut' })).ok).toBe(true)
    await new Promise(done => setTimeout(done, 60))
  })

  const raw = (answer: string) => listen(net.createServer(s => { s.once('data', () => s.write(answer)) }))

  it.each([
    ['a flood of headers', `HTTP/1.1 200 OK\r\n${'x-a: 1234567890\r\n'.repeat(5000)}\r\n`],
    ['a protocol switch', 'HTTP/1.1 101 Switching Protocols\r\nupgrade: x\r\nconnection: upgrade\r\n\r\n'],
    ['not HTTP', 'SSH-2.0-something\r\n\r\n'],
  ])('gives up at once on %s', async (_name, answer) => {
    const s = await raw(answer)
    const [got, ms] = await timed(get(s))
    expect(got).toEqual({ ok: false, reason: 'unreachable' })
    expect(ms).toBeLessThan(1000)
    await closed(s.sockets[0])
  })

  it('never rejects, whatever the caller or the guard throws', async () => {
    const s = await serve((_q, res) => html(res, 'x'))
    const boom = () => { throw new Error('boom') }
    const failed = { ok: false, reason: 'unreachable' }
    expect(await get(s, '/', page, { rule: boom })).toEqual(failed)
    expect(await get(s, '/', page, { allowHost: boom })).toEqual(failed)
    expect(await get(s, '/', page, { accept: 'a\r\nCookie: x' })).toEqual(failed)
    expect(await createFetcher({ approve: async () => boom() })('http://a.example/', ask())).toEqual(failed)
    expect(await createFetcher()('not a url', ask())).toEqual({ ok: false, reason: 'url' })
  })
})

describe('https', () => {
  const secure = async () => {
    const seen: { name?: string | false | null; host?: string }[] = []
    const s = await listen(https.createServer({ cert: TEST_CERT, key: TEST_KEY }, (q, res) => {
      seen.push({ name: (q.socket as import('tls').TLSSocket & { servername?: string }).servername, host: q.headers.host })
      html(res, 'safe')
    }))
    return { ...s, port: s.port, seen }
  }

  it('asks by name over https', async () => {
    const s = await secure()
    const got = await createFetcher({ approve: to(s.port), ca: TEST_CERT })('https://a.example/', ask())
    expect(got.ok && got.body.toString()).toBe('safe')
    expect(s.seen).toEqual([{ name: 'a.example', host: `a.example:${s.port}` }])
  })

  it('refuses a certificate for another name', async () => {
    const s = await secure()
    const got = await createFetcher({ approve: to(s.port), ca: TEST_CERT })('https://b.example/', ask())
    expect(got).toEqual({ ok: false, reason: 'unreachable' })
    expect(s.seen).toEqual([])
  })

  it('refuses a certificate nobody vouches for', async () => {
    const s = await secure()
    const got = await createFetcher({ approve: to(s.port) })('https://a.example/', ask())
    expect(got).toEqual({ ok: false, reason: 'unreachable' })
  })
})
