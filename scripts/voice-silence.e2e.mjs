#!/usr/bin/env node
/**
 * Who was silenced by the server, and who silenced themselves, in the real app.
 *
 * Reported 2026-12-26: server mute and deafen icons must be red, so that people
 * can tell them from someone muting or deafening themselves.
 *
 * Two headless browsers share a server and sit in one voice channel: A owns it,
 * B is the person silenced. The script server mutes and deafens B, has B mute
 * and deafen themselves, and reads what A sees: the sidebar rows, the folded
 * faces, the call screen on a PC and the call screen and sheet on a phone.
 *
 * Needs MongoDB on 127.0.0.1:27017 (its own database, emptied first), a LiveKit
 * dev server on E2E_LIVEKIT_URL (ws://127.0.0.1:17880; the command is in
 * voice-drops.e2e.mjs) and playwright-core (PLAYWRIGHT_CORE), driving
 * E2E_CHROME_CHANNEL headless. Starts the API and Vite from this checkout.
 * Ports: E2E_API_PORT (3944), E2E_WEB_PORT (4496). E2E_SHOTS: folder for
 * screenshots. Exits 0 when every check passed.
 */
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import mongoose from 'mongoose'

const require = createRequire(import.meta.url)
const root = process.env.E2E_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')

const CFG = {
  api: Number(process.env.E2E_API_PORT ?? 3944),
  web: Number(process.env.E2E_WEB_PORT ?? 4496),
  mongo: process.env.E2E_MONGO_URI ?? 'mongodb://127.0.0.1:27017/sykord_e2e_voicesilence',
  livekit: {
    url: process.env.E2E_LIVEKIT_URL ?? 'ws://127.0.0.1:17880',
    key: process.env.E2E_LIVEKIT_KEY ?? 'devkey',
    secret: process.env.E2E_LIVEKIT_SECRET ?? 'secretsecretsecretsecretsecret12',
  },
}
const WEB = `http://localhost:${CFG.web}`

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`)
}
const waitFor = async (fn, ms, every = 100) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(every)
  }
  return last
}

const children = []
const startProcess = (name, args, env) => {
  const child = spawn('npx', args, { cwd: root, env: { ...process.env, ...env }, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const tail = []
  const keep = d => { tail.push(...String(d).split(/\r?\n/).filter(Boolean)); tail.splice(0, Math.max(0, tail.length - 40)) }
  child.stdout.on('data', keep)
  child.stderr.on('data', keep)
  children.push({ name, child, tail })
  return { child, tail }
}
const stopProcesses = () => {
  for (const { child } of children) {
    if (child.exitCode !== null) continue
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGTERM')
    } catch { /* already gone */ }
  }
}
const httpUp = async url => { try { const r = await fetch(url); return r.status < 500 } catch { return false } }

const api = async (pathname, { token, body, method = body ? 'POST' : 'GET' } = {}) => {
  const r = await fetch(`http://127.0.0.1:${CFG.api}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await r.json().catch(() => null)
  if (!r.ok) throw new Error(`${method} ${pathname} -> ${r.status} ${JSON.stringify(json)}`)
  return json
}


// ── What A's screen shows about B ───────────────────────────────────────────
/** Each mute or deafen marker inside `selector`: which icon, red or not, and its words. */
const marksIn = (page, selector, withName) => page.evaluate(([selector, withName]) => {
  const probe = document.createElement('i')
  probe.style.color = 'var(--danger)'
  document.body.append(probe)
  const red = getComputedStyle(probe).color
  probe.remove()
  const out = []
  for (const host of document.querySelectorAll(selector)) {
    if (withName && !((host.textContent || '') + ' ' + (host.getAttribute('aria-label') || '')).includes(withName)) continue
    for (const svg of host.querySelectorAll('svg')) {
      const cls = svg.getAttribute('class') || ''
      const icon = cls.includes('headphone') ? 'headphones' : /mic(-off)?\b|lucide-mic/.test(cls) ? (cls.includes('mic-off') ? 'mic' : null) : null
      if (!icon) continue
      const holder = svg.closest('[aria-label]')
      out.push({ icon, red: getComputedStyle(svg).color === red, label: holder && holder !== host ? holder.getAttribute('aria-label') : '' })
    }
  }
  return out
}, [selector, withName])
const show = list => list.map(m => `${m.icon}:${m.red ? 'red' : 'grey'}`).join(' + ') || 'nothing'
/** Waits for the markers to read `want`, then reports what they read. */
const expectMarks = async (name, page, selector, who, want) => {
  let got = ''
  await waitFor(async () => (got = show(await marksIn(page, selector, who))) === want, 6000)
  check(name, got === want, `wanted ${want}, saw ${got}`)
}

