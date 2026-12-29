/**
 * The real app for an end-to-end script: starts the API and Vite from this
 * checkout (or E2E_ROOT, to watch an older build fail the same checks) on a
 * database of its own, which it empties first, opens a headless browser, and
 * stops everything again. The scripts say what to do with it.
 *
 * Needs MongoDB on 127.0.0.1:27017 and playwright-core (PLAYWRIGHT_CORE=<path
 * to the package>), driving E2E_CHROME_CHANNEL (msedge, chrome).
 * Ports: E2E_API_PORT (3961), E2E_WEB_PORT (4511). E2E_SHOTS=<folder> saves
 * pictures.
 */
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import mongoose from 'mongoose'
import { io } from 'socket.io-client'

const require = createRequire(import.meta.url)
const root = process.env.E2E_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const API_PORT = Number(process.env.E2E_API_PORT ?? 3961)
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4511)
const API = `http://127.0.0.1:${API_PORT}`
const WEB = `http://localhost:${WEB_PORT}`
const SHOTS = process.env.E2E_SHOTS || null
export const PASSWORD = 'E2ePass123!'

export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const waitFor = async (fn, ms, every = 100) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(every)
  }
  return last
}

/** The phones every slice is checked on: three widths, each in Dark and in Light, one with reduced motion. */
export const PHONES = [360, 390, 430].flatMap(width => ['dark', 'light'].map(theme => ({
  size: `${width} ${theme}`, phone: true, viewport: { width, height: 844 }, light: theme === 'light',
  reducedMotion: width === 430 && theme === 'light' ? 'reduce' : undefined,
})))
export const COMPUTER = { size: '1280 dark', phone: false, viewport: { width: 1280, height: 800 }, light: false }

const results = []
export const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`)
}

const children = []
const startProcess = (args, env) => {
  const child = spawn('npx', args, { cwd: root, env: { ...process.env, ...env }, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const tail = []
  const keep = d => { tail.push(...String(d).split(/\r?\n/).filter(Boolean)); tail.splice(0, Math.max(0, tail.length - 40)) }
  child.stdout.on('data', keep)
  child.stderr.on('data', keep)
  children.push(child)
  return tail
}
const stopProcesses = () => {
  for (const child of children) {
    if (child.exitCode !== null) continue
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGTERM')
    } catch { /* already gone */ }
  }
}
const httpUp = async url => { try { return (await fetch(url)).status < 500 } catch { return false } }

const startApp = async (name, env = {}) => {
  const mongo = `mongodb://127.0.0.1:27017/sykord_e2e_phone_${name}`
  await mongoose.connect(mongo)
  await mongoose.connection.dropDatabase()
  const dir = path.join(tmpdir(), `skycord-e2e-${name}-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  console.log(`starting the API and Vite from ${root}`)
  const apiTail = startProcess(['ts-node', '--project', 'tsconfig.server.json', '--transpile-only', 'server/index.ts'], {
    NODE_ENV: 'development', PORT: String(API_PORT), API_PORT: String(API_PORT), MONGO_URI: mongo,
    JWT_ACCESS_SECRET: 'e2e-access-secret', JWT_REFRESH_SECRET: 'e2e-refresh-secret',
    LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'e2e', LIVEKIT_API_SECRET: 'e2e-secret-e2e-secret-e2e-secret',
    VOICE_SERVERS_FILE: path.join(dir, 'none.json'), INSTANCE_DIR: dir,
    CLIENT_ORIGIN: WEB, COOKIE_DOMAIN: 'localhost',
    // Turns the rate limits off: one address signs in every account.
    VITEST: '1',
    MUSIC_SERVICE_URL: '', CLAMD_HOST: '', CLIENT_DIR: '',
    ...env,
  })
  const webTail = startProcess(['vite', '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], { API_PORT: String(API_PORT) })
  const [apiUp, webUp] = await Promise.all([`${API}/health`, `http://127.0.0.1:${WEB_PORT}/`].map(u => waitFor(() => httpUp(u), 120_000, 500)))
  if (!apiUp) throw new Error(`API did not come up:\n${apiTail.join('\n')}`)
  if (!webUp) throw new Error(`Vite did not come up:\n${webTail.join('\n')}`)
}

