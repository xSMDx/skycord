#!/usr/bin/env node
/**
 * Deafen and Mute against the real call, with the connection failing on
 * purpose; and what you set surviving a reload.
 *
 * Two headless browsers sign in as two people who share a server, and both
 * join its voice channel. B talks (the browser's fake microphone). A deafens,
 * then A's connections break the ways a shaky network breaks them, and after
 * each the script watches A's ears and A's microphone:
 *
 * - A's ears, as A's page has them: every audio element and its gain stage,
 *   sampled every 100 ms from the moment of the drop until well after A is
 *   back. "Heard" is an element that is playing, not muted, above volume 0,
 *   or a stage above 0. A deafened A must hear nobody, at any sample, and
 *   holds no voice at all: deafened, the app asks the media server for no
 *   audio. That B is there to be heard is read from the call's people.
 *   Every <audio> the page ever made counts, not only those the app still
 *   lists: one it has lost track of is the one Deafen cannot reach.
 * - A's microphone, as the media server has it: whether A publishes an
 *   unmuted microphone track (RoomServiceClient), so it is the far side's
 *   truth, not the page's opinion.
 *
 * A's microphone is slow to open (E2E_SLOW_MIC_MS, default 1500 ms), as a real
 * device is: that is the window in which the room's voices arrive before the
 * capture, and livekit-client's startAudio, run on every capture, un-muted
 * them (reported 2026-12-09). With a fake device that opens at once the
 * window is too narrow to see.
 *
 * Scenarios:
 *   D1  A deafened; LiveKit drops the room and the app rejoins
 *   D2  A deafened; LiveKit reconnects inside the SDK
 *   D3  A deafened; A's socket drops and comes back
 *   D4  A muted (not deafened); LiveKit drops the room and the app rejoins
 *   D5  A deafened, B turned down to 40 %; A reloads the page and joins again
 *   D6  A deafened; C, a third person, joins the call and talks
 *   D7  A deafened; B leaves the call and joins it again
 *   D8  B muted, A deafened; B unmutes and talks
 *   D9  a moderator server-deafens A mid-call, then lifts it
 *   D10 A is server-deafened before joining, and is lifted during the call
 *   D11 A server-deafened; C joins and leaves: no chime for either
 *   D12 A deafened; A's connection resumes while C joins. Also prints how many
 *       times each of C's tracks was set up on A's page: the SDK holds that
 *       event back during a resume, and two for one track is what left an
 *       element the app had lost track of. Deafened, it should be set up none.
 * D6 to D8 are voices that arrive, or come back, after A deafened, rather than
 * ones A had when deafening (reported 2026-12-13).
 * Each deafened scenario ends by checking the same ear can hear B once A
 * undeafens, so "heard nobody" is never a check that could not fail.
 *
 * Needs, already running (nothing here starts a window):
 *   MongoDB on 127.0.0.1:27017 (any mongo:4.4; this uses its own database,
 *           which it empties first)
 *   LiveKit on ws://127.0.0.1:17880, as in scripts/voice-drops.e2e.mjs
 * and playwright-core (PLAYWRIGHT_CORE=<path to the package>), driving
 * E2E_CHROME_CHANNEL (msedge, chrome) headless, or a browser Playwright
 * downloaded. Starts the API (behind a relay) and Vite from this checkout, or
 * from E2E_ROOT, another checkout, to watch an older build fail the same
 * checks.
 *
 *   node scripts/voice-deafen.e2e.mjs            every scenario
 *   node scripts/voice-deafen.e2e.mjs D1 D4      just those
 *
 * Ports: E2E_API_PORT (3931), E2E_RELAY_PORT (3932), E2E_WEB_PORT (4483).
 * Windows reserves ranges that move between boots (netsh int ipv4 show
 * excludedportrange protocol=tcp); a listen that fails with EACCES means one
 * of these fell inside one, so pass others.
 *
 * Exits 0 when every check passed, 1 otherwise. Prints one line per check.
 */
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import mongoose from 'mongoose'
import { RoomServiceClient, TrackType } from 'livekit-server-sdk'

const require = createRequire(import.meta.url)
const root = process.env.E2E_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core')

