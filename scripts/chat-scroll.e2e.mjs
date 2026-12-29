#!/usr/bin/env node
/**
 * Where a chat is opened, in the real app.
 *
 * Reported 2026-12-24: leaving a long chat for a short one opened the short one
 * below its messages, and the person had to scroll up to find them. Cause: the
 * list's hover surfaces stayed where the long chat had put them and held the
 * scroll area open. A chat now opens at its newest message, or where the person
 * had scrolled to in it. See src/components/chat/MessageList.vue.
 *
 * A headless browser signs in as A, who has a long and a short DM, a group and
 * a server with a long and a short channel. It checks a wide window, one on
 * Light (only one conversation kept in memory, so coming back fetches again)
 * and a phone. A third DM holds GIF links, which have no size until they
 * arrive; they are held back and then let through, without leaving the machine.
 * The last windows have the browser's own scroll anchoring turned off, as in one
 * that has none: there the list alone keeps the place.
 *
 * Needs MongoDB on 127.0.0.1:27017 (this uses its own database, which it
 * empties first) and playwright-core (PLAYWRIGHT_CORE=<path to the package>),
 * driving E2E_CHROME_CHANNEL (msedge, chrome) headless. Starts the API and
 * Vite from this checkout, or from E2E_ROOT, another checkout, to watch an
 * older build fail the same checks.
 *
 * Ports: E2E_API_PORT (3942), E2E_WEB_PORT (4494).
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
  api: Number(process.env.E2E_API_PORT ?? 3942),
  web: Number(process.env.E2E_WEB_PORT ?? 4494),
  mongo: process.env.E2E_MONGO_URI ?? 'mongodb://127.0.0.1:27017/sykord_e2e_chatscroll',
}
const WEB = `http://localhost:${CFG.web}`
/** More than three pages of history, so there is something older to load and to jump to. */
const LONG = 181
/** On the GIF picker's own site, whose links the app draws straight from there. Never
 *  asked: the browser is answered here, and the server looks up no link to it. */
const GIF_HOST = 'https://e2e.klipy.com'
/** A 320×240 GIF. The screen size is what a page lays out, so one pixel of picture does. */
const GIF = Buffer.from([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00, 0x80, 0x00, 0x00,
  0x30, 0x80, 0x60, 0xff, 0xff, 0xff,
  0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0x02, 0x02, 0x44, 0x01, 0x00,
  0x3b,
])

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

// ── Reading the message pane ────────────────────────────────────────────────
// Every seeded message starts with a tag such as [b12]: chat b, the 12th.

const viewOf = page => page.evaluate(() => {
  const ml = document.querySelector('.ml')
  if (!ml) return { skeleton: true, all: [], seen: [], gap: -1, height: 0 }
  const box = ml.getBoundingClientRect()
  const all = [], seen = []
  for (const el of ml.querySelectorAll('.msg-list-inner .msg')) {
    const m = /\[([a-z]+)(\d+)\]/.exec(el.textContent || '')
    if (!m) continue
    const id = m[1] + m[2]
    all.push(id)
    const r = el.getBoundingClientRect()
    if (r.bottom > box.top + 1 && r.top < box.bottom - 1) seen.push({ id, top: Math.round(r.top - box.top) })
  }
  return {
    skeleton: !!ml.querySelector('.ml-sk'), all, seen,
    gap: Math.round(ml.scrollHeight - ml.clientHeight - ml.scrollTop), height: ml.scrollHeight,
  }
})

/** The pane once it has held still for half a second. */
const settle = async page => {
  let was = ''
  let since = Date.now()
  const end = Date.now() + 15_000
  while (Date.now() < end) {
    const v = await viewOf(page)
    const now = JSON.stringify([v.skeleton, v.gap, v.height, v.all.length, v.seen[0]])
    if (now !== was) { was = now; since = Date.now() }
    else if (!v.skeleton && v.all.length && Date.now() - since > 500) return v
    await sleep(60)
  }
  return viewOf(page)
}