export const api = async (pathname, { token, body, method = body ? 'POST' : 'GET' } = {}) => {
  const r = await fetch(API + pathname, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await r.json().catch(() => null)
  if (!r.ok) throw new Error(`${method} ${pathname} -> ${r.status} ${JSON.stringify(json)}`)
  return json
}

const tag = Date.now().toString(36)
export const register = async (key, displayName) => {
  const username = `e2e_${key}_${tag}`
  const email = `${username}@e2e.test`
  const res = await api('/auth/register', { body: { username, email, password: PASSWORD, displayName } })
  return { id: res.user.id, token: res.accessToken, email, name: displayName }
}
export const befriend = (a, b) => {
  const oid = id => new mongoose.Types.ObjectId(id)
  return mongoose.connection.db.collection('friendships').insertOne({
    requester: oid(a.id), receiver: oid(b.id), status: 'accepted', createdAt: new Date(), updatedAt: new Date(),
  })
}
/** A server of `owner`'s that `members` are in, with text channels besides the "general" every server starts with. */
export const makeServer = async (owner, name, members, textChannels = []) => {
  const made = await api('/servers', { token: owner.token, body: { name } })
  const id = made.server?.id ?? made.id
  const inv = await api(`/servers/${id}/invites`, { token: owner.token, method: 'POST', body: {} })
  for (const m of members) await api(`/invites/${inv.invite?.code ?? inv.code}`, { token: m.token, method: 'POST', body: {} })
  for (const c of textChannels) await api(`/servers/${id}/channels`, { token: owner.token, body: { name: c, type: 'text', category: null } })
  const { channels } = await api(`/servers/${id}`, { token: owner.token })
  return { id, name, text: Object.fromEntries(channels.filter(c => c.type === 'text').map(c => [c.name, c.id])) }
}
/** A connection of `who`'s without a browser, for being somewhere or calling someone. */
export const connectAs = who => new Promise((resolve, reject) => {
  const socket = io(API, { auth: { token: who.token }, transports: ['websocket'] })
  socket.on('connect', () => resolve(socket))
  socket.on('connect_error', reject)
})

/** A phone's list: 'Chats', 'Servers', 'Voice' or 'You' in the bar at the foot. Only while no conversation covers it. */
export const openTab = async (page, name) => {
  await page.locator('.ptb-tab', { has: page.locator('.ptb-label', { hasText: name }) }).tap()
}
/** The bar's button for a tab, to read its badge. */
export const tabButton = (page, name) => page.locator('.ptb-tab', { has: page.locator('.ptb-label', { hasText: name }) })

/** The number on a badge inside `at`, or 0 when there is none. "99+" stays text. */
const badge = async at => {
  // Read in one go: a badge on its way out may be gone between two questions.
  const text = await at.locator('.ub').evaluateAll(([ub]) => ub ? (ub.querySelector('.sr-only') ?? ub).textContent.trim() : null)
  if (text === null) return 0
  return /^\d+$/.test(text) ? Number(text) : text
}
/** Waits for a badge to say `want`, and stays to see that it does not change its mind. */
export const badgeIs = async (at, want, ms = 8000) => {
  await waitFor(async () => await badge(at) === want, ms)
  await sleep(700)
  const now = await badge(at)
  return { ok: now === want, detail: `says ${now}, expected ${want}` }
}

/** What the server counts as unread for `who`, for a channel, a person or a group. */
export const serverCounts = async (who, kind, id) => {
  if (kind === 'channel') return (await api('/conversations/channels', { token: who.token })).channels.find(c => c.id === id)?.unread ?? 0
  if (kind === 'dm') return (await api('/conversations/dms', { token: who.token })).dms.find(d => d.id === id)?.unread ?? 0
  const list = await api('/conversations/groups', { token: who.token })
  return (list.groups ?? list.conversations).find(g => g.id === id)?.unread ?? 0
}

/** One finger, from `from` through `by` in even steps over `ms`, then lifted unless `hold`. */
export const drag = async (page, from, by, { ms = 200, steps = 12, hold = false } = {}) => {
  const cdp = await page.context().newCDPSession(page)
  const at = i => [{ x: Math.round(from.x + by.x * i / steps), y: Math.round(from.y + by.y * i / steps) }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
  for (let i = 1; i <= steps; i++) {
    await sleep(ms / steps)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) })
  }
  const lift = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).finally(() => cdp.detach().catch(() => {}))
  if (hold) return lift
  await lift()
}

/**
 * A connection that can be lost: `cut()` drops the app's socket and refuses new
 * ones until `restore()`, while ordinary requests keep working. Ask for it
 * before the page is opened.
 */
export const breakable = async ctx => {
  let down = false
  const live = new Set()
  await ctx.routeWebSocket(/socket\.io/, ws => {
    if (down) { void ws.close(); return }
    live.add([ws, ws.connectToServer()])
  })
  return {
    cut: async () => { down = true; for (const pair of live) for (const end of pair) await end.close().catch(() => {}); live.clear() },
    restore: () => { down = false },
  }
}

/**
 * Runs `main` with a browser. `open(size)` gives a context for one of the sizes
 * above; `signIn(context, who)` a page of theirs; `shot(page, name, size)` a
 * picture when E2E_SHOTS is set. Exits 0 when every check passed, 1 otherwise.
 * `env` is added to the API's, `args` to the browser's (a script with real
 * calls names its media server and asks for a fake microphone).
 */
export const runE2E = async (name, main, { env, args } = {}) => {
  let browser
  try {
    const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')
    await startApp(name, env)
    browser = await chromium.launch({ headless: true, channel: process.env.E2E_CHROME_CHANNEL || undefined, args })
    const open = async ({ viewport, phone, light, reducedMotion }) => {
      const ctx = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, reducedMotion })
      if (light) await ctx.addInitScript(() => {
        const key = 'sykord_appearance'
        const saved = JSON.parse(localStorage.getItem(key) || '{}')
        localStorage.setItem(key, JSON.stringify({ ...saved, theme: 'light', automatic: false }))
      })
      return ctx
    }
    const signIn = async (ctx, who) => {
      const page = await ctx.newPage()
      page.setDefaultTimeout(30_000)
      await page.goto(WEB)
      await page.evaluate(async ({ email, password }) => {
        const r = await fetch('/auth/login', {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: email, password }),
        })
        if (!r.ok) throw new Error(`login ${r.status}`)
      }, { email: who.email, password: PASSWORD })
      await page.reload()
      return page
    }
    const shot = async (page, what, size) => {
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${what}-${size.replace(' ', '-')}.png`) })
    }
    /** Runs `each` for every item at once; one that throws is one failed check, not the end of the others. */
    const together = (items, each) => Promise.all(items.map(i => each(i).catch(e =>
      check(`${i.size}  run`, false, String(e?.stack ?? e).split('\n').slice(0, 6).join(' | ')))))
    await main({ open, signIn, shot, together, db: mongoose.connection.db })
  } catch (e) {
    check('run', false, e?.stack ?? String(e))
  } finally {
    await browser?.close().catch(() => {})
    stopProcesses()
    await mongoose.disconnect().catch(() => {})
  }
  const passed = results.filter(Boolean).length
  console.log(`\n${passed}/${results.length} checks passed`)
  process.exit(passed === results.length ? 0 : 1)
}
