/**
 * The address rules of link previews, with a made-up resolver: no test here
 * looks a name up or opens a connection.
 */
import { describe, it, expect, vi } from 'vitest'
import { isIP } from 'net'
import { networkInterfaces } from 'os'
import { addressBlocked, approve } from '../previews/urlGuard'

const nobody: ReadonlySet<string> = new Set()

describe('addressBlocked', () => {
  it.each([
    '0.0.0.0', '10.0.0.0', '10.255.255.255', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.255.255',
    '169.254.169.254', '172.16.0.0', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.88.99.1', '192.168.0.1',
    '198.18.0.1', '198.19.255.255', '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', '::127.0.0.1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:0:127.0.0.1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '100::1', 'fc00::1', 'fd12::1', 'fe80::1', 'fe80::1%eth0', 'fec0::1',
    'ff02::1', '2001::1', '2001:20::1', '2001:db8::1', '2002:7f00:1::1', '3fff::1', 'not-an-ip', '',
    // Other notations and the far ends of the special blocks.
    '0:0:0:0:0:ffff:7f00:0001', '0000:0000:0000:0000:0000:0000:0000:0001', '::FFFF:A9FE:A9FE',
    '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff', '2001:0DB8:ffff::', '3fff:fff:ffff::1', '1fff::1', '4000::1',
    '010.0.0.1', '127.1', '2130706433', ' 1.1.1.1', '1.1.1.1 ', '[::1]',
  ])('blocks %j', address => {
    expect(addressBlocked(address, nobody)).toEqual(expect.any(String))
  })

  it.each([
    '1.1.1.1', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0',
    '192.167.255.255', '198.17.255.255', '198.20.0.0', '223.255.255.255', '2606:4700::1111',
    '2A00:1450:4001::1', '::ffff:1.1.1.1', '2001:200::1', '2001:db9::1', '2003::1', '3fff:1000::1',
  ])('allows %j', address => {
    expect(addressBlocked(address, nobody)).toBeNull()
  })

  it.each([
    '1::', '::1:2:3:4:5:6:7', '1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:8', '1:2:3:4:5:6:1.2.3.4', '::1.2.3.4',
    '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7', '1::2::3', ':::', ':1', '1:', '12345::', 'g::', '1.2.3.4::',
    '::1.2.3', '::1.2.3.256', '1:2:3:4:5:6:7:1.2.3.4', '1:2:3:4::5:6:7:8', '::01.2.3.4', 'fe80::1%',
  ])('reads %j as an address exactly when Node does', address => {
    expect(addressBlocked(address, nobody) === 'not an IP address').toBe(isIP(address) === 0)
  })

  it('blocks this machine in any notation', () => {
    expect(addressBlocked('1.2.3.4', new Set(['1.2.3.4']))).not.toBeNull()
    expect(addressBlocked('::ffff:1.2.3.4', new Set(['1.2.3.4']))).not.toBeNull()
    expect(addressBlocked('::ffff:102:304', new Set(['1.2.3.4']))).not.toBeNull()
    expect(addressBlocked('1.2.3.4', new Set(['::FFFF:1.2.3.4']))).not.toBeNull()
    expect(addressBlocked('2a00:1450:0:0:0:0:0:1', new Set(['2A00:1450::1']))).not.toBeNull()
    expect(addressBlocked('1.2.3.5', new Set(['1.2.3.4']))).toBeNull()
  })

  it('by default blocks every address of this machine', () => {
    for (const list of Object.values(networkInterfaces())) {
      for (const i of list ?? []) expect(addressBlocked(i.address)).not.toBeNull()
    }
  })
})

