/**
 * Which addresses a link preview may contact.
 *
 * A member chooses the link and this server opens it, usually from a machine on
 * a home network, next to a router page and other things with no password. So
 * the judgement is made on the address a name resolves to, never on the text of
 * the link, and everything that is not plainly the public internet is refused.
 *
 * Addresses are read into numbers before they are judged, because one IPv6
 * address can be written many ways and a text prefix test misses most of them.
 *
 * Whoever connects must use one of the approved addresses and must not look the
 * name up again: a second look-up can give a different answer.
 */
import { promises as dns } from 'dns'
import { isIP, isIPv4 } from 'net'
import { networkInterfaces } from 'os'

export interface Approved { url: URL; addresses: { address: string; family: 4 | 6 }[] }
export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>

const v4Number = (ip: string): number => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0)

/** First address and prefix length of everything in IPv4 that is not public. */
const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],          // "this network", which includes localhost on Linux
  ['10.0.0.0', 8],         // private
  ['100.64.0.0', 10],      // carrier-grade NAT, other subscribers' equipment
  ['127.0.0.0', 8],        // loopback
  ['169.254.0.0', 16],     // link-local, cloud metadata among it
  ['172.16.0.0', 12],      // private
  ['192.0.0.0', 24],       // protocol assignments
  ['192.0.2.0', 24],       // documentation
  ['192.88.99.0', 24],     // 6to4 relay
  ['192.168.0.0', 16],     // private
  ['198.18.0.0', 15],      // benchmarking
  ['198.51.100.0', 24],    // documentation
  ['203.0.113.0', 24],     // documentation
  ['224.0.0.0', 4],        // multicast
  ['240.0.0.0', 4],        // reserved and broadcast
]

const v4Public = (ip: string): boolean => {
  const n = v4Number(ip)
  return !V4_BLOCKED.some(([base, bits]) => {
    const size = 2 ** (32 - bits)
    return Math.floor(n / size) === Math.floor(v4Number(base) / size)
  })
}

/** Eight 16-bit groups, or null for anything that is not an IPv6 address. */
const v6Groups = (address: string): number[] | null => {
  const zone = address.indexOf('%')
  if (zone !== -1 && zone === address.length - 1) return null
  let text = zone === -1 ? address : address.slice(0, zone)

  // A dotted IPv4 tail stands for the last two groups.
  const tail: number[] = []
  if (text.includes('.')) {
    const colon = text.lastIndexOf(':')
    const dotted = text.slice(colon + 1)
    if (colon === -1 || !isIPv4(dotted)) return null
    const n = v4Number(dotted)
    tail.push(Math.floor(n / 0x10000), n % 0x10000)
    // Keep a "::" whole; otherwise drop the colon that led to the tail.
    text = text.slice(0, text[colon - 1] === ':' ? colon + 1 : colon)
  }

  const halves = text.split('::')
  if (halves.length > 2) return null
  const read = (half: string): number[] | null => {
    if (!half) return []
    const parts = half.split(':')
    return parts.every(p => /^[0-9a-f]{1,4}$/i.test(p)) ? parts.map(p => parseInt(p, 16)) : null
  }
  const head = read(halves[0])
  const rest = halves.length === 2 ? read(halves[1]) : []
  if (!head || !rest) return null

  const given = head.length + rest.length + tail.length
  if (halves.length === 1) return given === 8 ? [...head, ...tail] : null
  if (given > 7) return null
  return [...head, ...new Array<number>(8 - given).fill(0), ...rest, ...tail]
}

/**
 * One spelling per address, so two can be compared: dotted for IPv4 (also when
 * it arrives written as IPv6), eight hex groups for IPv6. Null if unreadable.
 */
export const canonicalAddress = (address: string): string | null => {
  if (isIPv4(address)) return address
  const g = v6Groups(address)
  if (!g) return null
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.')
  }
  return g.map(x => x.toString(16)).join(':')
}

const v6Public = (canonical: string): boolean => {
  const [a, b] = canonical.split(':').map(x => parseInt(x, 16))
  if ((a & 0xe000) !== 0x2000) return false              // only 2000::/3 is public
  if (a === 0x2001 && (b & 0xfe00) === 0) return false   // 2001::/23, Teredo and ORCHID among it
  if (a === 0x2001 && b === 0x0db8) return false         // documentation
  if (a === 0x2002) return false                         // 6to4, carries any IPv4 address
  if (a === 0x3fff && (b & 0xf000) === 0) return false   // documentation
  return true
}

/** The first 64 bits of a canonical IPv6 address: the network it sits in. */
const network = (canonical: string): string => canonical.split(':').slice(0, 4).join(':')

const machineAddresses = (): Set<string> =>
  new Set(Object.values(networkInterfaces()).flatMap(list => (list ?? []).map(i => i.address)))

/** Null when the address is public, otherwise why it is not. */
export const addressBlocked = (address: string, own: ReadonlySet<string> = machineAddresses()): string | null => {
  const canonical = canonicalAddress(address)
  if (canonical === null || !isIP(address)) return 'not an IP address'
  if (!(isIPv4(canonical) ? v4Public(canonical) : v6Public(canonical))) return 'not a public address'
  // A public address of this machine still reaches whatever it listens on.
  const mine = [...own].map(canonicalAddress)
  if (mine.includes(canonical)) return 'an address of this machine'
  // Other devices at home have public IPv6 addresses too, and the router often
  // lets the devices of one home talk freely, so the whole /64 is refused.
  if (!isIPv4(canonical) && mine.some(m => m !== null && !isIPv4(m) && network(m) === network(canonical))) {
    return 'in the network of this machine'
  }
  return null
}

const systemResolve: Resolver = hostname => dns.lookup(hostname, { all: true, verbatim: true })

export const approve = async (
  raw: string | URL,
  opts: { resolve?: Resolver; own?: ReadonlySet<string> } = {},
): Promise<{ ok: true; value: Approved } | { ok: false; reason: 'url' | 'blocked' | 'dns' }> => {
  let url: URL
  try { url = new URL(typeof raw === 'string' ? raw : raw.href) } catch { return { ok: false, reason: 'url' } }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'url' }
  if (url.username || url.password) return { ok: false, reason: 'url' }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') return { ok: false, reason: 'url' }

  // URL has already turned decimal, hex and octal IPv4 into the dotted form.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host) return { ok: false, reason: 'url' }

  let answers: { address: string }[]
  if (isIP(host)) answers = [{ address: host }]
  else {
    try { answers = await (opts.resolve ?? systemResolve)(host) } catch { return { ok: false, reason: 'dns' } }
    if (!answers.length) return { ok: false, reason: 'dns' }
  }

  // Every answer, not the one that would be used: a name with one public and one
  // private address is the cheapest way round a check.
  const own = opts.own ?? machineAddresses()
  const addresses: Approved['addresses'] = []
  for (const { address } of answers) {
    if (addressBlocked(address, own) !== null) return { ok: false, reason: 'blocked' }
    addresses.push({ address, family: isIP(address) as 4 | 6 })
  }
  addresses.sort((x, y) => x.family - y.family)
  return { ok: true, value: { url, addresses } }
}
