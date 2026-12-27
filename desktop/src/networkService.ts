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

export interface ProxySession {
  setProxy(config: Electron.ProxyConfig): Promise<void>
  closeAllConnections(): Promise<void>
}

export interface NetworkDeps {
  /**
   * Every session whose traffic the choice must cover: the app's default one, and the updater's
   * own (electron-updater keeps a session of its own, which the default one's proxy never reaches).
   */
  sessions: ProxySession[]
  adapters(): Adapter[]
  /** The time, for the failure window; injected so a test can move it. */
  now?(): number
  /** `adapterName` is for the lookups: they are asked of that adapter's own DNS. */
  start(localAddress: string, onConnectError: (code: string) => void, adapterName: string): Promise<Forwarder>
}

export interface NetworkHealth { failures: number; lastCode: string | null }

/** A failure counts for this long, so one stumble does not leave a warning up for ever. */
const FAILURE_WINDOW_MS = 60_000

export const createNetworkService = (deps: NetworkDeps) => {
  let settings: NetworkSettings = { adapter: null, systemProxy: true }
  let current: Effective | null = null
  let forwarder: Forwarder | null = null
  let failed: { at: number; code: string }[] = []
  const now = deps.now ?? Date.now
  // One change at a time. The 15-second look at the adapters and a change made in a window can
  // arrive together, and each stops and starts the forwarder.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  const stopForwarder = async () => { const f = forwarder; forwarder = null; await f?.close() }

  const isDefault = (e: Effective) => !e.adapter && e.systemProxy
  const put = async (wanted: Effective): Promise<Effective> => {
    let eff = wanted
    await stopForwarder()
    failed = []
    if (eff.adapter) {
      try {
        forwarder = await deps.start(eff.adapter.address, code => { failed.push({ at: now(), code }); if (failed.length > 200) failed.shift() }, eff.adapter.name)
      } catch {
        // No local port to listen on: the choice cannot be carried out, so it is not made.
        eff = { adapter: null, systemProxy: settings.systemProxy, missing: wanted.adapter!.name }
      }
    }
    // The very first setup, when nothing is chosen: leave the sessions as they are. Setting 'system'
    // explicitly would override a --proxy-server switch the app was started with, which the
    // untouched default honours; the app behaves exactly as it always has.
    if (!(current === null && isDefault(eff))) {
      const config = proxyConfigFor(eff, forwarder?.port ?? null)
      for (const s of deps.sessions) await s.setProxy(config)
      // Connections already open (or pooled) went the old way.
      for (const s of deps.sessions) await s.closeAllConnections()
    }
    current = eff
    return eff
  }

  return {
    /** Make this the choice, and put it into force. Resolves with what is now in force. */
    apply(next: NetworkSettings): Promise<Effective> {
      return serial(() => { settings = next; return put(resolveNetwork(settings, deps.adapters())) })
    },
    /** Look at the adapters again; change over only if what is in force would differ. */
    refresh(): Promise<{ changed: boolean; effective: Effective }> {
      return serial(async () => {
        const wanted = resolveNetwork(settings, deps.adapters())
        if (current && sameEffective(current, wanted)) {
          // The note about a missing adapter may still change (it came back, or went).
          const note = wanted.missing
          if (current.missing !== note) current = { ...current, missing: note }
          return { changed: false, effective: current }
        }
        return { changed: true, effective: await put(wanted) }
      })
    },
    effective: (): Effective | null => current,
    settings: (): NetworkSettings => settings,
    /** Connections that failed to open in the last minute. */
    health: (): NetworkHealth => {
      const t = now() - FAILURE_WINDOW_MS
      failed = failed.filter(f => f.at >= t)
      return { failures: failed.length, lastCode: failed.at(-1)?.code ?? null }
    },
    close(): Promise<void> { return serial(stopForwarder) },
  }
}

export type NetworkService = ReturnType<typeof createNetworkService>