const CFG = {
  api: Number(process.env.E2E_API_PORT ?? 3931),
  relay: Number(process.env.E2E_RELAY_PORT ?? 3932),
  web: Number(process.env.E2E_WEB_PORT ?? 4483),
  mongo: process.env.E2E_MONGO_URI ?? 'mongodb://127.0.0.1:27017/sykord_e2e_deafen',
  livekit: {
    url: process.env.E2E_LIVEKIT_URL ?? 'ws://127.0.0.1:17880',
    key: process.env.E2E_LIVEKIT_KEY ?? 'devkey',
    secret: process.env.E2E_LIVEKIT_SECRET ?? 'secretsecretsecretsecretsecret12',
  },
  slowMicMs: Number(process.env.E2E_SLOW_MIC_MS ?? 1500),
}
const WEB = `http://localhost:${CFG.web}`
const only = new Set(process.argv.slice(2).filter(a => /^D\d+$/.test(a)))
const wanted = s => only.size === 0 || only.has(s)

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}
const waitFor = async (fn, ms, every = 250) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(every)
  }
  return last
}

// ── The relay in front of the API (as voice-drops.e2e.mjs) ────────────────
class Relay {
  conns = new Set()
  constructor(listen, target) { this.listen = listen; this.target = target }
  start() {
    this.server = net.createServer(client => {
      const c = { client, upstream: net.connect(this.target, '127.0.0.1'), tag: null, upgrade: false, held: false }
      this.conns.add(c)
      let head = Buffer.alloc(0)
      let decided = false
      client.on('data', chunk => {
        if (!decided) {
          head = Buffer.concat([head, chunk])
          const end = head.indexOf('\r\n\r\n')
          if (end === -1 && head.length < 32768) return
          decided = true
          const text = head.subarray(0, end === -1 ? head.length : end).toString('latin1')
          c.upgrade = /\r\nupgrade:\s*websocket/i.test(text)
          c.tag = /SkycordE2E\/(\w+)/.exec(text)?.[1] ?? null
          c.upstream.write(head)
          return
        }
        if (!c.held) c.upstream.write(chunk)
      })
      c.upstream.on('data', chunk => { if (!c.held) client.write(chunk) })
      client.on('close', () => { if (!c.held) c.upstream.destroy() })
      c.upstream.on('close', () => { client.destroy(); this.conns.delete(c) })
      client.on('error', () => {})
      c.upstream.on('error', () => {})
    })
    return new Promise(r => this.server.listen(this.listen, '127.0.0.1', r))
  }
  /** Close the browser's side of `tag`'s sockets now; hold the API's side open and silent. */
  cut(tag) {
    let n = 0
    for (const c of this.conns) {
      if (!c.upgrade || c.tag !== tag || c.held) continue
      c.held = true
      c.client.destroy()
      n++
    }
    return n
  }
  stop() { for (const c of this.conns) { c.client.destroy(); c.upstream.destroy() } this.server?.close() }
}

// ── Processes ─────────────────────────────────────────────────────────────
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

// ── The media server's own answer ─────────────────────────────────────────
const lk = new RoomServiceClient(CFG.livekit.url.replace(/^ws/, 'http'), CFG.livekit.key, CFG.livekit.secret)
/** Whether the media server has `identity` publishing an unmuted microphone in `room`. */
const micSent = async (room, identity) => {
  try {
    const p = (await lk.listParticipants(room)).find(x => x.identity === identity)
    return !!p?.tracks.some(t => t.type === TrackType.AUDIO && !t.muted)
  } catch (e) { if (e?.code === 'not_found' || e?.status === 404) return false; throw e }
}

// ── The app, as each person has it ────────────────────────────────────────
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

/**
 * What A hears and says, from A's page. `heard` lists whose elements are
 * putting sound out: playing, not muted and above volume 0, or a gain stage
 * above 0. `voices` counts the elements at all, and `people` who else is in
 * the call, so "heard nobody" is only worth something while there is somebody
 * to hear.
 */
