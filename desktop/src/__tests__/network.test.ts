import { describe, it, expect } from 'vitest'
import { readNetwork, listAdapters, resolveNetwork, proxyConfigFor, sameEffective, DEFAULT_NETWORK } from '../network'

type Ifaces = Parameters<typeof listAdapters>[0]
const v4 = (address: string, internal = false) => ({ address, family: 'IPv4' as const, internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` })
const v6 = (address: string) => ({ address, family: 'IPv6' as const, internal: false, netmask: 'ffff::', mac: '00:00:00:00:00:00', cidr: `${address}/64`, scopeid: 0 })

const ifaces: Ifaces = {
  'Ethernet 2': [v6('fe80::1'), v4('192.168.1.103')],
  'Wi-Fi': [v4('10.0.0.5')],
  'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)],
  'vEthernet (Default Switch)': [v4('169.254.10.2')],
  'Only v6': [v6('2001:db8::1')],
  'Unplugged': undefined,
}

describe('readNetwork', () => {
  it('defaults to automatic with the system proxy on, which is how the app behaved before', () => {
    expect(readNetwork(undefined)).toEqual({ adapter: null, systemProxy: true })
    expect(DEFAULT_NETWORK).toEqual({ adapter: null, systemProxy: true })
  })

  it('reads back what was saved', () => {
    expect(readNetwork({ adapter: 'Wi-Fi', systemProxy: false })).toEqual({ adapter: 'Wi-Fi', systemProxy: false })
  })

  it('does not trust the file: wrong types fall back to the defaults', () => {
    for (const bad of [null, 5, 'x', [], { adapter: 5, systemProxy: 'no' }, { adapter: '', systemProxy: null }]) {
      expect(readNetwork(bad)).toEqual({ adapter: null, systemProxy: true })
    }
  })

  it('caps an adapter name that is absurdly long', () => {
    expect(readNetwork({ adapter: 'a'.repeat(500) }).adapter).toBeNull()
  })
})

describe('listAdapters', () => {
  it('lists each usable adapter once, by name and IPv4 address', () => {
    expect(listAdapters(ifaces)).toEqual([
      { name: 'Ethernet 2', address: '192.168.1.103' },
      { name: 'Wi-Fi', address: '10.0.0.5' },
    ])
  })

  it('leaves out loopback, link-local and adapters with no IPv4 address', () => {
    const names = listAdapters(ifaces).map(a => a.name)
    expect(names).not.toContain('Loopback Pseudo-Interface 1')
    expect(names).not.toContain('vEthernet (Default Switch)')
    expect(names).not.toContain('Only v6')
    expect(names).not.toContain('Unplugged')
  })

  it('accepts the numeric family older Node versions report', () => {
    const old = { Eth: [{ ...v4('10.1.1.1'), family: 4 as unknown as 'IPv4' }] } as Ifaces
    expect(listAdapters(old)).toEqual([{ name: 'Eth', address: '10.1.1.1' }])
  })
})

describe('resolveNetwork', () => {
  const adapters = listAdapters(ifaces)

  it('automatic follows the saved proxy choice', () => {
    expect(resolveNetwork({ adapter: null, systemProxy: true }, adapters))
      .toEqual({ adapter: null, systemProxy: true, missing: null })
    expect(resolveNetwork({ adapter: null, systemProxy: false }, adapters))
      .toEqual({ adapter: null, systemProxy: false, missing: null })
  })

  it('a chosen adapter that is there is used, with its current address, and goes direct', () => {
    expect(resolveNetwork({ adapter: 'Wi-Fi', systemProxy: true }, adapters))
      .toEqual({ adapter: { name: 'Wi-Fi', address: '10.0.0.5' }, systemProxy: false, missing: null })
  })

  it('a chosen adapter that has gone falls back to automatic and says which one', () => {
    expect(resolveNetwork({ adapter: 'USB Ethernet', systemProxy: false }, adapters))
      .toEqual({ adapter: null, systemProxy: false, missing: 'USB Ethernet' })
  })
})

describe('proxyConfigFor', () => {
  it('system mode is what the app did before', () => {
    expect(proxyConfigFor({ adapter: null, systemProxy: true, missing: null }, null)).toEqual({ mode: 'system' })
  })

  it('ignoring the system proxy connects directly', () => {
    expect(proxyConfigFor({ adapter: null, systemProxy: false, missing: null }, null)).toEqual({ mode: 'direct' })
  })

  it('a chosen adapter sends traffic through the local forwarder', () => {
    const eff = { adapter: { name: 'Wi-Fi', address: '10.0.0.5' }, systemProxy: false, missing: null }
    expect(proxyConfigFor(eff, 4455)).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:4455' })
  })

  it('refuses an adapter with no forwarder to carry it', () => {
    const eff = { adapter: { name: 'Wi-Fi', address: '10.0.0.5' }, systemProxy: false, missing: null }
    expect(() => proxyConfigFor(eff, null)).toThrow()
  })
})

describe('sameEffective', () => {
  const a = { adapter: { name: 'Wi-Fi', address: '10.0.0.5' }, systemProxy: false, missing: null }
  it('is true for the same adapter, address and proxy choice', () => {
    expect(sameEffective(a, { ...a, adapter: { ...a.adapter } })).toBe(true)
  })
  it('notices a changed address, adapter or proxy choice', () => {
    expect(sameEffective(a, { ...a, adapter: { name: 'Wi-Fi', address: '10.0.0.6' } })).toBe(false)
    expect(sameEffective(a, { adapter: null, systemProxy: true, missing: null })).toBe(false)
    expect(sameEffective({ adapter: null, systemProxy: true, missing: null }, { adapter: null, systemProxy: false, missing: null })).toBe(false)
  })
  it('ignores the note about a missing adapter', () => {
    expect(sameEffective({ adapter: null, systemProxy: true, missing: 'X' }, { adapter: null, systemProxy: true, missing: null })).toBe(true)
  })
})
