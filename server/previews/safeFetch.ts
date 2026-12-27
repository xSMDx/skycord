/**
 * The only place a link preview opens a connection.
 *
 * The guard decides whether an address may be contacted; this keeps that
 * decision true while the request runs. It connects to the approved address and
 * never to the name, so nothing is looked up a second time. A redirect is a new
 * link and is judged from the start. The server on the other end is assumed to
 * be hostile: bytes are counted as they arrive, one timer bounds each request
 * however slowly it is fed, and whatever is not being read is hung up on, never
 * drained. A fetch settles once and never rejects.
 */
import http from 'http'
import https from 'https'
import { isIP, type LookupFunction, type Socket } from 'net'
import { config } from '../config/env'
import type { FetchFail, FetchOutcome, Fetcher, FetchRequest, ReadRule } from './types'
import { approve as approvePublic, canonicalAddress } from './urlGuard'

const REQUEST_MS = 5000
const MAX_REDIRECTS = 3
const MAX_ADDRESSES = 2
const REDIRECTS = [301, 302, 303, 307, 308]
/** One less than the longest marker, so one split across two chunks is seen. */
const HEAD_TAIL = '</head'.length - 1

export const sameAddress = (a: string | undefined, b: string): boolean => {
  const first = a === undefined ? null : canonicalAddress(a)
  return first !== null && first === canonicalAddress(b)
}

type Hop = FetchOutcome | { redirect: string }
const fail = (reason: FetchFail, status?: number): FetchOutcome =>
  status === undefined ? { ok: false, reason } : { ok: false, reason, status }

/** The host is always an address already, so a look-up here would be a bug. */
const noLookup: LookupFunction = (_hostname, _options, callback) => callback(new Error('no look-up allowed'), '', 4)

