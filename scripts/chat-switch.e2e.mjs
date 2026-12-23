#!/usr/bin/env node
/**
 * Switching conversations faster than their history arrives, in the real app.
 *
 * Reported 2026-12-13: switching quickly between conversations sometimes left
 * the chat blank, and it stayed blank. Cause: the open path ran the memory
 * limit ("Conversations kept in memory") for the conversation it started
 * with, when its load landed, even after the person had moved on. With the
 * limit at one (Light) or three, a late load for the conversation just left
 * kept that one and emptied the one on screen. See src/composables/historyLoad.ts.
 *
 * A headless browser signs in as A, who has a DM with B and one with C, on
 * Light. B's history is held back (E2E_HOLD_MS, default 2000 ms) so it lands
 * after C's. A clicks B, then C at once. Then:
 *
 *   S1  once B's late load has landed, C's messages are on screen
 *   S2  while C was loading, the skeleton stayed up (it never showed C empty)
 *   S3  going back to B shows B's messages (B was still stored or reloaded)
 *
 * Needs MongoDB on 127.0.0.1:27017 (this uses its own database, which it
 * empties first) and playwright-core (PLAYWRIGHT_CORE=<path to the package>),
 * driving E2E_CHROME_CHANNEL (msedge, chrome) headless. Starts the API and
 * Vite from this checkout, or from E2E_ROOT, another checkout, to watch an
 * older build fail the same checks.
 *
 * Ports: E2E_API_PORT (3941), E2E_WEB_PORT (4493).
 * Exits 0 when every check passed, 1 otherwise. Prints one line per check.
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
  api: Number(process.env.E2E_API_PORT ?? 3941),
  web: Number(process.env.E2E_WEB_PORT ?? 4493),
  mongo: process.env.E2E_MONGO_URI ?? 'mongodb://127.0.0.1:27017/sykord_e2e_chatswitch',
  holdMs: Number(process.env.E2E_HOLD_MS ?? 2000),
}
const WEB = `http://localhost:${CFG.web}`

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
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

/** What the message pane shows: the skeleton, and the text of each message row. */
const paneOf = page => page.evaluate(() => ({
  skeleton: !!document.querySelector('.ml-sk'),
  texts: [...document.querySelectorAll('.msg-list-inner .msg')].map(el => el.textContent || ''),
}))

