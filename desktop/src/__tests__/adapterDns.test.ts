import { describe, expect, it } from 'vitest'
import { createAdapterLookup, parseDnsServers, readAdapterDns } from '../adapterDns'

// With an adapter chosen the name has to be asked the way the connection will be made: from that
// adapter, of that adapter's own DNS servers. A VPN that rewrites DNS (a fake address for every
// name, or an answer from the far end) otherwise sends the connection somewhere the adapter cannot go.

describe('parseDnsServers', () => {
  it('reads one server, a list, and nothing', () => {
    expect(parseDnsServers('"8.8.8.8"')).toEqual(['8.8.8.8'])
    expect(parseDnsServers('["192.168.1.1","8.8.4.4"]')).toEqual(['192.168.1.1', '8.8.4.4'])
    expect(parseDnsServers('')).toEqual([])
    expect(parseDnsServers('  \r\n')).toEqual([])
  })
  it('keeps only IPv4 servers and ignores anything that is not an address', () => {
    expect(parseDnsServers('["fe80::1","1.1.1.1","not an address",12]')).toEqual(['1.1.1.1'])
    expect(parseDnsServers('{"a":1}')).toEqual([])
    expect(parseDnsServers('garbage {')).toEqual([])
  })
})

describe('readAdapterDns', () => {
  it('asks Windows for that adapter, handing the name over as data, never in the command', async () => {
    const seen: { file: string; args: string[]; env: Record<string, string | undefined> }[] = []
    const run = async (file: string, args: string[], env: Record<string, string | undefined>) => { seen.push({ file, args, env }); return '["10.0.0.1"]' }
    const nasty = `Eth"; Remove-Item C:\\ #`
    expect(await readAdapterDns(nasty, run)).toEqual(['10.0.0.1'])
    expect(seen).toHaveLength(1)
    expect(seen[0].env.SKYCORD_ADAPTER).toBe(nasty)
    expect(seen[0].args.join(' ')).not.toContain(nasty)
    expect(seen[0].args.join(' ')).toContain('Get-DnsClientServerAddress')
  })
  it('gives no servers when Windows cannot say', async () => {
    expect(await readAdapterDns('Ethernet', async () => { throw new Error('boom') })).toEqual([])
  })
})

describe('createAdapterLookup', () => {
  const rig = (opts: { servers?: string[]; answer?: string[] | Error; system?: string | Error } = {}) => {
    const log: string[] = []
    let t = 1_000
    const lookup = createAdapterLookup({
      servers: opts.servers ?? ['192.168.1.1'],
      resolve4: async host => {
        log.push(`adapter:${host}`)
        const a = opts.answer ?? ['203.0.113.42']
        if (a instanceof Error) throw a
        return a
      },
      system: async host => {
        log.push(`system:${host}`)
        if (opts.system instanceof Error) throw opts.system
        return typeof opts.system === 'string' ? opts.system : '198.18.0.7'
      },
      now: () => t,
    })
    return { lookup, log, advance: (ms: number) => { t += ms } }
  }

  it('asks the adapter\'s own DNS, not the system resolver', async () => {
    const r = rig()
    expect(await r.lookup('ir.example.test')).toBe('203.0.113.42')
    expect(r.log).toEqual(['adapter:ir.example.test'])
  })

  it('uses the system resolver when the adapter has no DNS servers', async () => {
    const r = rig({ servers: [] })
    expect(await r.lookup('ir.example.test')).toBe('198.18.0.7')
    expect(r.log).toEqual(['system:ir.example.test'])
  })

  it('falls back to the system resolver when the adapter\'s DNS fails or says nothing', async () => {
    const down = rig({ answer: Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }) })
    expect(await down.lookup('a.test')).toBe('198.18.0.7')
    expect(down.log).toEqual(['adapter:a.test', 'system:a.test'])
    const empty = rig({ answer: [] })
    expect(await empty.lookup('a.test')).toBe('198.18.0.7')
  })

  it('fails when both ways fail', async () => {
    const r = rig({ answer: new Error('no'), system: new Error('no either') })
    await expect(r.lookup('a.test')).rejects.toThrow('no either')
  })

  it('remembers an answer for a minute, so a page of requests asks once', async () => {
    const r = rig()
    await r.lookup('a.test'); await r.lookup('a.test'); await r.lookup('a.test')
    expect(r.log).toEqual(['adapter:a.test'])
    r.advance(61_000)
    await r.lookup('a.test')
    expect(r.log).toEqual(['adapter:a.test', 'adapter:a.test'])
  })

  it('does not remember a fallback answer', async () => {
    const r = rig({ answer: new Error('no') })
    await r.lookup('a.test')
    r.advance(31_000)
    await r.lookup('a.test')
    expect(r.log.filter(l => l.startsWith('adapter'))).toHaveLength(2)
  })

  it('after the adapter\'s DNS fails, the next connections go straight to Windows for half a minute, then it is tried again', async () => {
    const r = rig({ answer: new Error('no') })
    await r.lookup('a.test')
    await r.lookup('b.test'); await r.lookup('c.test')
    expect(r.log).toEqual(['adapter:a.test', 'system:a.test', 'system:b.test', 'system:c.test'])
    r.advance(31_000)
    await r.lookup('d.test')
    expect(r.log.slice(4)).toEqual(['adapter:d.test', 'system:d.test'])
  })

  it('takes the servers when they arrive, so the forwarder never waits to start', async () => {
    const log: string[] = []
    const lookup = createAdapterLookup({
      servers: new Promise<string[]>(res => setTimeout(() => res(['192.168.1.1']), 5)),
      resolve4: async h => { log.push('adapter:' + h); return ['203.0.113.9'] },
      system: async h => { log.push('system:' + h); return '198.18.0.7' },
    })
    expect(await lookup('a.test')).toBe('203.0.113.9')
    expect(log).toEqual(['adapter:a.test'])
  })

  it('is not case sensitive about the name', async () => {
    const r = rig()
    await r.lookup('A.Test'); await r.lookup('a.test')
    expect(r.log).toHaveLength(1)
  })
})
