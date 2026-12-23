/**
 * A tiny SOCKS5 forwarder on the loopback address, whose outgoing connections
 * leave from one chosen local address.
 *
 * Chromium has no "use this network adapter" setting, so the app points its
 * session at this forwarder (network.ts) and the forwarder does the one thing
 * Chromium cannot: open each outgoing TCP connection from the address of the
 * adapter the person chose. Windows picks the route from the source address,
 * so the traffic leaves by that adapter (checked in scripts/network-probe.mjs).
 *
 * What it is NOT: it carries TCP only (HTTP, WebSocket, the signalling of a
 * call). UDP and everything WebRTC sends over it never comes here, and
 * host-name lookups are made by the system resolver, not through the adapter.
 * IPv4 only, because the bound address is IPv4.
 *
 * It accepts the CONNECT command with no authentication and nothing else, and
 * only ever listens on 127.0.0.1.
 */
import net from 'net'
import dns from 'dns'

export interface ForwarderOptions {
  /** The local IPv4 address every outgoing connection is bound to. */
  localAddress: string
  /** Turns a host name into an IPv4 address. The system resolver by default. */
  lookup?: (host: string) => Promise<string>
  /** Called with the error code of each connection that could not be opened. */
  onConnectError?: (code: string) => void
  /** How long to wait for a connection to open, in ms. */
  connectTimeoutMs?: number
}

export interface Forwarder {
  host: '127.0.0.1'
  port: number
  close(): Promise<void>
}

const systemLookup = async (host: string) => (await dns.promises.lookup(host, { family: 4 })).address

// SOCKS5 reply codes (RFC 1928).
const FAILURE = 1, NET_UNREACHABLE = 3, HOST_UNREACHABLE = 4, REFUSED = 5, TTL_EXPIRED = 6, NO_COMMAND = 7, NO_ADDRESS_TYPE = 8

const replyFor = (code: string | undefined): number => {
  switch (code) {
    case 'ECONNREFUSED': return REFUSED
    case 'ENETUNREACH': return NET_UNREACHABLE
    case 'EHOSTUNREACH': case 'ETIMEDOUT': case 'ENOTFOUND': case 'EADDRNOTAVAIL': return HOST_UNREACHABLE
    default: return FAILURE
  }
}

const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])

/** What a complete request holds, or null while more bytes are due. */
type Request = { cmd: number; host: string | null; port: number; atyp: number; used: number }
const parseRequest = (b: Buffer): Request | null => {
  if (b.length < 5) return null
  const atyp = b[3]
  let host: string | null = null
  let end: number
  if (atyp === 1) { end = 4 + 4; if (b.length < end + 2) return null; host = `${b[4]}.${b[5]}.${b[6]}.${b[7]}` }
  else if (atyp === 3) { end = 5 + b[4]; if (b.length < end + 2) return null; host = b.subarray(5, end).toString('utf8') }
  else if (atyp === 4) { end = 4 + 16; if (b.length < end + 2) return null }
  else return { cmd: b[1], host: null, port: 0, atyp, used: b.length }
  return { cmd: b[1], host, port: b.readUInt16BE(end), atyp, used: end + 2 }
}

export const startForwarder = async (opts: ForwarderOptions): Promise<Forwarder> => {
  const lookup = opts.lookup ?? systemLookup
  const timeoutMs = opts.connectTimeoutMs ?? 15_000
  const sockets = new Set<net.Socket>()

  const server = net.createServer(client => {
    sockets.add(client)
    client.setNoDelay(true)
    client.on('close', () => sockets.delete(client))
    // A client that never finishes its handshake must not sit here for ever.
    client.setTimeout(10_000, () => client.destroy())
    client.on('error', () => client.destroy())

    let stage: 'greeting' | 'request' | 'connecting' | 'open' = 'greeting'
    let buf = Buffer.alloc(0)

    const refuse = (code: number) => { client.end(reply(code)) }

    const connect = async (req: Request) => {
      stage = 'connecting'
      let address: string
      try {
        address = net.isIPv4(req.host!) ? req.host! : await lookup(req.host!)
      } catch {
        opts.onConnectError?.('ENOTFOUND')
        refuse(HOST_UNREACHABLE)
        return
      }
      if (client.destroyed) return
      const upstream = net.connect({ host: address, port: req.port, localAddress: opts.localAddress })
      sockets.add(upstream)
      upstream.setNoDelay(true)
      upstream.on('close', () => { sockets.delete(upstream); client.destroy() })
      const timer = setTimeout(() => { opts.onConnectError?.('ETIMEDOUT'); upstream.destroy(); if (!client.destroyed) refuse(TTL_EXPIRED) }, timeoutMs)
      upstream.once('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        if (stage === 'open') { client.destroy(); return }
        opts.onConnectError?.(err.code ?? 'EUNKNOWN')
        if (!client.destroyed) refuse(replyFor(err.code))
      })
      upstream.once('connect', () => {
        clearTimeout(timer)
        if (client.destroyed) { upstream.destroy(); return }
        stage = 'open'
        client.setTimeout(0)
        client.write(reply(0))
        // Bytes the client sent along with its request go on ahead.
        if (buf.length) upstream.write(buf)
        buf = Buffer.alloc(0)
        client.pipe(upstream)
        upstream.pipe(client)
        upstream.on('error', () => client.destroy())
      })
    }

    client.on('data', (chunk: Buffer) => {
      if (stage === 'open' || stage === 'connecting') {
        // Early data, before the connection is up: kept for it.
        if (stage === 'connecting') buf = Buffer.concat([buf, chunk])
        return
      }
      buf = Buffer.concat([buf, chunk])
      if (buf.length > 600) { client.destroy(); return }
      if (stage === 'greeting') {
        if (buf[0] !== 5) { client.destroy(); return }
        if (buf.length < 2 || buf.length < 2 + buf[1]) return
        const offered = [...buf.subarray(2, 2 + buf[1])]
        if (!offered.includes(0)) { client.end(Buffer.from([5, 0xff])); return }
        buf = buf.subarray(2 + buf[1])
        client.write(Buffer.from([5, 0]))
        stage = 'request'
      }
      if (stage === 'request') {
        if (!buf.length) return
        if (buf[0] !== 5) { client.destroy(); return }
        const req = parseRequest(buf)
        if (!req) return
        buf = buf.subarray(req.used)
        if (req.cmd !== 1) { refuse(NO_COMMAND); return }
        if (req.host === null) { refuse(NO_ADDRESS_TYPE); return }
        void connect(req)
      }
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })

  return {
    host: '127.0.0.1',
    port: (server.address() as net.AddressInfo).port,
    close: () => new Promise<void>(resolve => {
      for (const s of sockets) s.destroy()
      sockets.clear()
      server.close(() => resolve())
    }),
  }
}
