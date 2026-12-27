import { describe, it, expect } from 'vitest'
import { createNetworkService } from '../networkService'
import type { Adapter } from '../network'
import type { Forwarder } from '../socksForwarder'

const wifi: Adapter = { name: 'Wi-Fi', address: '10.0.0.5' }
const eth: Adapter = { name: 'Ethernet 2', address: '192.168.1.103' }

const rig = (initial: Adapter[], opts: { startFails?: boolean; slowStart?: boolean } = {}) => {
  const log: string[] = []
  const updaterLog: string[] = []
  let clock = 1_000
  let adapters = initial
  const forwarders: { address: string; name: string; closed: boolean; onError: (c: string) => void }[] = []
  const service = createNetworkService({
    sessions: [
      {
        setProxy: async c => { log.push(`proxy ${JSON.stringify(c)}`) },
        closeAllConnections: async () => { log.push('closeAll') },
      },
      // The updater's own session.
      {
        setProxy: async c => { updaterLog.push(`proxy ${JSON.stringify(c)}`) },
        closeAllConnections: async () => { updaterLog.push('closeAll') },
      },
    ],
    adapters: () => adapters,
    now: () => clock,
    start: async (address, onError, name) => {
      if (opts.startFails) throw new Error('no port')
      if (opts.slowStart) await new Promise(r => setTimeout(r, 5))
      const f = { address, name, closed: false, onError }
      forwarders.push(f)
      const fw: Forwarder = { host: '127.0.0.1', port: 4000 + forwarders.length, close: async () => { f.closed = true } }
      return fw
    },
  })
  return { service, log, updaterLog, forwarders, setAdapters: (a: Adapter[]) => { adapters = a }, advance: (ms: number) => { clock += ms } }
}

describe('the network service', () => {
  it('the untouched default at launch leaves the sessions as they are (a --proxy-server switch still works)', async () => {
    const r = rig([wifi])
    const eff = await r.service.apply({ adapter: null, systemProxy: true })
    expect(eff).toEqual({ adapter: null, systemProxy: true, missing: null })
    expect(r.log).toEqual([])
    expect(r.updaterLog).toEqual([])
    expect(r.forwarders).toHaveLength(0)
  })

  it('going back to the default later says so explicitly: system mode, on every session', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: null, systemProxy: true })
    await r.service.apply({ adapter: null, systemProxy: false })
    await r.service.apply({ adapter: null, systemProxy: true })
    expect(r.log.at(-2)).toBe('proxy {"mode":"system"}')
    expect(r.updaterLog.at(-2)).toBe('proxy {"mode":"system"}')
  })

  it('the updater\'s own session gets the same setting as the app\'s', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    expect(r.updaterLog).toEqual(r.log)
    expect(r.updaterLog[0]).toMatch(/fixed_servers.*socks5/)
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
    // The forwarder is told which adapter, so the names it looks up are asked of that adapter's DNS.
    expect(r.forwarders.map(f => f.name)).toEqual(['Wi-Fi'])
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
    // Falling back to the untouched default at launch leaves the sessions as they are.
    expect(r.log).toEqual([])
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

  it('a failure stops counting after a minute, so one stumble does not warn for ever', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    r.forwarders[0].onError('ETIMEDOUT')
    r.advance(30_000)
    r.forwarders[0].onError('ENETUNREACH')
    expect(r.service.health().failures).toBe(2)
    r.advance(45_000)
    expect(r.service.health()).toEqual({ failures: 1, lastCode: 'ENETUNREACH' })
    r.advance(30_000)
    expect(r.service.health()).toEqual({ failures: 0, lastCode: null })
  })

  it('changes that arrive together are taken one at a time: no forwarder is leaked', async () => {
    const r = rig([wifi, eth], { slowStart: true })
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    // A save and the periodic look land at once.
    r.setAdapters([wifi, eth])
    await Promise.all([
      r.service.apply({ adapter: 'Ethernet 2', systemProxy: true }),
      r.service.refresh(),
      r.service.apply({ adapter: 'Wi-Fi', systemProxy: true }),
      r.service.refresh(),
    ])
    const open = r.forwarders.filter(f => !f.closed)
    expect(open).toHaveLength(1)
    expect(open[0].address).toBe('10.0.0.5')
    // The session ends up pointed at the forwarder that is still open.
    const last = r.log.filter(l => l.startsWith('proxy')).at(-1)!
    expect(last).toContain(`:${4000 + r.forwarders.indexOf(open[0]) + 1}`)
  })

  it('close stops the forwarder', async () => {
    const r = rig([wifi])
    await r.service.apply({ adapter: 'Wi-Fi', systemProxy: true })
    await r.service.close()
    expect(r.forwarders[0].closed).toBe(true)
  })
})
