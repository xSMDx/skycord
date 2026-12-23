/**
 * Puts the network choice (network.ts) into force on the app's session.
 *
 * It owns the forwarder: started when an adapter is chosen and present, stopped
 * when it is not. Electron and the OS are injected, so the whole thing is tested
 * without either. `refresh` is what the app calls every little while, so an
 * adapter that vanishes (a VPN dropping, a cable pulled) is noticed and the app
 * falls back to Automatic instead of leaving every request failing.
 */
import { resolveNetwork, proxyConfigFor, sameEffective, type Adapter, type Effective, type NetworkSettings } from './network'
import type { Forwarder } from './socksForwarder'

export interface NetworkDeps {
  session: {
    setProxy(config: Electron.ProxyConfig): Promise<void>
    closeAllConnections(): Promise<void>
  }
  adapters(): Adapter[]
  start(localAddress: string, onConnectError: (code: string) => void): Promise<Forwarder>
}

export interface NetworkHealth { failures: number; lastCode: string | null }

export const createNetworkService = (deps: NetworkDeps) => {
  let settings: NetworkSettings = { adapter: null, systemProxy: true }
  let current: Effective | null = null
  let forwarder: Forwarder | null = null
  let health: NetworkHealth = { failures: 0, lastCode: null }

  const stopForwarder = async () => { const f = forwarder; forwarder = null; await f?.close() }

  const put = async (wanted: Effective): Promise<Effective> => {
    let eff = wanted
    await stopForwarder()
    health = { failures: 0, lastCode: null }
    if (eff.adapter) {
      try {
        forwarder = await deps.start(eff.adapter.address, code => { health = { failures: health.failures + 1, lastCode: code } })
      } catch {
        // No local port to listen on: the choice cannot be carried out, so it is not made.
        eff = { adapter: null, systemProxy: settings.systemProxy, missing: wanted.adapter!.name }
      }
    }
    await deps.session.setProxy(proxyConfigFor(eff, forwarder?.port ?? null))
    // Connections already open (or pooled) went the old way.
    await deps.session.closeAllConnections()
    current = eff
    return eff
  }

  return {
    /** Make this the choice, and put it into force. Resolves with what is now in force. */
    async apply(next: NetworkSettings): Promise<Effective> {
      settings = next
      return put(resolveNetwork(settings, deps.adapters()))
    },
    /** Look at the adapters again; change over only if what is in force would differ. */
    async refresh(): Promise<{ changed: boolean; effective: Effective }> {
      const wanted = resolveNetwork(settings, deps.adapters())
      if (current && sameEffective(current, wanted)) {
        // The note about a missing adapter may still change (it came back, or went).
        const note = wanted.missing
        if (current.missing !== note) current = { ...current, missing: note }
        return { changed: false, effective: current }
      }
      return { changed: true, effective: await put(wanted) }
    },
    effective: (): Effective | null => current,
    settings: (): NetworkSettings => settings,
    health: (): NetworkHealth => health,
    async close(): Promise<void> { await stopForwarder() },
  }
}

export type NetworkService = ReturnType<typeof createNetworkService>