const earOf = page => page.evaluate(async () => {
  const v = await import('/src/composables/useVoice.ts')
  const s = await import('/src/composables/useSocket.ts')
  const d = v.debugAudio()
  const byElement = e => !e.liveElementMuted && e.liveElementVolume > 0 && !e.paused
  const heard = d.audioElements
    .filter(e => byElement(e) || (e.stageGain ?? 0) > 0)
    .map(e => e.owner)
  // The app's list cannot show an element it has lost. Count what is audible
  // among every element the page made (see the init script), and say so when
  // there are more than the list accounts for. Music is not in that list, so a
  // scenario that plays a song would have to count it here too.
  const audible = (window.__audioEls ?? []).filter(el => !el.paused && !el.muted && el.volume > 0
    && el.srcObject?.getAudioTracks?.().some(t => t.readyState === 'live')).length
  if (audible > d.audioElements.filter(byElement).length) heard.push('(an element the app lost)')
  return {
    socket: s.connected.value,
    inCall: v.voice.connected,
    deafened: v.voice.localDeafened,
    muted: v.voice.localMuted,
    voices: d.audioElements.length,
    people: v.voice.participants.filter(p => !p.local).map(p => p.id),
    heard,
    volumes: d.audioElements.map(e => ({ owner: e.owner, volume: e.liveElementVolume, muted: e.liveElementMuted })),
  }
})

/** Sample A's ears every 100 ms until `done()` and then `tailMs` more. Returns every owner ever heard, and the most voices held at once. */
const watchEars = async (page, done, tailMs) => {
  const everHeard = new Set()
  let samples = 0, mostVoices = 0, until = Infinity
  const limit = Date.now() + 60_000
  while (Date.now() < Math.min(until, limit)) {
    const e = await earOf(page).catch(() => null)
    if (e) {
      samples++
      e.heard.forEach(h => everHeard.add(h))
      mostVoices = Math.max(mostVoices, e.voices)
      if (until === Infinity && await done(e)) until = Date.now() + tailMs
    }
    await sleep(100)
  }
  return { everHeard: [...everHeard], samples, mostVoices, back: until !== Infinity }
}

/**
 * Who A's page shows as talking, other than A, over `ms`; stops early once
 * `until` has shown. The rings and highlights are drawn from this.
 */
const watchRings = async (page, ms, until) => {
  const ever = new Set()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const on = await page.evaluate(async () => (await import('/src/composables/useVoice.ts')).voice.participants
      .filter(p => p.speaking && !p.local).map(p => p.id)).catch(() => [])
    on.forEach(id => ever.add(id))
    if (until && ever.has(until)) break
    await sleep(100)
  }
  return [...ever]
}

/**
 * A loud, unbroken, wavering tone for the fake microphones. Chromium's own
 * fake device only beeps, too briefly for LiveKit to call anyone a speaker,
 * and a ring nobody can ever show makes "nobody shows as talking" empty.
 */
const talkingWav = file => {
  const rate = 48_000, n = rate * 5
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    const s = i / rate
    const wobble = 0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * s)
    const tone = Math.sin(2 * Math.PI * (220 + 60 * Math.sin(2 * Math.PI * 3 * s)) * s)
      + 0.5 * Math.sin(2 * Math.PI * 700 * s)
    b.writeInt16LE(Math.round(16_000 * wobble * tone / 1.5), 44 + i * 2)
  }
  writeFileSync(file, b)
  return file
}

const join = (page, convId, kind, name) => page.evaluate(async ([convId, kind, name]) => {
  const v = await import('/src/composables/useVoice.ts')
  await v.useVoice().connect(convId, kind, name)
}, [convId, kind, name])
const leave = page => page.evaluate(async () => (await import('/src/composables/useVoice.ts')).useVoice().leave())
/**
 * Through the same controls the user panel uses. A build from before
 * useSelfAudio (E2E_ROOT at v0.23.1) has them on useVoice, in a call.
 */
const press = (page, what) => page.evaluate(async what => {
  let sa
  try { sa = (await import('/src/composables/useSelfAudio.ts')).useSelfAudio() }
  catch { sa = (await import('/src/composables/useVoice.ts')).useVoice() }
  what === 'mute' ? sa.toggleMute() : sa.toggleDeafen()
}, what)
const selfState = page => page.evaluate(async () => {
  const sa = (await import('/src/composables/useSelfAudio.ts')).useSelfAudio()
  return { muted: sa.muted.value, deafened: sa.deafened.value }
})
const simulate = (page, scenario) => page.evaluate(async scenario => {
  const r = (await import('/src/composables/voiceRoom.ts')).getRoom()
  if (!r) throw new Error('no room')
  await r.simulateScenario(scenario)
}, scenario)