/** Each folded face's badge: drawn on top, or under the face that overlaps it. */
const badgeLayers = page => page.evaluate(() => [...document.querySelectorAll('.vc-faces .vag-state')].map(badge => {
  const r = badge.getBoundingClientRect()
  return badge.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? 'on top' : 'covered'
}))

const main = async () => {
  const instanceDir = path.join(tmpdir(), `skycord-e2e-voicesilence-${process.pid}`)
  mkdirSync(instanceDir, { recursive: true })
  let browser
  try {
    await mongoose.connect(CFG.mongo)
    await mongoose.connection.dropDatabase()
    log(`starting the API and Vite from ${root}`)
    const apiProc = startProcess('api', ['ts-node', '--project', 'tsconfig.server.json', '--transpile-only', 'server/index.ts'], {
      NODE_ENV: 'development', PORT: String(CFG.api), API_PORT: String(CFG.api), MONGO_URI: CFG.mongo,
      JWT_ACCESS_SECRET: 'e2e-access-secret', JWT_REFRESH_SECRET: 'e2e-refresh-secret',
      LIVEKIT_URL: CFG.livekit.url, LIVEKIT_API_KEY: CFG.livekit.key, LIVEKIT_API_SECRET: CFG.livekit.secret,
      LIVEKIT_ADMIN_URL: CFG.livekit.url.replace(/^ws/, 'http'),
      VOICE_SERVERS_FILE: path.join(instanceDir, 'none.json'), INSTANCE_DIR: instanceDir,
      CLIENT_ORIGIN: WEB, COOKIE_DOMAIN: 'localhost', VITEST: '1', MUSIC_SERVICE_URL: '', CLAMD_HOST: '', CLIENT_DIR: '',
    })
    const webProc = startProcess('web', ['vite', '--port', String(CFG.web), '--strictPort', '--host', '127.0.0.1'], { API_PORT: String(CFG.api) })
    if (!await waitFor(() => httpUp(`http://127.0.0.1:${CFG.api}/health`), 120_000, 500)) throw new Error(`API did not come up:\n${apiProc.tail.join('\n')}`)
    if (!await waitFor(() => httpUp(`http://127.0.0.1:${CFG.web}/`), 120_000, 500)) throw new Error(`Vite did not come up:\n${webProc.tail.join('\n')}`)

    log('seeding')
    const tag = Date.now().toString(36)
    const mk = async (letter, display) => {
      const username = `e2e_${letter}_${tag}`
      const email = `${username}@e2e.test`
      const res = await api('/auth/register', { body: { username, email, password: 'E2ePass123!', displayName: display } })
      return { id: res.user.id, token: res.accessToken, email, password: 'E2ePass123!', name: display }
    }
    const A = await mk('a', 'Ada E2E')
    const B = await mk('b', 'Bo E2E')
    await api('/servers', { token: A.token, body: { name: 'Quiet Hall' } })
    const server = await mongoose.connection.db.collection('servers').findOne({ name: 'Quiet Hall' })
    const sid = String(server._id)
    await api(`/servers/${sid}/channels`, { token: A.token, body: { name: 'Lounge', type: 'voice' } })
    const lounge = await mongoose.connection.db.collection('channels').findOne({ server: server._id, name: 'Lounge' })
    const { invite } = await api(`/servers/${sid}/invites`, { token: A.token, body: {} })
    await api(`/invites/${invite.code}`, { token: B.token, body: {} })
    const impose = what => api(`/servers/${sid}/members/${B.id}/voice`, { token: A.token, method: 'PATCH', body: what })

    browser = await chromium.launch({
      headless: true, channel: process.env.E2E_CHROME_CHANNEL || undefined,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
    })
    const open = async (who, options) => {
      const context = await browser.newContext(options)
      await context.grantPermissions(['microphone'], { origin: WEB })
      const page = await context.newPage()
      page.setDefaultTimeout(90_000)
      page.on('pageerror', e => console.log(`  [${who.name} pageerror]`, String(e.message).slice(0, 200)))
      await page.goto(WEB)
      await page.evaluate(async ({ email, password }) => {
        const r = await fetch('/auth/login', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: email, password }) })
        if (!r.ok) throw new Error(`login ${r.status}`)
      }, who)
      await page.reload()
      await waitFor(() => page.evaluate(async () => (await import('/src/composables/useSocket.ts')).connected.value).catch(() => false), 90_000)
      return page
    }
    const connectTo = page => page.evaluate(async id => (await import('/src/composables/useVoice.ts')).useVoice().connect(id, 'channel', 'Lounge'), String(lounge._id))
    const inCall = page => waitFor(() => page.evaluate(async () => (await import('/src/composables/useVoice.ts')).voice.connected), 30_000)
    const press = (page, which) => page.evaluate(async which => (await import('/src/composables/useVoice.ts')).useVoice()[which](), which)
    /** B's own buttons back to hearing and talking, whatever they were left at. */
    const openMic = page => page.evaluate(async () => {
      const v = await import('/src/composables/useVoice.ts')
      if (v.voice.localDeafened) await v.useVoice().toggleDeafen()
      if (v.voice.localMuted) await v.useVoice().toggleMute()
    })
    const shot = async (page, name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `silence-${name}.png`) }) }

    const a = await open(A, { viewport: { width: 1280, height: 800 } })
    const b = await open(B, { viewport: { width: 1280, height: 800 } })
    await a.getByRole('button', { name: 'Quiet Hall' }).first().click()
    const loungeRow = a.locator('.ch-item.voice').filter({ has: a.locator('.ch-name', { hasText: /^Lounge$/ }) })
    // A clicks the channel, which joins it and puts the call screen up.
    await loungeRow.locator('.ch-open').click()
    await connectTo(b)
    if (!await inCall(a) || !await inCall(b)) throw new Error('the two did not get into the call')
    await a.locator('.vc-occ').filter({ hasText: B.name }).waitFor()
    await sleep(1500)

    const ROW = '.vc-occ', TILE = '.s-tile, .g-tile', FACE = '.vc-faces button'
    const free = { mute: false, deafen: false }
    const step = async (name, { server, self }, row, tile) => {
      // The mic is reset while the server allows it: a server mute blocks unmuting.
      await impose(free)
      await sleep(700)
      await openMic(b)
      await sleep(400)
      await impose(server)
      await sleep(700)
      if (self) await press(b, self)
      await sleep(700)
      await expectMarks(`${name}: the sidebar row`, a, ROW, B.name, row)
      await expectMarks(`${name}: the call screen`, a, TILE, B.name, tile)
    }
    const words = async () => (await marksIn(a, ROW, B.name)).map(m => m.label).join(', ')
    await step('nobody silenced', { server: free }, 'nothing', 'nothing')
    await step('B muted themselves', { server: free, self: 'toggleMute' }, 'mic:grey', 'mic:grey')
    await step('server muted', { server: { mute: true, deafen: false } }, 'mic:red', 'mic:red')
    check('server muted: the icon says so', await words() === 'Muted by the server', await words())
    await shot(a, 'server-muted')
    await press(b, 'toggleDeafen')
    await sleep(700)
    await expectMarks('server muted, B deafened themselves: the sidebar row', a, ROW, B.name, 'mic:red + headphones:grey')
    await expectMarks('server muted, B deafened themselves: the call screen', a, TILE, B.name, 'mic:red')
    await step('B deafened themselves', { server: free, self: 'toggleDeafen' }, 'headphones:grey', 'mic:grey')
    // A server deafen takes the mic too; the call screen has no headphones icon.
    await step('server deafened', { server: { mute: false, deafen: true } }, 'headphones:red', 'mic:red')
    check('server deafened: the icon says so', await words() === 'Deafened by the server', await words())
    await step('server deafened, B deafened themselves', { server: { mute: false, deafen: true }, self: 'toggleDeafen' }, 'headphones:red', 'mic:red')
    await step('server deafened and muted', { server: { mute: true, deafen: true } }, 'mic:red + headphones:red', 'mic:red')
    await shot(a, 'server-both')

    // Folded to faces: one small badge.
    await loungeRow.hover()
    await loungeRow.locator('.vc-fold-btn').click()
    await sleep(800)
    await expectMarks('server deafened and muted: the folded face', a, FACE, B.name, 'headphones:red')
    await impose({ deafen: false })
    await sleep(800)
    await expectMarks('server muted: the folded face', a, FACE, B.name, 'mic:red')
    // Both muted, so one badge or the other sits where the next face overlaps.
    await press(a, 'toggleMute')
    await a.mouse.move(900, 500)
    await sleep(800)
    const layers = await badgeLayers(a)
    check('no face badge is hidden under the next face', layers.join() === 'on top,on top', layers.join() || 'no badges')
    await shot(a, 'folded')
    await press(a, 'toggleMute')
    await impose(free)
    await sleep(800)
    await openMic(b)
    await press(b, 'toggleDeafen')
    await sleep(800)
    await expectMarks('B deafened themselves: the folded face', a, FACE, B.name, 'headphones:grey')

    // ── A plain member sees it too, as it happens and on a fresh load ─────────
    const openServer = page => page.getByRole('button', { name: 'Quiet Hall' }).first().click()
    await impose(free)
    await openMic(b)
    await openServer(b)
    await b.locator('.vc-occ').filter({ hasText: B.name }).waitFor()
    await impose({ mute: true })
    await expectMarks('a plain member, server muted: their sidebar row', b, ROW, B.name, 'mic:red')
    await b.reload()
    await openServer(b)
    await connectTo(b)
    if (!await inCall(b)) throw new Error('B did not get back into the call')
    await expectMarks('a plain member, after a reload: their sidebar row', b, ROW, B.name, 'mic:red')

    // ── Light theme ──
    await a.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    await impose({ deafen: true })
    await a.locator('.vc-fold-btn').first().click({ force: true })
    await expectMarks('light theme: the sidebar row', a, ROW, B.name, 'mic:red + headphones:red')
    await shot(a, 'light')
    await impose(free)

    // ── A phone ──────────────────────────────────────────────────────────────
    await a.evaluate(async () => (await import('/src/composables/useVoice.ts')).useVoice().leave())
    await a.context().close()
    const p = await open(A, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await p.getByRole('button', { name: 'Quiet Hall' }).first().click()
    // Tapping the channel joins it and opens the call screen, as on a phone.
    await p.locator('.ch-item.voice .ch-open').filter({ hasText: 'Lounge' }).click()
    if (!await inCall(p)) throw new Error('the phone did not get into the call')
    await p.locator('.pcsh-person').first().waitFor({ state: 'attached' })
    await sleep(1500)
    const SCREEN = '.ps-av, .ps-tile', SHEET = '.pcsh-person'
    const phoneStep = async (name, { server, self }, want) => {
      // The mic is reset while the server allows it: a server mute blocks unmuting.
      await impose(free)
      await sleep(700)
      await openMic(b)
      await sleep(400)
      await impose(server)
      await sleep(700)
      if (self) await press(b, self)
      await sleep(900)
      await expectMarks(`phone, ${name}: the call screen`, p, SCREEN, '', want)
      await expectMarks(`phone, ${name}: the sheet`, p, SHEET, B.name, want)
    }
    await phoneStep('B muted themselves', { server: free, self: 'toggleMute' }, 'mic:grey')
    await shot(p, 'phone-self')
    await phoneStep('server muted', { server: { mute: true, deafen: false } }, 'mic:red')
    await shot(p, 'phone-server')
    await phoneStep('server deafened', { server: { mute: false, deafen: true } }, 'mic:red')
  } finally {
    await browser?.close()
    stopProcesses()
    await mongoose.disconnect()
  }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exit(failed || !results.length ? 1 : 0)
}
main().catch(e => { console.error(e); stopProcesses(); process.exit(1) })
