/**
 * Names, asked the way the connection will be made.
 *
 * With an adapter chosen, Skycord's connections leave from that adapter's address. The name of
 * the server has to be looked up the same way: from that adapter, of that adapter's own DNS
 * servers. The system resolver would ask whichever servers Windows ranks first, and with a VPN
 * up those are the VPN's: some answer every name with a made-up address that only the VPN's own
 * adapter understands, others answer from the far end of the tunnel. Either way the connection
 * then goes to an address the chosen adapter cannot reach and the app simply does not open.
 *
 * Only the lookups the forwarder makes are covered. A call's own media does its own thing.
 */
import dns from 'dns'
import net from 'net'
import { execFile } from 'child_process'

/** Reads the IPv4 DNS servers out of what PowerShell printed for one adapter. */
export const parseDnsServers = (raw: string): string[] => {
  const text = raw.trim()
  if (!text) return []
  let value: unknown
  try { value = JSON.parse(text) } catch { return [] }
  const list = Array.isArray(value) ? value : [value]
  return list.filter((v): v is string => typeof v === 'string' && net.isIPv4(v))
}

type Run = (file: string, args: string[], env: Record<string, string | undefined>) => Promise<string>

const runPowerShell: Run = (file, args, env) => new Promise((resolve, reject) => {
  execFile(file, args, { env, windowsHide: true, timeout: 6000, maxBuffer: 64 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
})

/**
 * The adapter's DNS servers, as Windows has them. The adapter's name goes in through the
 * environment, never into the command text, so no name can become part of a command.
 */
export const readAdapterDns = async (adapter: string, run: Run = runPowerShell): Promise<string[]> => {
  try {
    const out = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command',
        'Get-DnsClientServerAddress -AddressFamily IPv4 -InterfaceAlias $env:SKYCORD_ADAPTER | Select-Object -ExpandProperty ServerAddresses | ConvertTo-Json -Compress'],
      { ...process.env, SKYCORD_ADAPTER: adapter },
    )
    return parseDnsServers(out)
  } catch {
    return []
  }
}

const systemLookup = async (host: string) => (await dns.promises.lookup(host, { family: 4 })).address

export interface AdapterLookupDeps {
  /** The adapter's own DNS servers (a promise: reading them takes a moment, and the forwarder need not wait); none means the system resolver is used as before. */
  servers: string[] | Promise<string[]>
  /** The address the adapter has now: the queries leave from it. */
  localAddress?: string
  /** Asks `servers`, from the adapter. Injected by a test. */
  resolve4?: (host: string) => Promise<string[]>
  system?: (host: string) => Promise<string>
  now?: () => number
}

const ANSWER_FOR_MS = 60_000
const SILENT_FOR_MS = 30_000

export const createAdapterLookup = (deps: AdapterLookupDeps): ((host: string) => Promise<string>) => {
  const system = deps.system ?? systemLookup
  const now = deps.now ?? Date.now
  let resolve4 = deps.resolve4
  let servers: string[] | null = null
  const ask = async (host: string) => {
    if (!resolve4) {
      const resolver = new dns.promises.Resolver({ timeout: 1200, tries: 2 })
      if (deps.localAddress) resolver.setLocalAddress(deps.localAddress)
      resolver.setServers(servers!)
      resolve4 = (h: string) => resolver.resolve4(h)
    }
    return resolve4(host)
  }
  const known = new Map<string, { address: string; until: number }>()
  // When the adapter's DNS has just failed to answer, the next connections do not each wait for it
  // again: they go straight to Windows for a while, then it is tried once more.
  let silentUntil = 0

  return async (host: string) => {
    servers ??= await deps.servers
    if (servers.length === 0) return system(host)
    const key = host.toLowerCase()
    const hit = known.get(key)
    if (hit && hit.until > now()) return hit.address
    if (silentUntil > now()) return system(host)
    try {
      const [address] = await ask(host)
      if (address) {
        known.set(key, { address, until: now() + ANSWER_FOR_MS })
        if (known.size > 500) known.delete(known.keys().next().value as string)
        return address
      }
    } catch { /* the adapter's DNS did not answer: ask Windows, as before */ }
    silentUntil = now() + SILENT_FOR_MS
    return system(host)
  }
}
