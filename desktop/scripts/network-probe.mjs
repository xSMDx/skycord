/**
 * Does the network choice do what the Network window says? Windows' own settings are never
 * touched, and nothing is meant to appear on screen: probe-hide-windows.cjs makes every window the
 * app creates invisible as it is created (Electron has no real headless mode on Windows).
 *
 * Starts the real app four times against a seeded profile and a small HTTP server on
 * this machine's own LAN address, then asks the app's default session (the one the
 * page, the lookups and the updater share) to fetch from it:
 *
 *   1. an adapter chosen        -> the server sees THAT adapter's address as the source,
 *                                  and the proxy for an outside URL is the local forwarder;
 *      an adapter with no route -> the request is refused (the choice is enforced);
 *   2. "ignore the system proxy" -> the proxy for any URL is DIRECT;
 *   3. an adapter that is gone  -> the app falls back: no forwarder, the usual source address.
 *
 * What it cannot show: a call's own audio and video (WebRTC, UDP), which this feature
 * does not steer, and the system-proxy-ON path against a live Windows proxy (that
 * would mean changing the user's Windows settings).
 *
 *   npm run build && node scripts/network-probe.mjs
 *    */
import { createRequire } from 'module'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'fs'
import { networkInterfaces } from 'os'
import http from 'http'
import net from 'net'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const HIDE = resolve(here, 'probe-hide-windows.cjs')
const { _electron } = createRequire(resolve(root, 'package.json'))('playwright-core')

// The adapters this machine has, the same way the app lists them.
const adapters = Object.entries(networkInterfaces()).flatMap(([name, list]) => {
  const a = (list ?? []).find(i => (i.family === 'IPv4' || i.family === 4) && !i.internal && !i.address.startsWith('169.254.'))
  return a ? [{ name, address: a.address }] : []
})
if (adapters.length < 2) { console.log('Needs a machine with two network adapters; this one has', adapters.length); process.exit(2) }
if (process.argv[2] && !adapters.find(a => a.name === process.argv[2])) { console.log('No such adapter. Have:', adapters.map(a => a.name).join(', ')); process.exit(2) }

// The server: listens everywhere, answers with the address the connection came from.
const server = http.createServer((req, res) => { res.end(req.socket.remoteAddress.replace('::ffff:', '')) })
await new Promise(r => server.listen(0, '0.0.0.0', r))
const port = server.address().port
// The server is reached at one adapter's own address ("good"). A connection that leaves from
// that same address works. A connection from another adapter's address is refused by Windows when
// it has no route there (a virtual switch, a VPN with no way to this LAN): that refusal is the
// proof that the choice is enforced and not silently ignored.
const attempt = (from, to) => new Promise(resolve => {
  const s = net.connect({ host: to.address, port, localAddress: from.address, timeout: 2000 })
  s.once('connect', () => { s.destroy(); resolve('ok') })
  s.once('error', e => resolve(e.code)); s.once('timeout', () => { s.destroy(); resolve('timeout') })
})
let good = null
for (const g of adapters) if ((!process.argv[2] || g.name === process.argv[2]) && await attempt(g, g) === 'ok') { good = g; break }
if (!good) { console.log('No adapter can reach its own address.'); server.close(); process.exit(2) }
let bad = null
for (const c of adapters) if (c !== good && await attempt(c, good) === 'ENETUNREACH') { bad = c; break }
const target = `http://${good.address}:${port}/`

const run = async (label, network) => {
  const dir = resolve(root, '.probe', `profile-network-${label}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'skycord.json'), JSON.stringify({ instanceOrigin: target.slice(0, -1), network }))
  const app = await _electron.launch({ args: ['-r', HIDE, '.', `--user-data-dir=${dir}`], cwd: root })
  try {
    // The choice is put in force while the app starts (an adapter's DNS servers are read first), and
    // launch() returns before that is done: wait for it, as the first window does.
    if (network.adapter) for (let i = 0; i < 60; i++) { if (!(await app.evaluate(({ session }) => session.defaultSession.resolveProxy('https://example.com/'), null)).startsWith('DIRECT')) break; await new Promise(r => setTimeout(r, 250)) }
    let seen = null, error = null
    try { seen = await app.evaluate(async ({ net }, url) => (await net.fetch(url)).text(), target) } catch (e) { error = String(e.message) }
    const viaOutside = await app.evaluate(({ session }) => session.defaultSession.resolveProxy('https://example.com/'), null)
    const viaLoopback = await app.evaluate(({ session }) => session.defaultSession.resolveProxy('http://127.0.0.1:1/'), null)
    // The updater keeps its own session; the choice has to reach it too.
    const viaUpdater = await app.evaluate(({ session }) => session.fromPartition('electron-updater').resolveProxy('https://example.com/'), null)
    return { seen, error, viaOutside, viaLoopback, viaUpdater }
  } finally { await app.close() }
}

const results = []
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`) }

