import { describe, it, expect } from 'vitest'
import { createNetworkService } from '../networkService'
import type { Adapter } from '../network'
import type { Forwarder } from '../socksForwarder'

const wifi: Adapter = { name: 'Wi-Fi', address: '10.0.0.5' }
const eth: Adapter = { name: 'Ethernet 2', address: '192.168.1.103' }

const rig = (initial: Adapter[], opts: { startFails?: boolean } = {}) => {
  const log: string[] = []
  let adapters = initial
  const forwarders: { address: string; closed: boolean; onError: (c: string) => void }[] = []
  const service = createNetworkService({
    session: {
      setProxy: async c => { log.push(`proxy ${JSON.stringify(c)}`) },
      closeAllConnections: async () => { log.push('closeAll') },
    },
    adapters: () => adapters,
    start: async (address, onError) => {
      if (opts.startFails) throw new Error('no port')
      const f = { address, closed: false, onError }
      forwarders.push(f)
      const fw: Forwarder = { host: '127.0.0.1', port: 4000 + forwarders.length, close: async () => { f.closed = true } }
      return fw
    },
  })
  return { service, log, forwarders, setAdapters: (a: Adapter[]) => { adapters = a } }
}

describe('the network service', () => {
  it('automatic with the system proxy sets system mode and starts no forwarder', async () => {
    const r = rig([wifi])
    const eff = await r.service.apply({ adapter: null, systemProxy: true })
    expect(eff).toEqual({ adapter: null, systemProxy: true, missing: null })
    expect(r.log).toEqual(['proxy {"mode":"system"}', 'closeAll'])
    expect(r.forwarders).toHaveLength(0)
  })

  it('ignoring the system proxy sets direct mode', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: null, systemProxy: false })
    expect(r.log[0]).toBe('proxy {"mode":"direct"}')
  })

  it('a chosen adapter starts the forwarder on its address and points the session at it', async () => {
    const r = rig([wifi, eth])
    const eff = await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    expect(eff.adapter).toEqual(wifi)
    expect(r.forwarders.map(f => f.address)).toEqual(['10.0.0.5'])
    expect(r.log[0]).toBe('proxy {"mode":"fixed_servers","proxyRules":"socks5://127.0.0.1:4001"}')
  })

  it('leaving the adapter stops the forwarder', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    await r.service.apply({ adapter: null, systemProxy: true })
    expect(r.forwarders[0].closed).toBe(true)
    expect(r.log.at(-2)).toBe('proxy {"mode":"system"}')
  })

  it('an adapter that is gone falls back to automatic and names it', async () => {
    const r = rig([eth])
    const eff = await r.service.apply({ adapter: 'Wi-Fi', systemProxy: false })
    expect(eff).toEqual({ adapter: null, systemProxy: false, missing: 'Wi-Fi' })
    expect(r.forwarders).toHaveLength(0)
    expect(r.log[0]).toBe('proxy {"mode":"direct"}')
  })

  it('a forwarder that cannot start also falls back, and says so', async () => {
    const r = rig([wifi], { startFails: true })
    const eff = await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    expect(eff).toEqual({ adapter: null, systemProxy: true, missing: 'Wi-Fi' })
    expect(r.log[0]).toBe('proxy {"mode":"system"}')
  })

  it('re-applying the same state does not restart anything', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    const before = r.log.length
    const res = await r.service.refresh()
    expect(res.changed).toBe(false)
    expect(r.log).toHaveLength(before)
    expect(r.forwarders).toHaveLength(1)
  })

  describe('while running', () => {
    it('notices the adapter vanishing, falls back, and comes back to it when it returns', async () => {
      const r = rig([wifi])
      await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })

      r.setAdapters([])
      const gone = await r.service.refresh()
      expect(gone.changed).toBe(true)
      expect(gone.effective).toEqual({ adapter: null, systemProxy: true, missing: 'Wi-Fi' })
      expect(r.forwarders[0].closed).toBe(true)

      r.setAdapters([wifi])
      const back = await r.service.refresh()
      expect(back.changed).toBe(true)
      expect(back.effective.adapter).toEqual(wifi)
      expect(r.forwarders).toHaveLength(2)
    })

    it('follows an address that changed', async () => {
      const r = rig([wifi])
      await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
      r.setAdapters([{ name: 'Wi-Fi', address: '10.0.0.9' }])
      const res = await r.service.refresh()
      expect(res.changed).toBe(true)
      expect(r.forwarders.at(-1)?.address).toBe('10.0.0.9')
      expect(r.forwarders[0].closed).toBe(true)
    })
  })

  it('counts connections the forwarder could not open, for the settings window to show', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    expect(r.service.health()).toEqual({ failures: 0, lastCode: null })
    r.forwarders[0].onError('ENETUNREACH')
    r.forwarders[0].onError('ECONNREFUSED')
    expect(r.service.health()).toEqual({ failures: 2, lastCode: 'ECONNREFUSED' })
    // A fresh setup starts the count again.
    await r.service.apply({ adapter: null, systemProxy: true })
    expect(r.service.health()).toEqual({ failures: 0, lastCode: null })
  })

  it('close stops the forwarder', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    await r.service.close()
    expect(r.forwarders[0].closed).toBe(true)
  })
})
