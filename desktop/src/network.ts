/**
 * Which network the app uses, and whether it follows the Windows system proxy.
 *
 * Two choices, both kept in the shell's store (never in the page, which belongs
 * to a server):
 *
 *   - the adapter, by its Windows name; null means Automatic, which leaves the
 *     choice to Windows as before;
 *   - whether to follow the system proxy; on is how the app has always behaved.
 *
 * What a choice can reach is decided by what Chromium offers. The proxy is a
 * session setting and applies at once. An adapter is not a Chromium setting at
 * all, so a chosen one is carried out by a local forwarder (socksForwarder.ts)
 * that opens each TCP connection from that adapter's address. That covers the
 * app's web traffic and a call's signalling; it does not reach a call's own
 * audio and video, which WebRTC sends over UDP.
 *
 * Everything here is pure; main.ts does the Electron side.
 */
import type { NetworkInterfaceInfo } from 'os'

export interface NetworkSettings {
  /** An adapter's Windows name, or null for Automatic. */
  adapter: string | null
  systemProxy: boolean
}

export const DEFAULT_NETWORK: NetworkSettings = { adapter: null, systemProxy: true }

export interface Adapter { name: string; address: string }

/** What is actually used right now, once the saved choice meets the machine. */
export interface Effective {
  adapter: Adapter | null
  systemProxy: boolean
  /** The adapter that was chosen but is not there; null when nothing is missing. */
  missing: string | null
}

/** A Windows adapter name is short; a longer one in the file is not a real one. */
const MAX_NAME = 200

/** Read back from the store, which anything running as the user can edit. */
export const readNetwork = (stored: unknown): NetworkSettings => {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return { ...DEFAULT_NETWORK }
  const s = stored as Record<string, unknown>
  return {
    adapter: typeof s.adapter === 'string' && s.adapter.length > 0 && s.adapter.length <= MAX_NAME ? s.adapter : null,
    systemProxy: typeof s.systemProxy === 'boolean' ? s.systemProxy : DEFAULT_NETWORK.systemProxy,
  }
}

const isV4 = (i: NetworkInterfaceInfo) => (i.family as unknown) === 'IPv4' || (i.family as unknown) === 4

/**
 * The adapters worth offering: up, with an IPv4 address that is neither
 * loopback nor link-local (169.254, what Windows gives an adapter with no
 * network). One entry per adapter, by its first address. IPv4 only, because
 * the forwarder binds an IPv4 address.
 */
export const listAdapters = (ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): Adapter[] => {
  const out: Adapter[] = []
  for (const [name, infos] of Object.entries(ifaces)) {
    const found = (infos ?? []).find(i => isV4(i) && !i.internal && !i.address.startsWith('169.254.') && i.address !== '0.0.0.0')
    if (found) out.push({ name, address: found.address })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The saved choice against the adapters there now. A chosen adapter is found
 * by name and used at its current address (a DHCP lease can change it). One
 * that has gone leaves Automatic in force and is named, so the person can be told.
 * A chosen adapter goes direct: the one proxy slot Chromium has is the forwarder's.
 */
export const resolveNetwork = (settings: NetworkSettings, adapters: Adapter[]): Effective => {
  if (!settings.adapter) return { adapter: null, systemProxy: settings.systemProxy, missing: null }
  const found = adapters.find(a => a.name === settings.adapter)
  if (found) return { adapter: { ...found }, systemProxy: false, missing: null }
  return { adapter: null, systemProxy: settings.systemProxy, missing: settings.adapter }
}

/** The session's proxy setting for what is in force. */
export const proxyConfigFor = (eff: Effective, forwarderPort: number | null): Electron.ProxyConfig => {
  if (eff.adapter) {
    if (forwarderPort === null) throw new Error('A chosen adapter needs the forwarder running.')
    // Loopback addresses bypass a proxy by default, so a server on this very
    // machine is still reached directly.
    return { mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${forwarderPort}` }
  }
  return { mode: eff.systemProxy ? 'system' : 'direct' }
}

/** Whether two states need the same session setup (the missing-adapter note aside). */
export const sameEffective = (a: Effective, b: Effective): boolean =>
  a.systemProxy === b.systemProxy
  && a.adapter?.name === b.adapter?.name
  && a.adapter?.address === b.adapter?.address