const a1 = await run('adapter', { adapter: good.name, systemProxy: true })
check(`chosen adapter "${good.name}": the request goes out from its address`, a1.seen === good.address, `server saw ${a1.seen}, expected ${good.address}`)
check('...through the local forwarder', /^SOCKS5? 127\.0\.0\.1:\d+/.test(a1.viaOutside), a1.viaOutside)
check("...and the updater's own session uses it too", a1.viaUpdater === a1.viaOutside, a1.viaUpdater)
check("this machine's own loopback still bypasses it", a1.viaLoopback === 'DIRECT', a1.viaLoopback)

if (bad) {
  const a2 = await run('wrong', { adapter: bad.name, systemProxy: true })
  check(`chosen adapter "${bad.name}" (no route to the server): the request is refused, not sent another way`, a2.error?.includes('SOCKS_CONNECTION_FAILED') && !a2.seen, a2.error ?? `server saw ${a2.seen}`)
} else console.log('SKIP  no adapter here lacks a route to the server, so "enforced, not ignored" is not shown')

const d = await run('direct', { adapter: null, systemProxy: false })
check('system proxy ignored -> DIRECT', d.viaOutside === 'DIRECT' && d.seen === good.address, `${d.viaOutside}, server saw ${d.seen}`)

const g = await run('gone', { adapter: 'No Such Adapter', systemProxy: false })
check('an adapter that is gone falls back to Automatic', !/SOCKS/.test(g.viaOutside) && !!g.seen, `proxy ${g.viaOutside}, server saw ${g.seen}`)

// Live change, through the real preload and IPC: no saved server, so the picker is on screen. Its
// page calls skycordPicker.network.save() — the call the shield makes — and the session must
// change at once, without a relaunch, and the choice must reach the store file.
{
  const dir = resolve(root, '.probe', 'profile-network-live')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const app = await _electron.launch({ args: ['-r', HIDE, '.', `--user-data-dir=${dir}`], cwd: root })
  try {
    // Run in the picker page's own (main) world, where the preload's bridge lives.
    const inPicker = (code) => app.evaluate(async ({ webContents }, code) => {
      for (let i = 0; i < 100; i++) {
        const wc = webContents.getAllWebContents().find(w => w.getURL().endsWith('picker.html') || w.getURL().includes('picker.html?'))
        if (wc) return wc.executeJavaScript(code)
        await new Promise(r => setTimeout(r, 100))
      }
      throw new Error('the picker never appeared')
    }, code)
    const proxyOf = (partition) => app.evaluate(({ session }, p) => (p ? session.fromPartition(p) : session.defaultSession).resolveProxy('https://example.com/'), partition ?? null)
    const stored = () => JSON.parse(readFileSync(resolve(dir, 'skycord.json'), 'utf8')).network
    const save = (n) => inPicker(`window.skycordPicker.network.save(${JSON.stringify(n)}).then(v => v && v.inForce)`)

    const first = await inPicker('window.skycordPicker.network.state().then(v => v && v.inForce)')
    check('the picker page can read the state through the real bridge', !!first && first.adapter === null && first.systemProxy === true, JSON.stringify(first))

    const d1 = await save({ adapter: null, systemProxy: false })
    check('saving "skip the system proxy" flips the live session to DIRECT, no relaunch', d1?.systemProxy === false && (await proxyOf()) === 'DIRECT', JSON.stringify(d1))
    check('...and writes it to the store file', stored()?.systemProxy === false && stored()?.adapter === null, JSON.stringify(stored()))

    const ad = await save({ adapter: good.name, systemProxy: false })
    const live = await proxyOf()
    check(`saving the adapter "${good.name}" flips the live session to the forwarder`, ad?.adapter === good.name && /^SOCKS5? 127\.0\.0\.1:\d+/.test(live), live)
    check("...for the updater's session too", (await proxyOf('electron-updater')) === live, await proxyOf('electron-updater'))
    check('...and stores the adapter by name', stored()?.adapter === good.name, JSON.stringify(stored()))

    // A name that is not an adapter on this machine is refused by the main process.
    const bogus = await inPicker(`window.skycordPicker.network.save({ adapter: 'Not An Adapter', systemProxy: true }).then(v => v && v.saved)`)
    check('an adapter the machine does not have is refused', bogus?.adapter === good.name && stored()?.adapter === good.name, JSON.stringify(bogus))

    const back = await save({ adapter: null, systemProxy: true })
    check('going back to Automatic puts the system mode back, live', back?.adapter === null && !/SOCKS/.test(await proxyOf()), await proxyOf())
  } finally { await app.close() }
}

server.close()
process.exit(results.every(Boolean) ? 0 : 1)