export const createFetcher = (
  opts: { approve?: typeof approvePublic; requestMs?: number; ca?: string } = {},
): Fetcher => {
  const approve = opts.approve ?? approvePublic
  const requestMs = opts.requestMs ?? REQUEST_MS

  /** One request: look-up, connection (to at most two addresses) and reading. */
  const hop = (target: string, want: FetchRequest): Promise<Hop> => new Promise(settle => {
    const ms = Math.min(requestMs, want.deadline - Date.now())
    if (!(ms > 0)) return settle(fail('timeout'))

    let done = false
    let request: http.ClientRequest | undefined
    let socket: Socket | undefined
    const hangUp = () => { request?.destroy(); socket?.destroy() }
    const finish = (result: Hop) => {
      if (done) return
      done = true
      clearTimeout(timer)
      hangUp()
      settle(result)
    }
    // Not the socket's own timeout: that one restarts with every byte.
    const timer = setTimeout(() => finish(fail('timeout')), ms)

    const read = (url: URL, res: http.IncomingMessage) => {
      // These stay attached after the end: an error nobody hears ends the process.
      res.on('error', () => finish(fail('unreachable')))
      res.on('close', () => finish(fail('unreachable')))

      const status = res.statusCode ?? 0
      const location = res.headers.location
      if (REDIRECTS.includes(status) && location) {
        let next: URL
        try { next = new URL(location, url) } catch { return finish(fail('url')) }
        next.hash = ''
        return finish({ redirect: next.href })
      }
      if (status < 200 || status > 299) return finish(fail('status', status))

      const header = res.headers['content-type'] ?? ''
      const type = header.split(';')[0].trim().toLowerCase()
      if (status === 204 || !type) return finish(fail('type'))
      const encoding = (res.headers['content-encoding'] ?? '').trim().toLowerCase()
      if (encoding && encoding !== 'identity') return finish(fail('encoding'))
      const rule: ReadRule | null = want.rule(type)
      if (!rule) return finish(fail('type'))

      const declared = res.headers['content-length']
      const length = declared !== undefined && /^\d+$/.test(declared) ? Number(declared) : null
      if (rule.over === 'fail' && length !== null && length > rule.maxBytes) return finish(fail('too-big'))

      const charset = /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(header)?.[1].toLowerCase() ?? null
      const chunks: Buffer[] = []
      let size = 0
      let tail = ''
      const answer = (complete: boolean) => finish({
        ok: true, url: url.href, type, charset, length, body: Buffer.concat(chunks), complete,
      })

      res.on('data', (chunk: Buffer) => {
        if (done) return
        const over = chunk.length > rule.maxBytes - size
        const piece = over ? chunk.subarray(0, rule.maxBytes - size) : chunk
        chunks.push(piece)
        size += piece.length
        if (rule.stopAtHeadEnd) {
          // Only the new bytes are searched, so a long page costs no more per byte.
          const text = tail + piece.toString('latin1').toLowerCase()
          if (text.includes('</head') || text.includes('<body')) return answer(false)
          tail = text.slice(-HEAD_TAIL)
        }
        if (over) return rule.over === 'cut' ? answer(false) : finish(fail('too-big'))
      })
      res.on('end', () => res.complete ? answer(true) : finish(fail('unreachable')))
    }

    const connect = (url: URL, addresses: { address: string; family: 4 | 6 }[], index: number) => {
      const { address, family } = addresses[index]
      const secure = url.protocol === 'https:'
      const name = url.hostname.replace(/^\[|\]$/g, '')
      let connected = false
      let answered = false

      const options: https.RequestOptions = {
        host: address,
        family,
        lookup: noLookup,
        port: url.port || (secure ? 443 : 80),
        path: url.pathname + url.search,
        method: 'GET',
        agent: false,
        // Both are Node's defaults, pinned so a start-up flag cannot loosen them.
        maxHeaderSize: 16 * 1024,
        insecureHTTPParser: false,
        headers: {
          Host: url.host,
          'User-Agent': `Skycord/${config.version} (+link preview)`,
          Accept: want.accept,
          'Accept-Language': 'en',
          'Accept-Encoding': 'identity',
        },
        // The certificate is checked against the name, not the address dialled.
        ...(secure ? { servername: isIP(name) ? '' : name } : {}),
        ...(secure && opts.ca ? { ca: opts.ca } : {}),
      }

      const own = (secure ? https : http).request(options)
      request = own

      const lost = () => {
        if (done || request !== own || answered) return
        if (!connected && index + 1 < Math.min(addresses.length, MAX_ADDRESSES)) {
          hangUp()
          try { connect(url, addresses, index + 1) } catch { finish(fail('unreachable')) }
          return
        }
        finish(fail('unreachable'))
      }
      own.on('error', lost)
      own.on('close', lost)
      own.on('response', res => {
        answered = true
        try { read(url, res) } catch { finish(fail('unreachable')) }
      })
      own.on('socket', opened => {
        socket = opened
        opened.once('connect', () => {
          connected = true
          if (!sameAddress(opened.remoteAddress, address)) return finish(fail('blocked'))
          // Sent only now, so nothing reaches an address that was not approved.
          own.end()
        })
      })
    }

    const start = async () => {
      let asked: URL
      try { asked = new URL(target) } catch { return finish(fail('url')) }
      if (want.allowHost && !want.allowHost(asked.hostname)) return finish(fail('blocked'))
      const approved = await approve(asked)
      // The timer may have fired during the look-up; then nothing is opened.
      if (done) return
      if (!approved.ok) return finish(fail(approved.reason))
      const { url, addresses } = approved.value
      if (!addresses.length) return finish(fail('blocked'))
      connect(url, addresses, 0)
    }
    start().catch(() => finish(fail('unreachable')))
  })

  return async (url, want) => {
    try {
      let target = url
      for (let followed = 0; ; followed++) {
        const result = await hop(target, want)
        if (!('redirect' in result)) return result
        if (followed === MAX_REDIRECTS) return fail('redirects')
        target = result.redirect
      }
    } catch {
      return fail('unreachable')
    }
  }
}

export const fetchPublic: Fetcher = createFetcher()