describe('approve', () => {
  const answers = (...list: string[]) => vi.fn(async () => list.map(address => ({ address, family: isIP(address) })))
  const run = (raw: string | URL, resolve = answers('1.1.1.1')) => approve(raw, { resolve, own: nobody })

  it.each([
    'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://127.1/', 'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
  ])('blocks %s without a look-up', async raw => {
    const resolve = answers('1.1.1.1')
    expect(await run(raw, resolve)).toEqual({ ok: false, reason: 'blocked' })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('takes a public literal without a look-up', async () => {
    const resolve = answers('10.0.0.1')
    const got = await run('http://[2606:4700::1111]/', resolve)
    expect(got.ok && got.value.addresses).toEqual([{ address: '2606:4700::1111', family: 6 }])
    expect(resolve).not.toHaveBeenCalled()
  })

  it.each([
    ['a name for loopback', 'http://localhost/', ['127.0.0.1']],
    ['one public and one private answer', 'http://a.example/', ['1.1.1.1', '192.168.1.1']],
    ['a private IPv6 answer beside a public one', 'http://a.example/', ['1.1.1.1', 'fd00::1']],
    ['an answer that is no address', 'http://a.example/', ['b.example']],
  ])('blocks %s', async (_name, raw, list) => {
    expect(await run(raw, answers(...list))).toEqual({ ok: false, reason: 'blocked' })
  })

  it('says dns for no answers and for a resolver that throws', async () => {
    expect(await run('http://a.example/', answers())).toEqual({ ok: false, reason: 'dns' })
    expect(await run('http://a.example/', vi.fn(async () => { throw new Error('ENOTFOUND') })))
      .toEqual({ ok: false, reason: 'dns' })
  })

  it.each([
    'ftp://a.example/', 'file:///etc/passwd', 'http://a.example:8080/', 'https://a.example:22/',
    'http://u:p@a.example/', 'http://u@a.example/', 'http://:p@a.example/', 'not a url',
  ])('says url for %s', async raw => {
    const resolve = answers('1.1.1.1')
    expect(await run(raw, resolve)).toEqual({ ok: false, reason: 'url' })
    expect(resolve).not.toHaveBeenCalled()
  })

  it.each(['https://a.example:443/x?y#z', 'http://a.example/', 'http://a.example:443/', 'https://a.example:80/'])(
    'allows %s', async raw => {
      const got = await run(new URL(raw))
      expect(got.ok && got.value.url.href).toBe(new URL(raw).href)
    })

  it('puts IPv4 answers first and takes the family from the address', async () => {
    const resolve = vi.fn(async () => [
      { address: '2606:4700::1111', family: 4 }, { address: '1.1.1.1', family: 6 }, { address: '1.0.0.1', family: 0 },
    ])
    const got = await approve('http://a.example/', { resolve, own: nobody })
    expect(got.ok && got.value.addresses).toEqual([
      { address: '1.1.1.1', family: 4 }, { address: '1.0.0.1', family: 4 }, { address: '2606:4700::1111', family: 6 },
    ])
    expect(resolve).toHaveBeenCalledWith('a.example')
  })

  it('blocks a name that points at this machine', async () => {
    const got = await approve('http://a.example/', { resolve: answers('1.1.1.1'), own: new Set(['1.1.1.1']) })
    expect(got).toEqual({ ok: false, reason: 'blocked' })
  })
})

describe("this machine's own IPv6 network", () => {
  const own: ReadonlySet<string> = new Set(['2a00:1450:4001:2::10'])
  const why = 'in the network of this machine'

  it.each([
    '2a00:1450:4001:2::11',
    '2a00:1450:4001:0002:0000:0000:0000:0011',
    '2A00:1450:4001:2:FFFF:FFFF:FFFF:FFFF',
    '2a00:1450:4001:2::',
  ])('blocks the neighbour %s', address => {
    expect(addressBlocked(address, own)).toBe(why)
  })

  it('allows the next /64, one bit away', () => {
    expect(addressBlocked('2a00:1450:4001:3::10', own)).toBeNull()
  })

  it('gives the own address itself its own reason, also beside another one of its network', () => {
    expect(addressBlocked('2a00:1450:4001:2::10', own)).toBe('an address of this machine')
    const two = new Set(['2a00:1450:4001:2::99', '2a00:1450:4001:2::10'])
    expect(addressBlocked('2a00:1450:4001:2::10', two)).toBe('an address of this machine')
  })

  it('reads an own address that carries a zone', () => {
    expect(addressBlocked('2a00:1450:4001:2::11', new Set(['2a00:1450:4001:2::10%12']))).toBe(why)
  })

  it.each([['1.2.3.4'], ['fe80::1'], ['fe80::1%eth0'], ['::1'], ['::ffff:1.2.3.4'], ['garbage']])(
    'still allows an ordinary address when the machine has only %s', mine => {
      expect(addressBlocked('2606:4700::1111', new Set([mine]))).toBeNull()
    })

  it('blocks a name that points into it', async () => {
    const resolve = async () => [{ address: '2a00:1450:4001:2::11', family: 6 }]
    expect(await approve('http://a.example/', { resolve, own })).toEqual({ ok: false, reason: 'blocked' })
  })
})