const brief = v => JSON.stringify({ gap: v.gap, seen: v.seen.length ? [v.seen[0], v.seen.at(-1)] : [], rows: v.all.length })
/** At the end of the chat, with `last` (its newest message) on screen. */
const atNewest = (v, last) => v.gap <= 4 && v.seen.some(s => s.id === last)
/** Every one of a short chat's messages on screen. */
const wholeChat = (v, ids) => ids.every(id => v.seen.some(s => s.id === id))
/** The first message that starts inside the view: what the reader is looking at. */
const anchorOf = v => v.seen.find(s => s.top >= 0) ?? v.seen[0]
const sameSpot = (before, after) => {
  const a = anchorOf(before)
  return !!a && after.seen.some(s => s.id === a.id && Math.abs(s.top - a.top) <= 4)
}
const spotDetail = (before, after) => {
  const a = anchorOf(before)
  return `was ${JSON.stringify(a)}, now ${JSON.stringify(after.seen.find(s => s.id === a?.id) ?? 'out of view')}, ${brief(after)}`
}
const inOrder = ids => ids.every((id, i) => !i || Number(id.replace(/\D/g, '')) > Number(ids[i - 1].replace(/\D/g, '')))
const range = (letter, n) => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`)

// ── Acting on it ────────────────────────────────────────────────────────────

const scrollBy = async (page, dy) => {
  await page.locator('.ml').hover()
  await page.mouse.wheel(0, dy)
  return settle(page)
}
/**
 * Scrolls to the top with the older page of the chat with `withId` held back, does
 * `meanwhile`, then lets it land. Returns what was on screen just before and just after.
 */
const olderPage = async (page, withId, meanwhile = async () => {}) => {
  let release
  const held = new Promise(r => { release = r })
  const older = new RegExp(`/messages/dm/${withId}\\?.*before=`)
  await page.route(older, async route => { await held; await route.continue() })
  await page.locator('.ml').hover()
  await page.mouse.wheel(0, -100_000)
  await sleep(800)
  await meanwhile()
  const before = await viewOf(page)
  release()
  const after = await settle(page)
  await page.unroute(older)
  return { before, after, landed: after.all.length > before.all.length }
}
/** A browser that does not keep the reader's place when something above it changes. */
const withoutAnchoring = context => context.addInitScript(() => {
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '.ml, .ml * { overflow-anchor: none !important }'
    document.head.append(style)
  })
})
/** The pointer on the newest message, as a mouse passing over the chat leaves it. */
const pointAtFoot = async page => {
  await page.locator('.msg-list-inner .msg').last().hover()
  await sleep(400)
}

const main = async () => {
  const instanceDir = path.join(tmpdir(), `skycord-e2e-chatscroll-${process.pid}`)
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
    const C = await mk('c', 'Cy E2E')
    const D = await mk('d', 'Di E2E')
    const oid = id => new mongoose.Types.ObjectId(id)
    await mongoose.connection.db.collection('friendships').insertMany([B, C, D].map(x => ({
      requester: oid(A.id), receiver: oid(x.id), status: 'accepted', createdAt: new Date(), updatedAt: new Date(),
    })))

    // Every fifth message is long, so rows are not all one height.
    const line = (letter, i) => `[${letter}${i}]${i % 5 ? '' : ' and a longer line'.repeat(12)}`
    const fill = async (pathname, token, letter, n, extra = () => '') => {
      for (let i = 1; i <= n; i++) await api(pathname, { token, body: { content: line(letter, i) + extra(i) } })
    }

    await api('/servers', { token: A.token, body: { name: 'Scroll Hall' } })
    const server = await mongoose.connection.db.collection('servers').findOne({ name: 'Scroll Hall' })
    const sid = String(server._id)
    await api(`/servers/${sid}/channels`, { token: A.token, body: { name: 'short', type: 'text' } })
    const channels = await mongoose.connection.db.collection('channels').find({ server: server._id, type: 'text' }).toArray()
    const general = String(channels.find(c => c.name === 'general')._id)
    const short = String(channels.find(c => c.name === 'short')._id)
    await api('/conversations/groups', { token: A.token, body: { memberIds: [B.id, C.id], name: 'Scroll Crew' } })
    const group = await mongoose.connection.db.collection('conversations').findOne({ name: 'Scroll Crew' })

    await fill(`/servers/${sid}/channels/${general}/messages`, A.token, 'g', 80)
    await fill(`/servers/${sid}/channels/${short}/messages`, A.token, 's', 2)
    await fill(`/conversations/groups/${group._id}/messages`, B.token, 'r', 40)
    // The second message is the one searched for: far older than the newest page.
    await fill(`/messages/dm/${A.id}`, B.token, 'b', LONG, i => (i === 2 ? ' zebrafinch' : ''))
    await fill(`/messages/dm/${A.id}`, C.token, 'c', 3)
    // GIFs well above the newest screenful, and a couple just before the end.
    for (let i = 1; i <= 40; i++) {
      await api(`/messages/dm/${A.id}`, { token: D.token, body: { content: line('d', i) } })
      if ([4, 6, 8, 36, 38].includes(i)) {
        await api(`/messages/dm/${A.id}`, { token: D.token, body: { content: `${GIF_HOST}/${i}.gif` } })
      }
    }

    browser = await chromium.launch({ headless: true, channel: process.env.E2E_CHROME_CHANNEL || undefined })

    const signIn = async (context, level) => {
      if (level) await context.addInitScript(l => {
        localStorage.setItem('sykord_perf', JSON.stringify({ level: l, overrides: {}, dismissedSuggestion: false }))
      }, level)
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      await page.goto(WEB)
      await page.evaluate(async ({ email, password }) => {
        const r = await fetch('/auth/login', {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: email, password }),
        })
        if (!r.ok) throw new Error(`login ${r.status}`)
      }, A)
      await page.reload()
      return page
    }
    const chatRow = (page, name) => page.locator('.dm-item, .pc-row').filter({ has: page.locator('.dm-name, .pc-name', { hasText: name }) }).filter({ visible: true })
    const channelRow = (page, name) => page.locator('.ch-item .ch-open').filter({ has: page.locator('.ch-name', { hasText: new RegExp(`^${name}$`) }) })
    const open = async row => { await row.click(); return settle(row.page()) }

    /** One group of checks. A step that cannot be driven is a failure, not the end of the run. */
    const section = async (name, fn) => {
      log(name)
      try { await fn() } catch (e) { check(`${name}: ran to its end`, false, String(e?.message ?? e).split('\n')[0]) }
    }

    // ── A wide window ───────────────────────────────────────────────────────
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await signIn(desk)
    const bo = chatRow(page, B.name)
    const cy = chatRow(page, C.name)
    const crew = chatRow(page, 'Scroll Crew')
    const cyAll = range('c', 3)
    let longest = LONG

    await section('DMs', async () => {
      let v = await open(bo)
      check('D1 a long chat opens at its newest message', atNewest(v, `b${longest}`), brief(v))
      await pointAtFoot(page)
      v = await open(cy)
      check('D2 long to short: the short chat shows its messages, not the space under them', wholeChat(v, cyAll), brief(v))
      v = await open(bo)
      check('D3 short to long opens at the newest message', atNewest(v, `b${longest}`), brief(v))

      for (const row of [cy, bo, cy, bo, cy]) await row.click()
      v = await settle(page)
      check('D4 switching quickly ends on the short chat, all of it shown', wholeChat(v, cyAll), brief(v))
      for (const row of [bo, cy, bo]) await row.click()
      v = await settle(page)
      check('D5 switching quickly ends on the long chat, at its newest', atNewest(v, `b${longest}`), brief(v))

      const reading = await scrollBy(page, -900)
      await open(cy)
      v = await open(bo)
      check('D6 a chat left scrolled up comes back where it was', sameSpot(reading, v) && v.gap > 100, spotDetail(reading, v))

      await scrollBy(page, 100_000)
      await open(cy)
      longest += 1
      await api(`/messages/dm/${A.id}`, { token: B.token, body: { content: line('b', longest) } })
      await sleep(500)
      v = await open(bo)
      check('D7 a chat left at the bottom opens at the newest, including what arrived since', atNewest(v, `b${longest}`), brief(v))

      await scrollBy(page, -900)
      longest += 1
      await page.locator('textarea.msg-input').fill(`[b${longest}] mine`)
      await page.keyboard.press('Enter')
      v = await settle(page)
      check('D8 sending while scrolled up goes to the message sent', atNewest(v, `b${longest}`), brief(v))
    })

    await section('older messages', async () => {
      await open(bo)
      let o = await olderPage(page, B.id)
      check('D9 an older page landing leaves the reader on the same message',
        o.landed && sameSpot(o.before, o.after), spotDetail(o.before, o.after))
      o = await olderPage(page, B.id, async () => { await page.mouse.wheel(0, 250); await sleep(500) })
      check('D9b scrolling while an older page loads is not undone when it lands',
        o.landed && sameSpot(o.before, o.after), spotDetail(o.before, o.after))

      let waiting
      o = await olderPage(page, B.id, async () => {
        waiting = await viewOf(page)
        longest += 1
        await api(`/messages/dm/${A.id}`, { token: B.token, body: { content: line('b', longest) } })
        await sleep(500)
      })
      check('D9c a message arriving while an older page loads does not move the reader',
        o.before.all.length > waiting.all.length && sameSpot(waiting, o.before), spotDetail(waiting, o.before))
      check('D9d nor does that page landing after it',
        o.landed && sameSpot(o.before, o.after), spotDetail(o.before, o.after))

      const far = await scrollBy(page, -600)
      await open(cy)
      const back = await open(bo)
      check('D10 a spot among older messages is come back to', sameSpot(far, back), spotDetail(far, back))
    })

    await section('jumping to a message', async () => {
      await open(cy)
      await open(bo)
      await page.locator('.sf-input').click()
      await page.locator('.sf-input').fill('zebrafinch')
      await page.keyboard.press('Enter')
      await page.locator('.srp-jump').first().click()
      const v = await settle(page)
      check('D11 jumping to a message that was not loaded shows it', v.seen.some(s => s.id === 'b2'), brief(v))
      await page.locator('.ml-away-btn').click()
      await sleep(300)
      const now = await settle(page)
      check('D12 Jump to present returns to the newest, in order',
        atNewest(now, `b${longest}`) && inOrder(now.all), `${brief(now)} ${now.all.slice(0, 3)}…${now.all.slice(-3)}`)
      await page.locator('.srp-close').click()
    })

    await section('server channels', async () => {
      await page.locator('.ri:has(img[alt="Scroll Hall"])').click()
      let v = await open(channelRow(page, 'general'))
      check('D13 a long channel opens at its newest message', atNewest(v, 'g80'), brief(v))
      await pointAtFoot(page)
      v = await open(channelRow(page, 'short'))
      check('D14 long channel to short: all of it shown', wholeChat(v, range('s', 2)), brief(v))
      await open(channelRow(page, 'general'))
      const reading = await scrollBy(page, -900)
      await open(channelRow(page, 'short'))
      v = await open(channelRow(page, 'general'))
      check('D15 a channel left scrolled up comes back where it was', sameSpot(reading, v), spotDetail(reading, v))
    })

    await section('group chat', async () => {
      await page.locator('[aria-label="Home"]').click()
      let v = await open(crew)
      check('D16 a group opens at its newest message', atNewest(v, 'r40'), brief(v))
      await pointAtFoot(page)
      v = await open(cy)
      check('D17 group to short chat: all of it shown', wholeChat(v, cyAll), brief(v))
      await open(crew)
      const reading = await scrollBy(page, -600)
      await open(cy)
      v = await open(crew)
      check('D18 a group left scrolled up comes back where it was', sameSpot(reading, v), spotDetail(reading, v))
    })
    await desk.close()

    // ── Light: one conversation kept, so coming back fetches again ──────────
    const lightCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const light = await signIn(lightCtx, 'light')
    await section('Light', async () => {
      const lBo = chatRow(light, B.name)
      const lCy = chatRow(light, C.name)
      let v = await open(lBo)
      await pointAtFoot(light)
      v = await open(lCy)
      check('L1 long to short on Light: all of it shown', wholeChat(v, cyAll), brief(v))
      await open(lBo)
      await scrollBy(light, -100_000)
      const far = await scrollBy(light, -900)
      await open(lCy)
      v = await open(lBo)
      check('L2 a spot older than the newest page is fetched again and come back to', sameSpot(far, v), spotDetail(far, v))
    })
    await lightCtx.close()

    // ── A phone ─────────────────────────────────────────────────────────────
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await signIn(phoneCtx)
    await section('phone', async () => {
      const pBo = chatRow(phone, B.name)
      const pCy = chatRow(phone, C.name)
      const back = async () => { await phone.locator('.m-back').click(); await sleep(500) }
      let v = await open(pBo)
      check('P1 a long chat opens at its newest message', atNewest(v, `b${longest}`), brief(v))
      await back()
      v = await open(pCy)
      check('P2 long to short: all of it shown', wholeChat(v, cyAll), brief(v))
      await back()
      await open(pBo)
      const reading = await scrollBy(phone, -900)
      await back()
      await open(pCy)
      await back()
      v = await open(pBo)
      check('P3 a chat left scrolled up comes back where it was', sameSpot(reading, v), spotDetail(reading, v))
      await back()
      v = await open(pBo)
      check('P4 closing and reopening the same chat keeps the spot', sameSpot(reading, v), spotDetail(reading, v))
    })

    // ── Pictures that arrive late ───────────────────────────────────────────
    /**
     * Scrolls up to the first GIFs and back down past them. A browser fetches a
     * picture once it has been near the view, so these are on their way now, and
     * arrive above the reader.
     */
    const readPastGifs = async p => { await scrollBy(p, -100_000); return scrollBy(p, 500) }
    /** How far the view went down to stay on its message: the height that arrived above it. */
    const grewAbove = (before, after) => (after.height - after.gap) - (before.height - before.gap)
    /** A fresh window, so nothing is cached, with every GIF held until it is let through. */
    const withHeldGifs = async (name, options, fn, prepare = async () => {}) => {
      const context = await browser.newContext(options)
      await prepare(context)
      let release
      const held = new Promise(r => { release = r })
      await context.route(`${GIF_HOST}/**`, async route => {
        await held
        await route.fulfill({ contentType: 'image/gif', body: GIF })
      })
      const p = await signIn(context)
      const arrived = () => p.evaluate(() => [...document.querySelectorAll('.ml .gif img')].filter(i => i.naturalWidth === 320).length)
      const letThrough = async (count = 2) => {
        release()
        await waitFor(async () => await arrived() >= count, 10_000)
        return settle(p)
      }
      await section(name, () => fn(p, letThrough, arrived))
      await context.close()
    }
    await withHeldGifs('late pictures', { viewport: { width: 1280, height: 800 } }, async (p, letThrough, arrived) => {
      const before = await open(chatRow(p, D.name))
      const v = await letThrough()
      check('G1 a chat at its newest message stays there when its pictures arrive',
        await arrived() >= 2 && v.height > before.height && atNewest(v, 'd40'), `grew ${v.height - before.height}, ${brief(v)}`)
    })
    await withHeldGifs('late pictures above', { viewport: { width: 1280, height: 800 } }, async (p, letThrough, arrived) => {
      await open(chatRow(p, D.name))
      const reading = await readPastGifs(p)
      const v = await letThrough(5)
      check('G2 pictures arriving above do not move a reader who has scrolled up',
        await arrived() >= 5 && grewAbove(reading, v) > 400 && sameSpot(reading, v),
        `${await arrived()} arrived, grew ${grewAbove(reading, v)} above, ${spotDetail(reading, v)}`)
    })
    await withHeldGifs('no anchoring', { viewport: { width: 1280, height: 800 } }, async (p, letThrough, arrived) => {
      await open(chatRow(p, D.name))
      const reading = await readPastGifs(p)
      const v = await letThrough(5)
      check('N1 without the browser\'s help, pictures arriving above do not move the reader',
        await arrived() >= 5 && grewAbove(reading, v) > 400 && sameSpot(reading, v),
        `${await arrived()} arrived, grew ${grewAbove(reading, v)} above, ${spotDetail(reading, v)}`)
      await open(chatRow(p, B.name))
      const o = await olderPage(p, B.id)
      check('N2 nor does an older page landing', o.landed && sameSpot(o.before, o.after), spotDetail(o.before, o.after))
    }, withoutAnchoring)
    await withHeldGifs('late pictures, phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, async (p, letThrough, arrived) => {
      const before = await open(chatRow(p, D.name))
      const v = await letThrough()
      check('G3 on a phone too, pictures arriving leave the newest message in view',
        await arrived() >= 2 && v.height > before.height && atNewest(v, 'd40'), `grew ${v.height - before.height}, ${brief(v)}`)
    })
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