const signIn = async (page, who) => {
  page.setDefaultTimeout(90_000)
  await page.goto(WEB)
  await page.evaluate(async ({ email, password }) => {
    const r = await fetch('/auth/login', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: email, password }),
    })
    if (!r.ok) throw new Error(`login ${r.status}`)
  }, who)
  await reloadSignedIn(page, who)
}
const reloadSignedIn = async (page, who) => {
  await page.reload()
  const up = await waitFor(() => page.evaluate(async () => {
    const s = await import('/src/composables/useSocket.ts')
    return s.connected.value
  }).catch(() => false), 90_000)
  if (!up) throw new Error(`${who.name}: no socket after sign-in`)
}

// ── Run ───────────────────────────────────────────────────────────────────
const main = async () => {
  const relay = new Relay(CFG.relay, CFG.api)
  const instanceDir = path.join(tmpdir(), `skycord-e2e-deafen-${process.pid}`)
  mkdirSync(instanceDir, { recursive: true })
  let browser
  try {
    await mongoose.connect(CFG.mongo)
    await mongoose.connection.dropDatabase()
    await relay.start()

    log(`starting the API and Vite from ${root}`)
    const apiProc = startProcess('api', ['ts-node', '--project', 'tsconfig.server.json', '--transpile-only', 'server/index.ts'], {
      NODE_ENV: 'development', PORT: String(CFG.api), MONGO_URI: CFG.mongo,
      JWT_ACCESS_SECRET: 'e2e-access-secret', JWT_REFRESH_SECRET: 'e2e-refresh-secret',
      LIVEKIT_URL: CFG.livekit.url, LIVEKIT_API_KEY: CFG.livekit.key, LIVEKIT_API_SECRET: CFG.livekit.secret,
      LIVEKIT_ADMIN_URL: CFG.livekit.url.replace(/^ws/, 'http'),
      // No instance voice list: the LIVEKIT_URL above is the only media server
      // (voice-servers.json names production).
      VOICE_SERVERS_FILE: path.join(instanceDir, 'none.json'), INSTANCE_DIR: instanceDir,
      CLIENT_ORIGIN: WEB, COOKIE_DOMAIN: 'localhost',
      VITEST: '1',
      MUSIC_SERVICE_URL: '', CLAMD_HOST: '', CLIENT_DIR: '',
    })
    const webProc = startProcess('web', ['vite', '--port', String(CFG.web), '--strictPort', '--host', '127.0.0.1'], {
      API_PORT: String(CFG.relay),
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
      return { id: res.user.id, token: res.accessToken, email, password: 'E2ePass123!', name: display, letter }
    }
    const A = await mk('a', 'Ada E2E')
    const B = await mk('b', 'Bo E2E')
    const C = await mk('c', 'Cy E2E')
    const made = await api('/servers', { token: A.token, body: { name: `Deafen ${tag}` } })
    const voiceId = made.channels.find(c => c.type === 'voice').id
    const room = `voice:${voiceId}`
    await mongoose.connection.db.collection('servers').updateOne({ _id: new mongoose.Types.ObjectId(made.server.id) },
      { $push: { members: { $each: [new mongoose.Types.ObjectId(B.id), new mongoose.Types.ObjectId(C.id)] } } })

    browser = await chromium.launch({
      headless: true,
      channel: process.env.E2E_CHROME_CHANNEL || undefined,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
        `--use-file-for-fake-audio-capture=${talkingWav(path.join(instanceDir, 'talking.wav'))}`],
    })
    const probe = await browser.newContext()
    const baseUa = await (await probe.newPage()).evaluate(() => navigator.userAgent)
    await probe.close()
    const contextFor = who => browser.newContext({ userAgent: `${baseUa} SkycordE2E/${who.letter.toUpperCase()}`, permissions: ['microphone', 'camera'] })
    const ctxA = await contextFor(A), ctxB = await contextFor(B)
    // A real microphone takes a moment to open. See the header.
    await ctxA.addInitScript(ms => {
      const md = navigator.mediaDevices
      if (!md?.getUserMedia) return
      const real = md.getUserMedia.bind(md)
      md.getUserMedia = c => new Promise(r => setTimeout(r, ms)).then(() => real(c))
    }, CFG.slowMicMs)
    await ctxA.addInitScript(() => {
      window.__audioEls = []
      const real = Document.prototype.createElement
      Document.prototype.createElement = function (tag, ...rest) {
        const el = real.call(this, tag, ...rest)
        if (String(tag).toLowerCase() === 'audio') window.__audioEls.push(el)
        return el
      }
    })
    // Every cue useSounds plays is made of oscillators, so counting them on A's
    // page is counting the notes A is played.
    await ctxA.addInitScript(() => {
      window.__notes = 0
      const real = BaseAudioContext.prototype.createOscillator
      BaseAudioContext.prototype.createOscillator = function () { window.__notes++; return real.call(this) }
    })
    const pageA = await ctxA.newPage(), pageB = await ctxB.newPage()
    await signIn(pageA, A)
    await signIn(pageB, B)

    log('A and B join the voice channel')
    await join(pageB, voiceId, 'channel', 'General')
    await join(pageA, voiceId, 'channel', 'General')
    await waitFor(async () => (await earOf(pageA)).inCall, 30_000)
    const hears = async (who, label) => {
      const e = await waitFor(async () => { const x = await earOf(pageA); return x.heard.includes(who.id) ? x : null }, 20_000)
      check(`${label}: A hears ${who.letter.toUpperCase()}`, !!e, e ? '' : JSON.stringify(await earOf(pageA)))
    }
    const hearsB = label => hears(B, label)
    await hearsB('baseline')

    /**
     * "Back" only after the drop has been seen: `isDown` names what going down
     * looks like from the page (the call, or the socket). A reconnect inside
     * the SDK shows nothing on the page, so that one passes no `isDown` and
     * simply watches for longer.
     */
    const backAfter = isDown => {
      let down = !isDown
      return async e => {
        if (isDown?.(e)) down = true
        return down && e.inCall && e.socket && e.people.includes(B.id)
      }
    }

    /** Nothing audible on A's page, and no voice there to be. */
    const deafAndEmpty = async () => { const e = await earOf(pageA); return e.heard.length === 0 && e.voices === 0 }

    /** A deafened, `breakIt()` drops a connection; A must hear nobody, and send nothing, until well after it is back. */
    const deafThrough = async (label, breakIt, isDown, settleMs = 6_000) => {
      if (!(await earOf(pageA)).deafened) await press(pageA, 'deafen')
      const quiet = await waitFor(() => deafAndEmpty(), 5_000)
      check(`${label}: deafened before the drop, A hears nobody and holds no voice`, !!quiet)
      await breakIt()
      const w = await watchEars(pageA, backAfter(isDown), settleMs)
      const after = await earOf(pageA)
      check(`${label}: A is back in the call, with B in it`, w.back && after.inCall, `back: ${w.back}`)
      check(`${label}: A was sent nobody's audio`, w.mostVoices === 0, `${w.mostVoices} voices held`)
      check(`${label}: A heard nobody, at any of ${w.samples} samples`, w.everHeard.length === 0,
        w.everHeard.length ? `heard: [${w.everHeard}]` : '')
      check(`${label}: A is still deafened`, after.deafened === true)
      const sending = await micSent(room, A.id)
      check(`${label}: the media server has no open microphone from A`, !sending)
      // livekit-client's own startAudio un-mutes every attached element. It
      // runs on any capture (a first push-to-talk press, a share with sound)
      // and on iOS whenever the page comes back. The fix keeps the capture out
      // of a deafened rejoin, so run startAudio here directly: the ear must
      // stay deaf through it.
      await pageA.evaluate(async () => {
        await (await import('/src/composables/voiceRoom.ts')).getRoom()?.startAudio()
      }).catch(() => {})
      const poked = await watchEars(pageA, async () => true, 1_000)
      check(`${label}: the SDK's startAudio leaves A deaf`, poked.everHeard.length === 0,
        poked.everHeard.length ? `heard: [${poked.everHeard}]` : '')
      // The same ear, undeafened, must hear B: the checks above could fail.
      await press(pageA, 'deafen')
      await hearsB(`${label}, undeafened`)
    }

    if (wanted('D1')) {
      log('D1: A deafened; LiveKit drops the room and the app rejoins')
      await deafThrough('D1', () => simulate(pageA, 'server-leave').catch(() => {}), e => !e.inCall)
    }
    if (wanted('D2')) {
      log('D2: A deafened; LiveKit reconnects inside the SDK')
      await deafThrough('D2', () => simulate(pageA, 'full-reconnect').catch(() => {}), null, 12_000)
    }
    if (wanted('D3')) {
      log("D3: A deafened; A's socket drops and comes back")
      await deafThrough('D3', async () => { check('D3: relay cut a socket', relay.cut('A') > 0) }, e => !e.socket)
    }
    if (wanted('D4')) {
      log('D4: A muted; LiveKit drops the room and the app rejoins')
      await press(pageA, 'mute')
      const shut = await waitFor(async () => !(await micSent(room, A.id)), 10_000)
      check('D4: muted before the drop, the media server has no open microphone from A', !!shut)
      await simulate(pageA, 'server-leave').catch(() => {})
      let leaked = false
      const back = backAfter(e => !e.inCall)
      const w = await watchEars(pageA, async e => {
        if (await micSent(room, A.id)) leaked = true
        return back(e)
      }, 6_000)
      check('D4: A is back in the call', w.back)
      for (let i = 0; i < 10 && !leaked; i++) { if (await micSent(room, A.id)) leaked = true; await sleep(300) }
      check('D4: after the rejoin, A never sent an open microphone', !leaked)
      check('D4: A is still muted', (await earOf(pageA)).muted === true)
      await press(pageA, 'mute')
      const open = await waitFor(() => micSent(room, A.id), 15_000)
      check('D4, unmuted: the media server has A\'s microphone open', !!open)
    }
    if (wanted('D5')) {
      log('D5: A deafened, B at 40 %; A reloads and joins again')
      await pageA.evaluate(async id => (await import('/src/composables/useVoice.ts')).setUserPref(id, { volume: 40 }), B.id)
      await press(pageA, 'deafen')
      await reloadSignedIn(pageA, A)
      const s = await selfState(pageA)
      check('D5: after the reload, out of the call, A is shown deafened', s.deafened === true, JSON.stringify(s))
      const kept = await pageA.evaluate(async id => (await import('/src/composables/useVoice.ts')).userPref(id).volume, B.id)
      check('D5: after the reload, B is still at 40 %', kept === 40, `volume ${kept}`)
      // Watched from the moment the join starts.
      const joining = join(pageA, voiceId, 'channel', 'General')
      const w2 = await watchEars(pageA, backAfter(null), 6_000)
      await joining
      check('D5: the call after the reload starts deafened, and A heard nobody', w2.back && w2.everHeard.length === 0 && (await earOf(pageA)).deafened,
        `back: ${w2.back}, heard: [${w2.everHeard}]`)
      check('D5: the call after the reload was sent nobody\'s audio', w2.mostVoices === 0, `${w2.mostVoices} voices held`)
      check('D5: the media server has no open microphone from A', !(await micSent(room, A.id)))
      await press(pageA, 'deafen')
      await hearsB('D5, undeafened')
      const vol = (await earOf(pageA)).volumes.find(v => v.owner === B.id)?.volume
      check('D5: B is heard at 40 %', typeof vol === 'number' && Math.abs(vol - 0.4) < 0.01, `element volume ${vol}`)
    }

    /**
     * A deafened, then `arrive()` brings a voice A did not have when it
     * deafened. A must hear nobody, and be sent nothing, from before it until
     * a while after that person is on A's list, and must hear them once
     * undeafened.
     */
    const deafWhileArriving = async (label, who, arrive) => {
      if (!(await earOf(pageA)).deafened) await press(pageA, 'deafen')
      const quiet = await waitFor(() => deafAndEmpty(), 5_000)
      check(`${label}: deafened, A hears nobody and holds no voice`, !!quiet)
      const arriving = arrive()
      const w = await watchEars(pageA, async e => e.people.includes(who.id), 6_000)
      await arriving
      check(`${label}: ${who.letter.toUpperCase()} is in the call, as A sees it`, w.back)
      check(`${label}: A was sent nobody's audio`, w.mostVoices === 0, `${w.mostVoices} voices held`)
      check(`${label}: A heard nobody, at any of ${w.samples} samples`, w.everHeard.length === 0,
        w.everHeard.length ? `heard: [${w.everHeard}]` : '')
      check(`${label}: A is still deafened`, (await earOf(pageA)).deafened === true)
      await press(pageA, 'deafen')
      await hears(who, `${label}, undeafened`)
    }

    if (wanted('D6')) {
      log('D6: A deafened; C joins the call and talks')
      const ctxC = await contextFor(C)
      const pageC = await ctxC.newPage()
      await signIn(pageC, C)
      await deafWhileArriving('D6', C, () => join(pageC, voiceId, 'channel', 'General'))
      await leave(pageC).catch(() => {})
    }
    if (wanted('D7')) {
      log('D7: A deafened; B leaves the call and joins it again')
      if (!(await earOf(pageA)).deafened) await press(pageA, 'deafen')
      await leave(pageB)
      await waitFor(async () => !(await earOf(pageA)).people.includes(B.id), 15_000)
      await deafWhileArriving('D7', B, () => join(pageB, voiceId, 'channel', 'General'))
    }
    if (wanted('D8')) {
      log('D8: B muted, A deafened; B unmutes and talks')
      await press(pageB, 'mute')
      await waitFor(async () => !(await micSent(room, B.id)), 10_000)
      if (!(await earOf(pageA)).deafened) await press(pageA, 'deafen')
      const quiet = await waitFor(() => deafAndEmpty(), 5_000)
      check('D8: deafened, A hears nobody and holds no voice', !!quiet)
      await press(pageB, 'mute')
      const w = await watchEars(pageA, () => micSent(room, B.id), 6_000)
      check("D8: B's microphone is open again", w.back)
      check("D8: A was sent nobody's audio", w.mostVoices === 0, `${w.mostVoices} voices held`)
      check(`D8: A heard nobody, at any of ${w.samples} samples`, w.everHeard.length === 0,
        w.everHeard.length ? `heard: [${w.everHeard}]` : '')
      await press(pageA, 'deafen')
      await hearsB('D8, undeafened')
    }

    if (wanted('D12')) {
      log("D12: A deafened; A's connection resumes while C joins the call")
      const ctxC = await contextFor(C)
      const pageC = await ctxC.newPage()
      await signIn(pageC, C)
      await pageA.evaluate(async () => {
        const r = (await import('/src/composables/voiceRoom.ts')).getRoom()
        window.__setUps = {}
        r.on('trackSubscribed', t => { window.__setUps[t.sid] = (window.__setUps[t.sid] ?? 0) + 1 })
      })
      await deafWhileArriving('D12', C, () => Promise.all([
        simulate(pageA, 'resume-reconnect').catch(() => {}),
        join(pageC, voiceId, 'channel', 'General'),
      ]))
      log(`D12: set-ups per track on A's page: ${JSON.stringify(await pageA.evaluate(() => window.__setUps))}`)
      await leave(pageC).catch(() => {})
    }

    /*
     * A moderator's server deafen, landing while A is in the call. B is made
     * the server's owner to be able to do it: A, who made the server, cannot
     * be moderated by anyone else.
     */
    const modDeafen = async deafen => {
      await mongoose.connection.db.collection('servers').updateOne({ _id: new mongoose.Types.ObjectId(made.server.id) },
        { $set: { owner: new mongoose.Types.ObjectId(B.id) } })
      return api(`/servers/${made.server.id}/members/${A.id}/voice`, { token: B.token, method: 'PATCH', body: { deafen } })
    }
    const ownState = async () => {
      if (!(await earOf(pageA)).deafened) return
      await press(pageA, 'deafen')
    }
    /** A server-deafened and settled: nobody is heard and nobody shows as talking. */
    const roomIsSilent = async label => {
      await waitFor(() => deafAndEmpty(), 5_000)
      const w = await watchEars(pageA, async () => true, 3_000)
      check(`${label}: A hears nobody, at any of ${w.samples} samples`, w.everHeard.length === 0,
        w.everHeard.length ? `heard: [${w.everHeard}]` : '')
      check(`${label}: A is sent nobody's audio`, w.mostVoices === 0, `${w.mostVoices} voices held`)
      const rings = await watchRings(pageA, 4_000)
      check(`${label}: nobody shows as talking`, rings.length === 0, rings.length ? `ringing: [${rings}]` : '')
    }
    const roomIsBack = async label => {
      await hearsB(label)
      const rings = await watchRings(pageA, 8_000, B.id)
      check(`${label}: B shows as talking again`, rings.includes(B.id))
    }

    if (wanted('D9')) {
      log('D9: a moderator server-deafens A mid-call, then lifts it')
      await ownState()
      await roomIsBack('D9, before')
      const on = await modDeafen(true)
      check('D9: the deafen was applied to the live call', on.live === 'applied', `live: ${on.live}`)
      await roomIsSilent('D9, server-deafened')
      check('D9: the media server has no open microphone from A', !(await micSent(room, A.id)))
      await modDeafen(false)
      await roomIsBack('D9, lifted, without rejoining')
      check('D9: lifted, A\'s microphone is open again', !!await waitFor(() => micSent(room, A.id), 15_000))

      // A's own deafen is A's own: a moderator lifting theirs must not undo it.
      await press(pageA, 'deafen')
      await modDeafen(true)
      await modDeafen(false)
      await sleep(1_500)
      await roomIsSilent('D9, own deafen kept after the lift')
      check('D9: A is still deafened', (await earOf(pageA)).deafened === true)
      await press(pageA, 'deafen')
      await roomIsBack('D9, undeafened')
    }
    if (wanted('D10')) {
      log('D10: A is server-deafened, joins the call, and is then lifted')
      await ownState()
      await leave(pageA)
      await modDeafen(true)
      await join(pageA, voiceId, 'channel', 'General')
      await waitFor(async () => (await earOf(pageA)).inCall, 30_000)
      await roomIsSilent('D10, joined server-deafened')
      await modDeafen(false)
      await roomIsBack('D10, lifted, without rejoining')
    }
    if (wanted('D11')) {
      log('D11: A server-deafened; C joins the call and leaves it')
      await ownState()
      const ctxC = await contextFor(C)
      const pageC = await ctxC.newPage()
      await signIn(pageC, C)
      const notes = () => pageA.evaluate(() => window.__notes)
      const onList = () => pageA.evaluate(async id => (await import('/src/composables/useVoice.ts')).voice.participants
        .some(p => p.id === id), C.id)
      /** C comes and goes; how many notes A was played, and whether A's list saw C. */
      const visit = async () => {
        const before = await notes()
        await join(pageC, voiceId, 'channel', 'General')
        const seen = !!await waitFor(onList, 20_000)
        await sleep(1_000)
        await leave(pageC)
        await waitFor(async () => !(await onList()), 20_000)
        await sleep(1_000)
        return { seen, played: await notes() - before }
      }
      const heard = await visit()
      check('D11, before: C joining and leaving chimes', heard.seen && heard.played > 0, `${heard.played} notes`)
      await modDeafen(true)
      await sleep(1_500)
      const quiet = await visit()
      check('D11: server-deafened, C joining and leaving is silent', quiet.seen && quiet.played === 0,
        `${quiet.played} notes, C seen: ${quiet.seen}`)
      await modDeafen(false)
      await sleep(1_500)
      const again = await visit()
      check('D11, lifted: the chimes are back', again.seen && again.played > 0, `${again.played} notes`)
    }

    await leave(pageA).catch(() => {})
    await leave(pageB).catch(() => {})
  } catch (e) {
    check('run', false, e?.stack ?? String(e))
  } finally {
    await browser?.close().catch(() => {})
    relay.stop()
    stopProcesses()
    await mongoose.disconnect().catch(() => {})
  }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exit(failed ? 1 : 0)
}

main()