const main = async () => {
  const instanceDir = path.join(tmpdir(), `skycord-e2e-chatswitch-${process.pid}`)
  mkdirSync(instanceDir, { recursive: true })
  let browser
  try {
    await mongoose.connect(CFG.mongo)
    await mongoose.connection.dropDatabase()

    log(`starting the API and Vite from ${root}`)
    const apiProc = startProcess('api', ['ts-node', '--project', 'tsconfig.server.json', '--transpile-only', 'server/index.ts'], {
      NODE_ENV: 'development', PORT: String(CFG.api), API_PORT: String(CFG.api), MONGO_URI: CFG.mongo,
      JWT_ACCESS_SECRET: 'e2e-access-secret', JWT_REFRESH_SECRET: 'e2e-refresh-secret',
      LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'e2e', LIVEKIT_API_SECRET: 'e2e-secret-e2e-secret-e2e-secret',
      VOICE_SERVERS_FILE: path.join(instanceDir, 'none.json'), INSTANCE_DIR: instanceDir,
      CLIENT_ORIGIN: WEB, COOKIE_DOMAIN: 'localhost',
      VITEST: '1',
      MUSIC_SERVICE_URL: '', CLAMD_HOST: '', CLIENT_DIR: '',
    })
    const webProc = startProcess('web', ['vite', '--port', String(CFG.web), '--strictPort', '--host', '127.0.0.1'], {
      API_PORT: String(CFG.api),
    })
    if (!await waitFor(() => httpUp(`http://127.0.0.1:${CFG.api}/health`), 120_000, 500)) {
      throw new Error(`API did not come up:\n${apiProc.tail.join('\n')}`)
    }
    if (!await waitFor(() => httpUp(`http://127.0.0.1:${CFG.web}/`), 120_000, 500)) {
      throw new Error(`Vite did not come up:\n${webProc.tail.join('\n')}`)
    }

    const tag = Date.now().toString(36)
    const mk = async (letter, display) => {
      const username = `e2e_${letter}_${tag}`
      const email = `${username}@e2e.test`
      const res = await api('/auth/register', { body: { username, email, password: 'E2ePass123!', displayName: display } })
      return { id: res.user.id, token: res.accessToken, email, password: 'E2ePass123!', name: display }
    }
    const A = await mk('a', 'Ada E2E')
    const B = await mk('b', 'Bo E2E')
    const C = await mk('c', 'Cy E2E')
    const oid = id => new mongoose.Types.ObjectId(id)
    await mongoose.connection.db.collection('friendships').insertMany([B, C].map(x => ({
      requester: oid(A.id), receiver: oid(x.id), status: 'accepted', createdAt: new Date(), updatedAt: new Date(),
    })))
    for (const [who, n] of [[B, 3], [C, 3]]) {
      for (let i = 1; i <= n; i++) {
        await api(`/messages/dm/${A.id}`, { token: who.token, body: { content: `${who.name} says ${i}`, authorName: who.name } })
      }
    }

    browser = await chromium.launch({ headless: true, channel: process.env.E2E_CHROME_CHANNEL || undefined })
    const ctx = await browser.newContext()
    // Light, as Settings > Performance saves it: one conversation kept in memory.
    await ctx.addInitScript(() => {
      localStorage.setItem('sykord_perf', JSON.stringify({ level: 'light', overrides: {}, dismissedSuggestion: false }))
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(60_000)
    await page.goto(WEB)
    await page.evaluate(async ({ email, password }) => {
      const r = await fetch('/auth/login', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: email, password }),
      })
      if (!r.ok) throw new Error(`login ${r.status}`)
    }, A)
    await page.reload()
    const rowB = page.locator('.dm-item', { hasText: B.name })
    const rowC = page.locator('.dm-item', { hasText: C.name })
    await rowB.waitFor()
    await rowC.waitFor()

    // B's newest page, held back so it lands after C's. Not its search or older pages.
    let bLanded = 0
    const bHistory = new RegExp(`/messages/dm/${B.id}(\\?.*)?$`)
    await page.route(bHistory, async route => {
      await sleep(CFG.holdMs)
      await route.continue()
      bLanded = Date.now()
    })

    log('A clicks B, then C at once')
    let sawEmptyC = false
    await rowB.click()
    await rowC.click()
    const watchStart = Date.now()
    while (!bLanded || Date.now() - bLanded < 1500) {
      const p = await paneOf(page)
      if (!p.skeleton && !p.texts.some(t => t.includes(C.name))) sawEmptyC = true
      if (Date.now() - watchStart > CFG.holdMs + 15_000) break
      await sleep(50)
    }
    await page.unroute(bHistory)
    const after = await paneOf(page)
    check('S1: after B\'s late load landed, C\'s messages are on screen',
      after.texts.filter(t => t.includes(`${C.name} says`)).length === 3, JSON.stringify(after))
    check('S2: C never showed as an empty conversation while loading', !sawEmptyC)

    await rowB.click()
    const backToB = await waitFor(async () => {
      const p = await paneOf(page)
      return p.texts.filter(t => t.includes(`${B.name} says`)).length === 3 ? p : null
    }, 10_000)
    check('S3: going back to B shows B\'s messages', !!backToB, backToB ? '' : JSON.stringify(await paneOf(page)))
  } catch (e) {
    check('run', false, e?.stack ?? String(e))
  } finally {
    await browser?.close().catch(() => {})
    stopProcesses()
    await mongoose.disconnect().catch(() => {})
  }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exit(failed ? 1 : 0)
}

main()
