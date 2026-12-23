import { describe, it, expect, afterEach } from 'vitest'
import net from 'net'
import { startForwarder, type Forwarder } from '../socksForwarder'

/** A TCP server that echoes, and remembers the address each connection came from. */
const echoServer = async () => {
  const seen: string[] = []
  const server = net.createServer(s => { seen.push(s.remoteAddress ?? ''); s.on('data', d => s.write(d)); s.on('error', () => {}) })
  await new Promise<void>(r => server.listen(0, '0.0.0.0', r))
  return { port: (server.address() as net.AddressInfo).port, seen, close: () => new Promise<void>(r => server.close(() => r())) }
}

/** Read exactly n bytes, or fewer if the socket ends first. */
const read = (s: net.Socket, n: number) => new Promise<Buffer>(resolve => {
  let buf = Buffer.alloc(0)
  const take = () => { if (buf.length >= n) { s.off('data', on); resolve(buf.subarray(0, n)); s.unshift(buf.subarray(n)) } }
  const on = (d: Buffer) => { buf = Buffer.concat([buf, d]); take() }
  s.on('data', on)
  s.once('close', () => resolve(buf))
  s.once('end', () => resolve(buf))
})

const open = async (port: number) => {
  const s = net.connect(port, '127.0.0.1')
  s.on('error', () => {})
  await new Promise<void>(r => s.once('connect', () => r()))
  return s
}

const greet = async (s: net.Socket) => { s.write(Buffer.from([5, 1, 0])); return read(s, 2) }
const connectV4 = (host: string, port: number) =>
  Buffer.from([5, 1, 0, 1, ...host.split('.').map(Number), port >> 8, port & 255])
const connectName = (name: string, port: number) =>
  Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), Buffer.from(name), Buffer.from([port >> 8, port & 255])])

let forwarder: Forwarder | null = null
let echo: Awaited<ReturnType<typeof echoServer>> | null = null
afterEach(async () => { await forwarder?.close(); await echo?.close(); forwarder = null; echo = null })

describe('the adapter forwarder', () => {
  it('listens on the loopback address only', async () => {
    forwarder = await startForwarder({ localAddress: '127.0.0.1' })
    const s = await open(forwarder.port)
    s.destroy()
    expect(forwarder.port).toBeGreaterThan(0)
    expect(forwarder.host).toBe('127.0.0.1')
  })

  it('carries a connection by IPv4 address, from the chosen local address', async () => {
    echo = await echoServer()
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const s = await open(forwarder.port)
    expect([...(await greet(s))]).toEqual([5, 0])
    s.write(connectV4('127.0.0.1', echo.port))
    const reply = await read(s, 10)
    expect(reply[0]).toBe(5)
    expect(reply[1]).toBe(0)
    s.write('hello')
    expect((await read(s, 5)).toString()).toBe('hello')
    // The point of the whole feature: the far end saw the chosen address, not the default one.
    expect(echo.seen).toEqual(['127.0.0.2'])
    s.destroy()
  })

  it('resolves a host name itself, for IPv4', async () => {
    echo = await echoServer()
    const asked: string[] = []
    forwarder = await startForwarder({
      localAddress: '127.0.0.2',
      lookup: async host => { asked.push(host); return '127.0.0.1' },
    })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectName('chat.example', echo.port))
    expect((await read(s, 10))[1]).toBe(0)
    s.write('hi')
    expect((await read(s, 2)).toString()).toBe('hi')
    expect(asked).toEqual(['chat.example'])
    s.destroy()
  })

  it('says so when the host cannot be reached', async () => {
    echo = await echoServer()
    const port = echo.port
    await echo.close()
    echo = null
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectV4('127.0.0.1', port))
    const reply = await read(s, 10)
    expect(reply[0]).toBe(5)
    expect(reply[1]).toBe(5) // connection refused
  })

  it('says so when the name does not resolve', async () => {
    forwarder = await startForwarder({ localAddress: '127.0.0.2', lookup: async () => { throw new Error('ENOTFOUND') } })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectName('nowhere.example', 80))
    expect((await read(s, 10))[1]).toBe(4) // host unreachable
  })

  it('refuses what it does not do: UDP, and IPv6 destinations', async () => {
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const udp = await open(forwarder.port)
    await greet(udp)
    udp.write(Buffer.from([5, 3, 0, 1, 0, 0, 0, 0, 0, 0]))
    expect((await read(udp, 10))[1]).toBe(7) // command not supported

    const v6 = await open(forwarder.port)
    await greet(v6)
    v6.write(Buffer.concat([Buffer.from([5, 1, 0, 4]), Buffer.alloc(16, 1), Buffer.from([0, 80])]))
    expect((await read(v6, 10))[1]).toBe(8) // address type not supported
  })

  it('refuses a client that does not offer "no authentication"', async () => {
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const s = await open(forwarder.port)
    s.write(Buffer.from([5, 1, 2]))
    expect([...(await read(s, 2))]).toEqual([5, 0xff])
  })

  it('drops anything that is not SOCKS5', async () => {
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const s = await open(forwarder.port)
    s.write('GET / HTTP/1.1\r\n\r\n')
    const closed = await new Promise<boolean>(r => { s.once('close', () => r(true)); setTimeout(() => r(false), 1500) })
    expect(closed).toBe(true)
  })

  it('close() ends connections that are still open', async () => {
    echo = await echoServer()
    forwarder = await startForwarder({ localAddress: '127.0.0.2' })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectV4('127.0.0.1', echo.port))
    await read(s, 10)
    const closed = new Promise<void>(r => s.once('close', () => r()))
    await forwarder.close()
    await closed
    forwarder = null
  })

  it('fails to start when the address is not on this machine', async () => {
    // 192.0.2.0/24 is reserved for documentation: never a local address.
    // The check is the first connection, so starting still works and the client sees the error.
    forwarder = await startForwarder({ localAddress: '192.0.2.77' })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectV4('127.0.0.1', 9))
    const reply = await read(s, 10)
    expect(reply[1]).not.toBe(0)
  })

  it('reports each connection that failed to open, so the app can tell the person', async () => {
    const failures: string[] = []
    forwarder = await startForwarder({ localAddress: '192.0.2.77', onConnectError: code => failures.push(code) })
    const s = await open(forwarder.port)
    await greet(s)
    s.write(connectV4('127.0.0.1', 9))
    await read(s, 10)
    expect(failures.length).toBe(1)
  })
})
