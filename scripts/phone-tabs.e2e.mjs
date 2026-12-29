#!/usr/bin/env node
/**
 * The phone's four tabs in the real app: each one opens, the edge swipe that
 * goes back, the connection strip and the bar at large text.
 *
 * Four widths in Dark and Light, and one with reduced motion, at the same time:
 *
 *   T1  each tab opens and says where it is
 *   T2  nothing scrolls sideways
 *   T3  everything tappable in the bar and the heads is at least 44px
 *   T4  the last row of each list scrolls clear of the bar
 *   E1  a drag from the edge goes back, from a message, from between two
 *       messages and from the header; a short slow one stays
 *   E2  a drag down from the edge scrolls and goes nowhere
 *   E3  a swipe the browser takes away settles on the conversation
 *   E4  the row of picked files still scrolls sideways under a finger
 *   S1  offline, the strip is under the head of each tab and covers nothing
 *   S2  the same in a conversation, and with a status bar above
 *   S3  "Back online" leaves without covering the head
 *   B1  the bar is 60px and the safe area, and the lists end where it starts
 *   B2  at twice the text size it grows with its labels, and the badges leave
 *       the icons to be seen
 *
 * And once, at 390 wide, joining from Voice:
 *
 *   J1  a room that waits for its server says Joining; a room picked meanwhile
 *       is the one joined, and stays
 *   J2  a call that ends by itself leaves a channel opened by a notification
 *       on screen
 *   J3  a join that waits is dropped when another tab is opened
 *   J4  and when a server’s notices are opened from their notification
 *   J5  so is the join of an invite into a voice room
 *   J6  two taps on Join in the sheet still join that room
 *   J7  and an invite into a voice room, left alone, is joined
 *
 * And, each on an account of its own, what is behind the tabs:
 *
 *   V1  the view follows the tab whose list is up
 *   V2  the listed server is deleted under each tab: the tab stays
 *   V3  deleted while its channel is up, the screen slides off before it
 *       shows another server
 *   V4  a server that fails to open leaves the chat opened since
 *   V5  and choosing Servers again tries again
 *   V6  a list of servers that did not come is said, with Try again
 *   V7  back to a voice call by its bar and away, Chats has its view
 *   V8  a ring accepted puts its chat under Chats
 *   V9  leaving the server of your call shows no other one on the way
 *   V10 the Servers tab falls back to a server that did not fail to open
 *   O1-O5 what was opened from a tab, search or a notification goes back to it
 *   B1-B3 Back: a sheet, a conversation, a tab, Chats, then out; not in a call
 *   N   someone with no server and no friend can do something on every tab
 *   K1-K4 Chats and Voice stay where they were, take in what arrived while
 *       hidden, and Tab never lands in them
 *   F1  rooms that did not come are said, and come back with the connection
 *   F2  a call joined from You leaves no channel read behind
 *   T1-T5 offline over Settings and a call, turned and widened, on the Servers
 *       head when back, and signed out and in
 *
 * Headless Chrome has a back swipe of its own, so the app is made the first
 * entry in its history. The edge swipe is only the app's when it is installed,
 * hence navigator.standalone.
 *
 * What it needs and which settings it takes: scripts/lib/e2eApp.mjs.
 * Prints one line per check. Exits 0 when every check passed, 1 otherwise.
 */
import { api, befriend, breakable, check, connectAs, makeServer, openTab, register, runE2E, serverCounts, sleep, waitFor, PASSWORD } from './lib/e2eApp.mjs'

const WEB = `http://localhost:${process.env.E2E_WEB_PORT ?? 4511}`

const SIZES = [
  ...[320, 360, 390, 430].flatMap(width => ['dark', 'light'].map(theme => ({ width, theme }))),
  { width: 390, theme: 'dark', reducedMotion: 'reduce' },
].map(({ width, theme, reducedMotion }) => ({
  size: `${width} ${theme}${reducedMotion ? ' reduced' : ''}`, phone: true,
  viewport: { width, height: width < 390 ? 640 : 844 }, light: theme === 'light', reducedMotion,
}))

const TABS = [
  { name: 'Chats', head: '.sidebar .pch', title: '.sidebar .pth-title', body: '.sidebar .pch ~ .sb-body', row: '.pc-row' },
  { name: 'Servers', head: '.sidebar .sb-header', title: '.sb-header-name', body: '.sidebar .sb-header ~ .sb-body', row: '.ch-item' },
  { name: 'Voice', head: '.sidebar .pth', title: '.sidebar .pth-title', body: '.pvt-body', row: '.pvt-body > *' },
  { name: 'You', head: '.sidebar .pth', title: '.sidebar .pth-title', body: '.pyt-body', row: '.pyt-body button' },
]

/** As Android's text size does: every text twice as big, its line with it. */
const bigText = (page, factor = 2) => page.evaluate(factor => {
  const all = [...document.querySelectorAll('body, body *')]
  const was = all.map(e => { const s = getComputedStyle(e); return [parseFloat(s.fontSize), s.lineHeight] })
  all.forEach((e, i) => {
    e.style.setProperty('font-size', `${was[i][0] * factor}px`, 'important')
    if (was[i][1].endsWith('px')) e.style.setProperty('line-height', `${parseFloat(was[i][1]) * factor}px`, 'important')
  })
}, factor)

runE2E('tabs', async ({ open, signIn, shot, together }) => {
  const F = await register('f', 'Fin Adler')
  const crowd = await Promise.all(Array.from({ length: 12 }, (_, i) => register(`c${i}`, `Crowd ${i + 1}`)))
  const dm = (from, to, content) => api(`/messages/dm/${to.id}`, { token: from.token, body: { content, authorName: from.name } })

  const phone = async at => {
    const { size } = at
    const say = (name, ok, detail) => check(`${size}  ${name}`, ok, detail)
    const me = await register(size.replace(/ /g, ''), `Me ${size}`)
    for (const p of [F, ...crowd]) await befriend(p, me)
    const server = await makeServer(F, `Studio ${size}`, [me], Array.from({ length: 16 }, (_, i) => `room-${i + 1}`))
    for (const p of crowd) await dm(p, me, 'hello')
    // Two writers in turn, so that the messages stand apart.
    for (let i = 0; i < 24; i++) await (i % 2 ? dm(F, me, `their line ${i}`) : dm(me, F, `my line ${i}`))

    const ctx = await open(at)
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    const line = await breakable(ctx)
    const page = await signIn(ctx, me)
    const cdp = await ctx.newCDPSession(page)
    await page.locator(`.pc-row[data-chat="${F.id}"]`).waitFor()
    await cdp.send('Page.resetNavigationHistory')
    await sleep(1200)

    const box = sel => page.evaluate(sel => {
      const e = [...document.querySelectorAll(sel)].find(e => e.getBoundingClientRect().width > 0)
      const r = e?.getBoundingClientRect()
      return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } : null
    }, sel)
    const sideways = () => page.evaluate(() => document.scrollingElement.scrollWidth > innerWidth
      || [...document.querySelectorAll('.sb-body, .pvt-body, .pyt-body, .ml')].some(e => e.clientWidth && e.scrollWidth > e.clientWidth))
    const small = () => page.evaluate(() => [...document.querySelectorAll('.ptb button, .sidebar .pth button, .sidebar .sb-header, .chat-header button')]
      .map(e => [e, e.getBoundingClientRect()])
      .filter(([, r]) => r.width > 0 && r.left >= 0 && r.right <= innerWidth && (r.height < 43.5 || r.width < 43.5))
      .map(([e, r]) => `${e.className} ${Math.round(r.width)}x${Math.round(r.height)}`))
    const goTab = async name => { await openTab(page, name); await sleep(900) }

    // ── The tabs ──────────────────────────────────────────────────────────
    for (const tab of TABS) {
      await goTab(tab.name)
      const where = await page.evaluate(t => ({
        current: document.querySelector('.ptb-tab[aria-current="page"] .ptb-label')?.textContent.trim(),
        title: document.querySelector(t)?.textContent.trim(),
      }), tab.title)
      say(`T1 ${tab.name}: opens and says where it is`, where.current === tab.name && where.title === (tab.name === 'Servers' ? server.name : tab.name), JSON.stringify(where))
      say(`T2 ${tab.name}: nothing scrolls sideways`, !(await sideways()))
      const tiny = await small()
      say(`T3 ${tab.name}: bar and head targets are 44px`, tiny.length === 0, tiny.join(', '))
      const last = await page.evaluate(({ body, row }) => {
        const b = document.querySelector(body)
        if (b) b.scrollTop = b.scrollHeight
        const rows = [...document.querySelectorAll(row)].filter(e => e.getBoundingClientRect().height > 0)
        const r = rows.at(-1)?.getBoundingClientRect()
        const bar = document.querySelector('.ptb').getBoundingClientRect()
        return r ? { row: Math.round(r.bottom), bar: Math.round(bar.top) } : null
      }, tab)
      say(`T4 ${tab.name}: the last row scrolls clear of the bar`, !!last && last.row <= last.bar, JSON.stringify(last))
      await page.evaluate(body => { const b = document.querySelector(body); if (b) b.scrollTop = 0 }, tab.body)
    }

    // ── The edge swipe ────────────────────────────────────────────────────
    await goTab('Chats')
    const openChat = async () => {
      if (await page.locator('.shell.m-chat').count()) return
      await page.locator(`.pc-row[data-chat="${F.id}"] .pc-main`).tap()
      await sleep(900)
    }
    /** A conversation that is surely in its place, after whatever went before. */
    const fresh = async () => {
      const stuck = await page.locator('.shell.m-drag').count()
      if (stuck) { await page.reload(); await page.locator(`.pc-row[data-chat="${F.id}"]`).waitFor(); await sleep(800) }
      await openChat()
    }
    const state = () => page.evaluate(() => ({
      up: !!document.querySelector('.shell.m-chat'), drag: !!document.querySelector('.shell.m-drag'),
      m: Number(document.querySelector('.shell').style.getPropertyValue('--m')),
    }))
    const finger = async (from, by, { ms = 240, steps = 12, end = 'touchEnd' } = {}) => {
      const at = i => [{ x: Math.round(from.x + by.x * i / steps), y: Math.round(from.y + by.y * i / steps) }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      for (let i = 1; i <= steps; i++) { await sleep(ms / steps); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) }) }
      await cdp.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] })
      await sleep(900)
    }
    await openChat()
    /** Heights at the edge: on a message, between two, and on the header. */
    const starts = () => page.evaluate(() => {
      const list = document.querySelector('.chat .ml').getBoundingClientRect()
      const head = document.querySelector('.chat-header').getBoundingClientRect()
      const found = { header: head.top + head.height / 2 }
      for (let y = list.top + 60; y < list.bottom - 60; y += 2) {
        const hit = document.elementFromPoint(12, y)
        const kind = hit.closest('.msg') ? 'message' : 'between'
        found[kind] ??= y + 1
      }
      return found
    })
    const ys = await starts()
    for (const kind of ['message', 'between', 'header']) {
      await fresh()
      if (ys[kind] === undefined) { say(`E1 from ${kind}: a place to start`, false, JSON.stringify(ys)); continue }
      await finger({ x: 12, y: ys[kind] }, { x: 60, y: 0 }, { ms: 900 })
      let s = await state()
      say(`E1 from ${kind}: a short slow drag stays`, s.up && !s.drag && s.m === 1, JSON.stringify(s))
      await fresh()
      await finger({ x: 23, y: ys[kind] }, { x: size.startsWith('320') ? 240 : 280, y: 0 })
      s = await state()
      say(`E1 from ${kind}: a long drag goes back`, !s.up && !s.drag && s.m === 0, JSON.stringify(s))
    }
    await fresh()
    const top = () => page.evaluate(() => document.querySelector('.chat .ml').scrollTop)
    const before = await top()
    await finger({ x: 12, y: at.viewport.height * 0.4 }, { x: 0, y: 220 })
    const s2 = await state()
    say('E2: a drag down from the edge scrolls and stays', Math.abs(await top() - before) > 60 && s2.up && s2.m === 1, `${before} to ${await top()} ${JSON.stringify(s2)}`)

    await fresh()
    await finger({ x: 12, y: at.viewport.height * 0.5 }, { x: 150, y: 0 }, { end: 'touchCancel' })
    const s3 = await state()
    say('E3: a swipe taken away settles on the conversation', s3.up && !s3.drag && s3.m === 1, JSON.stringify(s3))

    await fresh()
    await page.locator('.chat input[type="file"]').setInputFiles(Array.from({ length: 8 }, (_, i) => ({ name: `note-${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('a note') })))
    const tray = page.locator('.chat .tray')
    await tray.waitFor()
    await sleep(900)
    const t = await tray.boundingBox()
    await finger({ x: t.x + t.width * 0.8, y: t.y + t.height / 2 }, { x: -160, y: 0 })
    const moved = await tray.evaluate(e => e.scrollLeft)
    say('E4: the row of picked files scrolls sideways', moved > 40 && (await state()).up, `${moved}`)
    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await sleep(900)

    // ── The strip ─────────────────────────────────────────────────────────
    /** Where the strip is against a head and what is under it, on the screen showing. */
    const strip = (head, body) => page.evaluate(({ head, body }) => {
      const seen = sel => [...document.querySelectorAll(sel)].find(e => {
        const r = e.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && r.left < innerWidth - 1 && r.right > 1 && getComputedStyle(e).visibility !== 'hidden'
      })
      // The strip of this screen: the one behind or beside it has its own.
      const cb = seen(body.startsWith('.chat') ? '.chat .cb' : '.sidebar .cb'), h = seen(head), b = seen(body)
      if (!cb || !h || !b) return { cb: !!cb, head: !!h, body: !!b }
      const [c, hr, br] = [cb, h, b].map(e => e.getBoundingClientRect())
      const inside = (el, x, y) => el.contains(document.elementFromPoint(x, y))
      return {
        under: c.top >= hr.bottom - 0.5, over: br.top >= c.bottom - 0.5,
        seen: inside(cb, c.left + 6, c.top + c.height / 2), headSeen: inside(h, hr.left + hr.width / 2, hr.top + hr.height / 2),
        list: br.height >= 200, at: [hr.bottom, c.top, c.bottom, br.top].map(Math.round),
      }
    }, { head, body })
    const good = r => r.under && r.over && r.seen && r.headSeen && r.list
    const up = () => waitFor(async () => (await page.locator('.sidebar .cb:visible').count()) > 0, 8000)

    await line.cut()
    await up()
    await sleep(600)
    for (const tab of TABS) {
      await goTab(tab.name)
      const r = await strip(tab.head, tab.body)
      say(`S1 ${tab.name}: offline, the strip is between the head and the list`, good(r), JSON.stringify(r))
      await shot(page, `strip-${tab.name}`, size)
    }
    await goTab('Chats')
    // A browser that says it is offline gets the strip that offers to try again.
    await page.evaluate(() => dispatchEvent(new Event('offline')))
    await sleep(600)
    const reach = await page.evaluate(() => {
      const b = document.querySelector('.sidebar .cb-retry')
      if (!b) return null
      const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      return [-21, 0, 21].map(d => document.elementFromPoint(x, y + d) === b)
    })
    say('S1: Try again can be hit over 44px', !!reach && reach.every(Boolean), JSON.stringify(reach))
    await shot(page, 'strip-bad', size)
    await openChat()
    await shot(page, 'strip-bad-chat', size)
    let r = await strip('.chat-header', '.chat .ml')
    say('S2: in a conversation it is between the header and the messages', good(r), JSON.stringify(r))
    await shot(page, 'strip-chat', size)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 30, topMax: 30 } })
    await sleep(600)
    r = await strip('.chat-header', '.chat .ml')
    say('S2: the same under a status bar', good(r), JSON.stringify(r))
    await shot(page, 'strip-chat-inset', size)
    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await sleep(900)
    for (const tab of TABS.slice(0, 2)) {
      await goTab(tab.name)
      r = await strip(tab.head, tab.body)
      say(`S2 ${tab.name}: between the head and the list under a status bar`, good(r), JSON.stringify(r))
      await shot(page, `strip-inset-${tab.name}`, size)
    }
    const head = await box('.sidebar .sb-header')
    say('S2: the status bar is added to the server head, not taken out of it', Math.abs(head.height - 78) <= 1.5, `${head.height}`)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} })

    await goTab('Chats')
    // Watched frame by frame from "Back online" to gone. A line that was down
    // for long has stopped trying, and waits to be asked.
    line.restore()
    const watching = page.evaluate(() => new Promise(done => {
      const end = performance.now() + 100_000
      let hit = 0, ok = false
      const step = () => {
        const cb = document.querySelector('.cb')
        ok ||= !!cb?.classList.contains('ok')
        const h = document.querySelector('.sidebar .pch')
        const r = h.getBoundingClientRect()
        for (const y of [r.top + 4, r.top + r.height / 2]) if (!h.contains(document.elementFromPoint(r.left + r.width / 2, y))) hit++
        if ((ok && !cb) || performance.now() > end) done({ ok, gone: !cb, hit })
        else requestAnimationFrame(step)
      }
      step()
    }))
    await page.locator('.sidebar .cb-retry').tap({ timeout: 2000 }).catch(() => {})
    const covered = await watching
    say('S3: "Back online" comes and goes without covering the head', covered.ok && covered.gone && covered.hit === 0, JSON.stringify(covered))

    // ── The bar ───────────────────────────────────────────────────────────
    for (const p of [F, crowd[0], crowd[1]]) await dm(p, me, 'news')
    for (let i = 0; i < 3; i++) await api(`/servers/${server.id}/channels/${server.text['room-1']}/messages`, { token: F.token, body: { content: `n${i}`, authorName: F.name } })
    await sleep(1500)
    const bar = () => page.evaluate(() => {
      const nav = document.querySelector('.ptb').getBoundingClientRect()
      const side = [...document.querySelectorAll('.shell .sidebar')].find(e => e.getClientRects().length).getBoundingClientRect()
      const labels = [...document.querySelectorAll('.ptb-label')]
      const badges = [...document.querySelectorAll('.ptb-icon')].flatMap(i => {
        const badge = i.querySelector('.ub'), icon = i.querySelector('svg').getBoundingClientRect()
        if (!badge) return []
        const b = badge.getBoundingClientRect()
        const w = Math.max(0, Math.min(b.right, icon.right) - Math.max(b.left, icon.left))
        const h = Math.max(0, Math.min(b.bottom, icon.bottom) - Math.max(b.top, icon.top))
        return [{ text: badge.textContent.trim(), covers: Math.round(100 * w * h / (icon.width * icon.height)), off: b.left < 0 || b.right > innerWidth || b.top < nav.top - 6 }]
      })
      return {
        height: Math.round(nav.height), listEnds: Math.round(side.bottom), barStarts: Math.round(nav.top),
        cut: labels.filter(l => l.scrollWidth > l.clientWidth || l.scrollHeight > l.clientHeight + 1 || l.getBoundingClientRect().bottom > nav.bottom).map(l => l.textContent),
        badges,
      }
    })
    await goTab('Chats')
    let b = await bar()
    say('B1: the bar is 60px', b.height === 60, JSON.stringify(b))
    say('B1: the list ends where the bar starts', Math.abs(b.listEnds - b.barStarts) <= 1, JSON.stringify(b))
    const clear = (at, most) => at.badges.length >= 2 && at.badges.every(x => x.covers <= most && !x.off)
    say('B1: a small count leaves the icons to be seen', b.badges.some(x => x.text.startsWith('3')) && clear(b, 35), JSON.stringify(b.badges))
    await shot(page, 'bar-100', size)
    // A gesture bar under the screen, turning up after the bar was drawn.
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34, bottomMax: 34 } })
    await sleep(700)
    const over = await bar()
    const room = await page.evaluate(() => [document.documentElement.style.getPropertyValue('--tabbar-h'), getComputedStyle(document.querySelector('.ts')).bottom])
    say('B1: over a bottom inset the bar is 94px, the list ends on it and a toast stands 24px over it',
      over.height === 94 && Math.abs(over.listEnds - over.barStarts) <= 1 && room[0] === '94px' && room[1] === '118px', JSON.stringify([over.height, over.listEnds, over.barStarts, room]))
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} })
    await sleep(700)
    // A hundred chats to make a real "99+" are too many to stage nine times, so
    // the badges are handed the words.
    await page.evaluate(() => document.querySelectorAll('.ptb .ub').forEach(u => { u.textContent = '99+' }))
    b = await bar()
    say('B1: 99+ leaves the icons to be seen', clear(b, 35), JSON.stringify(b.badges))
    await shot(page, 'bar-100-99', size)
    await bigText(page)
    await sleep(700)
    b = await bar()
    say('B2: at 200% text no label is cut', b.cut.length === 0, JSON.stringify(b))
    say('B2: the bar grew with its labels', b.height > 60, `${b.height}`)
    say('B2: the list ends where the bar starts', Math.abs(b.listEnds - b.barStarts) <= 1, JSON.stringify(b))
    say('B2: 99+ leaves the icons to be seen', clear(b, 45), JSON.stringify(b.badges))
    await shot(page, 'bar-200', size)
  }

  // ── Joining from Voice ──────────────────────────────────────────────────
  // The call server is made to say no: a call shows that for a while and then
  // ends by itself, with or without a media server running.
  const joining = async at => {
    const say = (name, ok, detail) => check(`${at.size}  ${name}`, ok, detail)
    const me = await register('joins', 'Me Joins')
    await befriend(F, me)
    const [a, b, c, d, e, h, i] = await Promise.all(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Hotel', 'India'].map(async name => {
      // India is the one I am only invited to.
      const server = await makeServer(F, name, name === 'India' ? [] : [me])
      const { channels } = await api(`/servers/${server.id}`, { token: F.token })
      return { ...server, name, room: channels.find(x => x.type === 'voice').id }
    }))
    const ctx = await open(at)
    // The Android app's bridge, for a tap on a notification.
    await ctx.addInitScript(() => {
      window.__app = {}
      window.skycordAndroid = { platform: 'android', changeInstance: () => {}, seen: () => {},
        onBack: () => () => {}, onOpenConversation: open => { window.__app.open = open; return () => {} } }
      window.__notes = []
      window.Notification = class {
        static permission = 'granted'
        constructor(title, options) { this.text = `${title} ${options?.body}`; window.__notes.push(this) }
        close() {}
      }
    })
    const { invite } = await api(`/servers/${i.id}/invites`, { token: F.token, body: { expiry: '7d', channel: i.room } })
    await api(`/messages/dm/${me.id}`, { token: F.token, body: { content: `${WEB}/join/${invite.code}`, authorName: F.name } })
    const page = await signIn(ctx, me)
    const asked = []
    await page.route('**/voice/token', route => {
      asked.push(route.request().postDataJSON().conversationId)
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"No calls here"}' })
    })
    /** Keeps a server’s opening waiting, at its last request, until the returned function is called. */
    const hold = async server => {
      let letGo
      const held = new Promise(done => { letGo = done })
      await page.route(`**/channels/${server.text.general}/messages*`, async route => { await held; await route.continue() })
      return letGo
    }
    const join = (server, verb = 'Join') => page.locator(`.pvt-body .pvt-join[aria-label="${verb} General, ${server.name}"]`)
    const calls = () => asked.map(id => [a, b, c, d, e, h, i].find(x => String(id).includes(x.room))?.name ?? id)
    // A refused call stays up for about ten seconds, on its screen or in the bar.
    const callOver = () => sleep(14_000)
    const onScreen = () => page.evaluate(() => ({
      chat: !!document.querySelector('.shell.m-chat'),
      call: [...document.querySelectorAll('.pcb, .pcs')].some(e => e.getClientRects().length),
      header: document.querySelector('.chat-header')?.textContent.trim() ?? '',
    }))

    await page.locator('.ptb').waitFor()
    await openTab(page, 'Servers')
    await page.locator('.ri', { has: page.locator(`img[alt="${b.name}"]`) }).tap()
    await sleep(900)
    await openTab(page, 'Voice')
    await join(a).waitFor()

    const letAlphaGo = await hold(a)
    await join(a).tap()
    const said = await join(a, 'Joining').waitFor({ timeout: 5000 }).then(() => true, () => false)
    say('J1: the room that waits says Joining', said && (await join(a, 'Joining').textContent()).includes('Joining'))
    await shot(page, 'joining', at.size)
    if (said) await join(a, 'Joining').tap()
    await join(b).tap()
    await page.locator('.pcs').waitFor()
    letAlphaGo()
    await sleep(3000)
    const title = await page.locator('.pcs').textContent().catch(() => '')
    say('J1: the room picked meanwhile is the only one joined, and stays',
      calls().join() === b.name && title.includes(b.name), `asked for ${calls()}; ${title.slice(0, 60)}`)

    await callOver()
    // A call that stays joining: its media server is let in and never answers.
    await page.unroute('**/voice/token')
    await page.route('**/voice/token', route => {
      const room = route.request().postDataJSON().conversationId
      asked.push(room)
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ token: 't', url: 'wss://media.invalid', room, voiceServer: null }) })
    })
    let media
    await page.routeWebSocket(/media\.invalid/, ws => { media = ws })
    await join(b).tap()
    await page.locator('.pcs').waitFor()
    await page.evaluate(ref => window.__app.open(ref), { kind: 'channel', id: b.text.general, serverId: b.id })
    await sleep(1500)
    const before = await onScreen()
    // It ends by itself: the media server drops it, and no more is given out.
    await page.unroute('**/voice/token')
    await page.route('**/voice/token', route => {
      asked.push(route.request().postDataJSON().conversationId)
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"No calls here"}' })
    })
    await media?.close()
    await waitFor(async () => !(await onScreen()).call, 60_000)
    await sleep(1500)
    const after = await onScreen()
    say('J2: the channel stays when the call ends by itself',
      before.call && before.chat && !after.call && after.chat && after.header.includes('general'), JSON.stringify([before, after]))

    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await sleep(900)
    await openTab(page, 'Voice')
    const letCharlieGo = await hold(c)
    const had = asked.length
    await join(c).tap()
    await openTab(page, 'Chats')
    await sleep(500)
    letCharlieGo()
    await sleep(3000)
    say('J3: nothing is joined after another tab was opened', asked.length === had && !(await page.locator('.pcs').count()), `asked for ${calls()}`)

    const quiet = async since => asked.length === since && !(await page.locator('.pcs, .pcb').filter({ visible: true }).count())
    await openTab(page, 'Voice')
    const letDeltaGo = await hold(d)
    let since = asked.length
    await join(d).tap()
    await join(d, 'Joining').waitFor()
    // Taken out of another server: its notice, and a tap on the notification,
    // which only a window that is not in front is given.
    await page.evaluate(() => { document.hasFocus = () => false })
    await api(`/servers/${e.id}/members/${me.id}`, { token: F.token, method: 'DELETE' })
    await waitFor(() => page.evaluate(() => window.__notes.some(n => n.text.includes('Echo'))), 10_000)
    await page.evaluate(() => { delete document.hasFocus; window.__notes.find(n => n.text.includes('Echo')).onclick() })
    await sleep(800)
    letDeltaGo()
    await sleep(3000)
    const notice = await onScreen()
    const shown = await page.locator('.sn').textContent({ timeout: 3000 }).catch(() => 'no notices view')
    say('J4: no call, and the notice stays', await quiet(since) && notice.chat && shown.includes('Echo'), `asked for ${calls()}; ${shown.slice(0, 80)}`)
    await shot(page, 'notice', at.size)

    await page.locator('.sn-back').tap()
    await sleep(900)
    await openTab(page, 'Chats')
    await page.locator(`.pc-row[data-chat="${F.id}"] .pc-main`).tap()
    const letIndiaGo = await hold(i)
    since = asked.length
    await page.locator('.ic-btn', { hasText: 'Join Voice' }).tap()
    await sleep(1500)
    await openTab(page, 'Chats')
    await sleep(500)
    letIndiaGo()
    await sleep(3000)
    const joined = await page.evaluate(async () => !!document.querySelector('.ri img[alt="India"]'))
    say('J5: the invite’s room is not joined after another tab was opened', await quiet(since) && joined, `joined ${joined}; asked for ${calls()}`)

    await openTab(page, 'Voice')
    await page.locator('.pvt-quiet-name', { hasText: h.name }).tap()
    await page.locator('.prs-go').waitFor()
    await sleep(700)
    const letHotelGo = await hold(h)
    since = asked.length
    // Near its left end, where the Chats tab lies under it.
    const go = await page.locator('.prs-go').boundingBox()
    const tap = () => page.touchscreen.tap(go.x + 30, go.y + go.height / 2)
    await tap()
    await sleep(60)
    await tap()
    await sleep(1000)
    letHotelGo()
    await sleep(2500)
    const room = await page.locator('.pcs').textContent().catch(() => '')
    say('J6: two taps on Join in the sheet, and you are in that room',
      asked.slice(since).some(id => String(id).includes(h.room)) && room.includes(h.name), `asked for ${calls()}; ${room.slice(0, 60)}`)

    const j = await (async () => {
      const made = await makeServer(F, 'Juliet', [])
      const { channels } = await api(`/servers/${made.id}`, { token: F.token })
      return { ...made, name: 'Juliet', room: channels.find(x => x.type === 'voice').id }
    })()
    const second = await api(`/servers/${j.id}/invites`, { token: F.token, body: { expiry: '7d', channel: j.room } })
    // Loaded anew, without the call to Hotel.
    await page.reload()
    await page.locator('.ptb').waitFor()
    await sleep(1500)
    await api(`/messages/dm/${me.id}`, { token: F.token, body: { content: `${WEB}/join/${second.invite.code}`, authorName: F.name } })
    await page.locator(`.pc-row[data-chat="${F.id}"] .pc-main`).tap()
    since = asked.length
    // Juliet's own card: India's may still be the last one while hers is on its way.
    await page.locator('.invite-card', { hasText: 'Juliet' }).locator('.ic-btn', { hasText: 'Join Voice' }).tap()
    await waitFor(async () => asked.length > since && await page.locator('.pcs').count(), 15_000)
    const reached = await page.locator('.pcs').textContent().catch(() => '')
    say('J7: the invite’s room is joined', String(asked.at(-1)).includes(j.room) && reached.includes('Juliet'), `asked for ${asked.slice(since)}; ${reached.slice(0, 60)}`)
    await ctx.close()
  }

  // ── A phone's view under its tabs ────────────────────────────────────────
  // Each of these has an account of its own, so that they can run side by side.
  const walk = async (at, key) => {
    const say = (name, ok, detail) => check(`${at.size}  ${name}`, ok, detail)
    const me = await register(key, `Me ${key}`)
    await befriend(F, me)
    await api(`/messages/dm/${me.id}`, { token: F.token, body: { content: 'hello', authorName: F.name } })
    /** A server of F's with me in it and a voice room. */
    const server = async name => {
      const made = await makeServer(F, `${key} ${name}`, [me])
      const { channels } = await api(`/servers/${made.id}`, { token: F.token })
      return { ...made, room: channels.find(x => x.type === 'voice').id }
    }
    const ctx = await open(at)
    const enter = async () => {
      const page = await signIn(ctx, me)
      await page.locator('.ptb').waitFor()
      return page
    }
    return { say, me, ctx, server, enter }
  }
  /** What the main column says it shows, also from under a list: that is the view. */
  const viewed = page => page.evaluate(() => document.querySelector('.shell .chat-header, .shell .main-content .fh-title')?.textContent.trim() ?? '')
  const where = page => page.evaluate(() => ({
    tab: document.querySelector('.ptb-tab[aria-current="page"] .ptb-label')?.textContent.trim(),
    up: !!document.querySelector('.shell.m-chat'),
    server: document.querySelector('.sb-header-name')?.textContent.trim() ?? null,
    channels: document.querySelectorAll('.sidebar .ch-item').length,
  }))
  const tabTo = async (page, name) => { await openTab(page, name); await sleep(900) }
  const goBack = async page => { await page.locator('.m-back, .sn-back').filter({ visible: true }).first().tap(); await sleep(900) }
  const icon = (page, s) => page.locator('.ri', { has: page.locator(`img[alt="${s.name}"]`) })
  const channel = (page, name) => page.locator('.ch-item:not(.voice) .ch-open', { has: page.locator('.ch-name', { hasText: new RegExp(`^${name}$`) }) })
  const openDM = async page => { await page.locator(`.pc-row[data-chat="${F.id}"] .pc-main`).tap(); await sleep(900) }
  const J = JSON.stringify

  const following = async at => {
    const { say, ctx, server, enter } = await walk(at, 'follow')
    const all = []
    for (const n of ['one', 'two', 'three', 'four', 'five', 'six']) {
      const made = await server(n)
      // Its own name for the channel, so that the header says whose it is.
      await api(`/servers/${made.id}/channels/${made.text.general}`, { token: F.token, method: 'PATCH', body: { name: `general-${n}` } })
      all.push({ ...made, channel: `general-${n}` })
    }
    const by = name => all.find(s => s.name === name)
    const page = await enter()
    const del = s => api(`/servers/${s.id}`, { token: F.token, method: 'DELETE' })
    /** The listed server, which is then taken away. */
    let listed
    await tabTo(page, 'Servers')
    listed = by((await where(page)).server)
    say('V1: Servers has its server in view', !!listed && (await viewed(page)).includes(listed?.channel), await viewed(page))
    await tabTo(page, 'Chats')
    say('V1: Chats has Friends in view', (await viewed(page)).startsWith('Friends'), await viewed(page))

    for (const tab of ['Chats', 'Voice', 'You', 'Servers']) {
      await tabTo(page, 'Servers')
      listed = by((await where(page)).server)
      await tabTo(page, tab)
      await del(listed)
      await sleep(1500)
      const now = await where(page)
      say(`V2 ${tab}: the listed server goes and the tab is kept`, now.tab === tab && !now.up, J(now))
      await tabTo(page, 'Servers')
      const s = await where(page)
      say(`V2 ${tab}: Servers then lists another`, !!s.server && s.server !== listed.name && s.channels > 0, J(s))
    }

    // Deleted while its channel is up: the screen slides off before anything on it changes.
    listed = by((await where(page)).server)
    await channel(page, listed.channel).tap()
    await sleep(1200)
    await page.evaluate(() => {
      window.__frames = []
      const start = performance.now()
      const step = () => {
        window.__frames.push({
          t: performance.now(),
          up: !!document.querySelector('.shell.m-chat'),
          head: document.querySelector('.shell .chat-header, .shell .main-content .fh-title')?.textContent.trim() ?? '',
        })
        if (performance.now() - start < 6000) requestAnimationFrame(step)
      }
      step()
    })
    await del(listed)
    await sleep(2500)
    const frames = await page.evaluate(() => window.__frames)
    const popped = frames.findIndex(f => !f.up)
    // The first time it names a channel of another server, against when it set off.
    const other = frames.find(f => f.head.startsWith('general-') && f.head !== listed.channel)
    const after = popped > 0 && other ? Math.round(other.t - frames[popped].t) : null
    say('V3: no other server shows while the screen slides away', popped > 0 && (after === null || after >= 300),
      J({ after, to: other?.head, onTheWay: [...new Set(frames.slice(popped, popped + 15).map(f => f.head))] }))
    const s = await where(page)
    say('V3: and Servers then lists another', s.tab === 'Servers' && !s.up && !!s.server && s.channels > 0, J(s))
    await ctx.close()
  }

  const failing = async at => {
    const { say, ctx, server, enter } = await walk(at, 'fails')
    const a = await server('a')
    let refuse = true, held = [], holding = true, opens = 0
    await ctx.route(url => url.pathname === `/servers/${a.id}`, async route => {
      opens++
      if (holding) await new Promise(done => held.push(done))
      return refuse ? route.abort() : route.continue()
    })
    const page = await enter()
    const release = () => { holding = false; held.splice(0).forEach(done => done()) }
    await openTab(page, 'Servers')
    await sleep(600)
    await tabTo(page, 'Chats')
    await openDM(page)
    release()
    await sleep(1500)
    let now = await where(page)
    say('V4: a server that fails to open leaves the chat opened since', now.up && (await viewed(page)).includes(F.name), J([now, await viewed(page)]))
    if (now.up) await goBack(page)

    await tabTo(page, 'Servers')
    await sleep(600)
    now = await where(page)
    say('V5: it fails again from the tab, and nothing is pushed', !now.up && now.tab === 'Servers' && now.channels === 0, J(now))
    const lost = page.locator('.sb-lost')
    say('V5: and its list says so, with Try again', (await lost.textContent({ timeout: 3000 }).catch(() => '')).includes('Could not load this server'))
    await shot(page, 'server-lost', at.size)
    const asked = opens
    await lost.getByRole('button', { name: 'Try again' }).tap()
    await sleep(900)
    say('V5: Try again asks again, and it stays said when that fails', opens === asked + 1 && await lost.count() === 1, `asked ${opens - asked} times`)
    // A follow that runs by itself, as after a window made wide and narrow again, does not try.
    const tried = opens
    await page.setViewportSize({ width: 1280, height: 800 })
    await sleep(900)
    await page.setViewportSize(at.viewport)
    await sleep(900)
    say('V5: nothing but a tap tries the failed server again', opens === tried, `asked ${opens - tried} times`)
    await tabTo(page, 'Chats')
    refuse = false
    holding = true
    const before = opens
    // The tab already chosen, and once more while the server is on its way.
    await tabTo(page, 'Servers')
    await sleep(300)
    await tabTo(page, 'Servers')
    await sleep(600)
    say('V5: a server already on its way is not asked for again', opens === before + 1, `asked ${opens - before} times`)
    release()
    await sleep(900)
    now = await where(page)
    say('V5: tapping Servers again opens it', !now.up && now.channels > 0, J(now))
    await ctx.close()
  }

  // Server A is slow and fails late, B was opened meanwhile and is then deleted.
  const fallback = async at => {
    const { say, ctx, server, enter } = await walk(at, 'fallback')
    const a = await server('a'), b = await server('b')
    let fail
    const held = new Promise(done => { fail = done })
    let opens = 0
    await ctx.route(url => url.pathname === `/servers/${a.id}`, async route => { opens++; if (opens === 1) { await held; return route.abort() } return route.continue() })
    const page = await enter()
    await tabTo(page, 'Servers')
    await icon(page, b).tap()
    await sleep(900)
    fail()
    await sleep(900)
    let now = await where(page)
    say('V10: A fails late and B stays', now.server === b.name && now.channels > 0, J(now))
    await api(`/servers/${b.id}`, { token: F.token, method: 'DELETE' })
    await sleep(2500)
    now = await where(page)
    say('V10: B deleted: the only server left, A, is opened', now.server === a.name && now.channels > 0, J([now, opens]))
    await ctx.close()
  }

  const noRail = async at => {
    const { say, ctx, server, enter } = await walk(at, 'norail')
    await server('a')
    let refuse = true
    await ctx.route(url => url.pathname === '/servers', route => (refuse && route.request().method() === 'GET' ? route.abort() : route.continue()))
    const page = await enter()
    await sleep(1500)
    const text = () => page.evaluate(() => [...document.querySelectorAll('.shell .sidebar.phone-wide')].find(e => e.getClientRects().length)?.textContent.replace(/\s+/g, ' ').trim() ?? '')
    const again = page.locator('.sidebar button', { hasText: 'Try again' })
    for (const tab of ['Servers', 'Voice']) {
      await tabTo(page, tab)
      await sleep(600)
      say(`V6 ${tab}: says the servers could not be loaded, with Try again`,
        (await text()).includes('Could not load your servers') && await again.count() === 1, await text())
      await shot(page, `no-rail-${tab}`, at.size)
    }
    if (await again.count()) { await again.tap(); await sleep(900) }
    say('V6: a try that fails leaves it there', (await text()).includes('Could not load your servers'), await text())
    const aloud = await page.locator('.plf [role="status"]').allTextContents()
    say('V6: and is said aloud', aloud.join('').includes('Could not load your servers'), J(aloud))
    refuse = false
    // Later than the Voice tab waits for rooms, and with a server slow to open:
    // it must not say there are no rooms while they are on their way.
    await sleep(4000)
    await ctx.route(url => /^\/servers\/[^/]+$/.test(url.pathname), async route => { await sleep(700); await route.continue() })
    await page.evaluate(() => {
      window.__none = false
      new MutationObserver(() => { if (document.querySelector('.pvt-none-title')) window.__none = true }).observe(document.body, { childList: true, subtree: true })
    })
    if (await again.count()) { await again.tap(); await sleep(2500) }
    say('V6 Voice: and never says there are none on the way', !(await page.evaluate(() => window.__none)))
    say('V6 Voice: a try that works lists the rooms', await page.locator('.pvt-quiet:not(.pvt-wait), .pvt-room').count() > 0, await text())
    await tabTo(page, 'Servers')
    const now = await where(page)
    say('V6 Servers: and the server is there', !!now.server && now.channels > 0, J(now))
    await ctx.close()
  }

  const calling = async at => {
    const { say, ctx, server, enter, me } = await walk(at, 'calls')
    const a = await server('a')
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    const page = await enter()
    // A call that stays joining: its media server is let in and never answers.
    await page.route('**/voice/token', route => {
      const room = route.request().postDataJSON().conversationId
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ token: 't', url: 'wss://media.invalid', room, voiceServer: null }) })
    })
    await page.routeWebSocket(/media\.invalid/, () => {})
    const minimise = async () => { await page.locator('.pcs-min').tap(); await sleep(900) }
    await tabTo(page, 'Voice')
    await page.locator(`.pvt-body .pvt-join[aria-label="Join General, ${a.name}"]`).tap()
    await page.locator('.pcs').waitFor()
    await minimise()
    await tabTo(page, 'Chats')
    await page.locator('.pcb-open').tap()
    await page.locator('.pcs').waitFor()
    await sleep(900)
    await minimise()
    let now = await where(page)
    say('V7: back to a voice call by its bar and away again: Chats has Friends in view',
      now.tab === 'Chats' && !now.up && (await viewed(page)).startsWith('Friends'), J([now, await viewed(page)]))
    await page.locator('.pcb-open').tap()
    await page.locator('.pcs').waitFor()
    await sleep(900)
    say('V7: and the bar still brings the call back, keeping the tab', (await where(page)).tab === 'Chats')
    await minimise()

    // A ring accepted: a chat opened for a call just started is found under Chats.
    // Not while the other call is up: the page is loaded anew.
    await page.reload()
    await page.locator('.ptb').waitFor()
    await sleep(1500)
    const caller = await connectAs(F)
    await tabTo(page, 'Servers')
    await sleep(400)
    caller.emit('call:join', { conversationId: me.id, kind: 'dm' })
    await page.locator('.ic-card').waitFor()
    await page.getByRole('button', { name: /^(Accept|Join|Answer)/ }).first().tap()
    await page.locator('.pcs').waitFor()
    await sleep(1500)
    now = await where(page)
    say('V8: a ring accepted on Servers puts its chat under Chats', now.tab === 'Chats' && now.up && (await viewed(page)).includes(F.name), J([now, await viewed(page)]))
    await minimise()
    if ((await where(page)).up) await goBack(page)
    say('V8: and Back from it lands on the list of chats', await page.locator(`.pc-row[data-chat="${F.id}"]`).isVisible())
    caller.disconnect()
    await ctx.close()
  }

  // The server of the call you are in is left from elsewhere, with a channel of
  // it up: the call ends while that screen is still sliding off.
  const leaving = async at => {
    const { say, ctx, server, enter, me } = await walk(at, 'leaves')
    const made = []
    for (const n of ['one', 'two']) {
      const s = await server(n)
      await api(`/servers/${s.id}/channels/${s.text.general}`, { token: F.token, method: 'PATCH', body: { name: `general-${n}` } })
      made.push({ ...s, channel: `general-${n}` })
    }
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    const page = await enter()
    await page.route('**/voice/token', route => {
      const room = route.request().postDataJSON().conversationId
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ token: 't', url: 'wss://media.invalid', room, voiceServer: null }) })
    })
    await page.routeWebSocket(/media\.invalid/, () => {})
    await tabTo(page, 'Servers')
    const here = (await where(page)).server
    const mine = made.find(s => s.name === here)
    await page.locator('.ch-item.voice .ch-open').first().tap()
    await page.locator('.pcs').waitFor()
    await page.locator('.pcs-min').tap()
    await sleep(900)
    if (!(await where(page)).up) await channel(page, mine.channel).tap()
    await sleep(1200)
    await page.evaluate(() => {
      window.__frames = []
      const start = performance.now()
      const step = () => {
        window.__frames.push({
          up: !!document.querySelector('.shell.m-chat'),
          head: document.querySelector('.shell .chat-header, .shell .main-content .fh-title')?.textContent.trim() ?? '',
          t: performance.now(),
        })
        if (performance.now() - start < 6000) requestAnimationFrame(step)
      }
      step()
    })
    await api(`/servers/${mine.id}/members/${me.id}`, { token: me.token, method: 'DELETE' })
    await sleep(2500)
    const frames = await page.evaluate(() => window.__frames)
    const popped = frames.findIndex(f => !f.up)
    const other = frames.find(f => f.head.startsWith('general-') && f.head !== mine.channel)
    const after = popped > 0 && other ? Math.round(other.t - frames[popped].t) : null
    say('V9: leaving the server of your call: no other server shows while the screen slides away',
      popped > 0 && (after === null || after >= 300), J({ popped, after, to: other?.head }))
    const s = await where(page)
    say('V9: and Servers then lists the other', s.tab === 'Servers' && !s.up && !!s.server && s.server !== mine.name && s.channels > 0, J(s))
    await ctx.close()
  }

  // ── Opened from where, and back ──────────────────────────────────────────
  /** The Android app's bridge: Back is kept, and a tapped notification handed over as app-shim does, to whoever subscribes. */
  const androidStub = ctx => ctx.addInitScript(() => {
    window.skycordAndroid = { platform: 'android', changeInstance: () => {}, seen: () => {},
      onBack: cb => { window.__back = cb; return () => {} },
      onOpenConversation: open => { const ref = window.__tapped; window.__tapped = null; if (ref) open(ref); return () => {} } }
  })
  const pressBack = async page => { const used = await page.evaluate(() => window.__back()); await sleep(900); return used }
  /** A call that stays joining: its media server is let in and never answers. */
  const deafCalls = async page => {
    await page.route('**/voice/token', route => {
      const room = route.request().postDataJSON().conversationId
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ token: 't', url: 'wss://media.invalid', room, voiceServer: null }) })
    })
    await page.routeWebSocket(/media\.invalid/, () => {})
  }

  const origins = async at => {
    const { say, ctx, server, enter, me } = await walk(at, 'origin')
    const a = await server('a'), b = await server('b')
    await androidStub(ctx)
    const page = await enter()
    await deafCalls(page)
    const list = () => where(page)

    await openDM(page)
    await pressBack(page)
    let now = await list()
    say('O1: a chat from Chats goes back to Chats', now.tab === 'Chats' && !now.up, J(now))

    await tabTo(page, 'Servers')
    await icon(page, a).tap()
    await sleep(900)
    await channel(page, 'general').tap()
    await sleep(900)
    say('B1: Back takes a conversation to its list', await pressBack(page))
    now = await list()
    say('O2: a channel from Servers goes back to Servers', now.tab === 'Servers' && !now.up && now.server === a.name, J(now))
    await pressBack(page)
    now = await list()
    say('B1: then another tab to Chats', now.tab === 'Chats' && !now.up, J(now))
    say('B1: then lets go', await page.evaluate(() => window.__back()) === false)

    await tabTo(page, 'Voice')
    await page.locator('.pvt-quiet-name, .pvt-room .pvt-name').first().tap()
    await page.locator('.prs-go').waitFor()
    await sleep(700)
    let used = await pressBack(page)
    say('B2: Back closes the sheet of a room, on its tab', used && !(await page.locator('.prs-go').count()) && (await list()).tab === 'Voice', J([used, await list()]))

    await page.locator('.pc-row').first().waitFor({ state: 'attached' })
    await tabTo(page, 'Chats')
    await page.locator('.pch-find').tap()
    await page.locator('.qs-item', { hasText: F.name }).tap()
    await sleep(900)
    say('O3: the Chats search field opens a chat', (await list()).up && (await viewed(page)).includes(F.name), await viewed(page))
    await pressBack(page)
    now = await list()
    say('O3: and Back from it is Chats', now.tab === 'Chats' && !now.up, J(now))

    await tabTo(page, 'Voice')
    await page.locator(`.pvt-body .pvt-join[aria-label="Join General, ${a.name}"]`).tap()
    await page.locator('.pcs').waitFor()
    await sleep(900)
    used = await pressBack(page)
    now = await list()
    say('O4: a room’s screen from Voice goes back to Voice', used && !(await page.locator('.pcs').count()) && now.tab === 'Voice' && !now.up, J([used, now]))
    await pressBack(page)
    used = await page.evaluate(() => window.__back())
    const why = await page.getByText('Leave the call first').waitFor({ timeout: 3000 }).then(() => true, () => false)
    now = await list()
    say('B3: in a call, Back stays on Chats and says why', used === true && why && now.tab === 'Chats' && !now.up, J([used, why, now]))
    await ctx.close()

    // The app closed, and opened by a tap on a notification.
    const cold = await open(at)
    await androidStub(cold)
    await cold.addInitScript(ref => { window.__tapped = ref }, { kind: 'channel', id: b.text.general, serverId: b.id })
    const fresh = await signIn(cold, me)
    await fresh.locator('.shell.m-chat').waitFor()
    await sleep(1500)
    now = await where(fresh)
    say('O5: a notification opens its channel', now.up && now.server === b.name, J(now))
    used = await pressBack(fresh)
    now = await where(fresh)
    say('O5: Back is Servers with that server open', used && !now.up && now.tab === 'Servers' && now.server === b.name && now.channels > 0, J(now))
    used = await pressBack(fresh)
    now = await where(fresh)
    say('O5: then Chats', used && !now.up && now.tab === 'Chats', J(now))
    say('O5: and only then out of the app', await fresh.evaluate(() => window.__back()) === false)
    await cold.close()
  }

  const newcomer = async at => {
    const say = (name, ok, detail) => check(`${at.size}  ${name}`, ok, detail)
    const me = await register('newcomer', 'Me Newcomer')
    const ctx = await open(at)
    const page = await signIn(ctx, me)
    await page.locator('.ptb').waitFor()
    await sleep(1500)
    const shown = sel => page.locator(sel).filter({ visible: true }).first()
    /** What a tap on `button` puts on screen; put away again afterwards. */
    const opens = async (name, button, sel, words) => {
      await button.tap()
      const text = await shown(sel).textContent({ timeout: 4000 }).catch(() => '')
      say(`N ${name}`, text.includes(words), J(text.replace(/\s+/g, ' ').slice(0, 80)))
      await sleep(600)
      if (await page.locator('.shell.m-chat').count()) await goBack(page)
      else { await page.keyboard.press('Escape'); await sleep(900) }
    }
    await opens('Chats: Friends opens friends', shown('.pch-friends'), '.shell .main-content .fh-title', 'Friends')
    await opens('Chats: New message opens', shown('.pch-new'), '[role="dialog"]', 'New Message')
    await opens('Chats: the search field opens', shown('.pch-find'), '.qs-modal', 'PROTIP')
    await tabTo(page, 'Servers')
    await opens('Servers: Join with an invite opens', shown('.pns-btn:has-text("Join with an invite")'), '[role="dialog"]', 'nvite')
    await opens('Servers: Create a server opens', shown('.pns-btn:has-text("Create a server")'), '.csm-modal', 'Create a server')
    await opens('Servers: Explore opens Discover', shown('.pns-btn:has-text("Explore public servers")'), '.shell .main-content .fh-title', 'Discover')
    await tabTo(page, 'Voice')
    await opens('Voice: Join with an invite opens', shown('.pvt-invite'), '[role="dialog"]', 'nvite')
    await ctx.close()
  }

  // ── Lists that stay made ─────────────────────────────────────────────────
  const kept = async at => {
    const { say, ctx, server, enter, me } = await walk(at, 'kept')
    const many = await Promise.all(Array.from({ length: 16 }, (_, i) => register(`k${i}`, `Kept ${i + 1}`)))
    for (const p of many) await befriend(p, me)
    for (const p of many) await api(`/messages/dm/${me.id}`, { token: p.token, body: { content: 'old', authorName: p.name } })
    const s = await server('a')
    for (let i = 0; i < 20; i++) await api(`/servers/${s.id}/channels`, { token: F.token, body: { name: `room ${i}`, type: 'voice', category: null } })
    const page = await enter()
    await sleep(1500)
    const chats = '.sidebar .pch ~ .sb-body', voice = '.pvt-body'
    const scroll = (sel, to) => page.evaluate(([sel, to]) => { const e = document.querySelector(sel); if (to !== null) e.scrollTop = to; return Math.round(e.scrollTop) }, [sel, to])
    const set = await scroll(chats, 300)
    await tabTo(page, 'Servers')
    await tabTo(page, 'Chats')
    say('K1: Chats is where it was after another tab', set > 200 && await scroll(chats, null) === set, `${set} then ${await scroll(chats, null)}`)
    await tabTo(page, 'Voice')
    await page.locator('.pvt-quiet:not(.pvt-wait)').nth(15).waitFor()
    const at2 = await scroll(voice, 250)
    await tabTo(page, 'You')
    await tabTo(page, 'Voice')
    say('K2: Voice is where it was after another tab', at2 > 150 && await scroll(voice, null) === at2, `${at2} then ${await scroll(voice, null)}`)

    await tabTo(page, 'Servers')
    const late = many[0]
    await api(`/messages/dm/${me.id}`, { token: late.token, body: { content: 'came while you were away', authorName: late.name } })
    await sleep(1500)
    await openTab(page, 'Chats')
    await sleep(300)
    const top = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.pc-row')].find(e => e.getClientRects().length)
      return { chat: r.dataset.chat, text: r.textContent.replace(/\s+/g, ' '), badge: r.querySelector('.ub')?.textContent.trim() }
    })
    say('K3: a chat that got a message while the list was hidden is on top, with its badge',
      top.chat === late.id && top.text.includes('came while you were away') && /1/.test(top.badge ?? ''), J(top))

    await tabTo(page, 'Servers')
    const lost = []
    await page.locator('.ptb-tab[aria-current="page"]').focus()
    for (const key of ['Shift+Tab', 'Tab']) for (let i = 0; i < 30; i++) {
      await page.keyboard.press(key)
      const hidden = await page.evaluate(() => {
        const e = document.activeElement
        return e && e !== document.body && !e.getClientRects().length ? e.className : null
      })
      const inList = await page.evaluate(() => !!document.activeElement?.closest('.pc-row, .pvt-body, .pch'))
      if (hidden !== null || inList) lost.push(`${key} ${i}: ${hidden ?? 'in a hidden list'}`)
    }
    say('K4: Tab from the bar never lands in a hidden list', lost.length === 0, lost.slice(0, 4).join('; '))
    await ctx.close()
  }

  // ── The strip over what covers the lists ─────────────────────────────────
  const stripping = async at => {
    const { say, ctx, server, me } = await walk(at, 'strips')
    await server('a')
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    const line = await breakable(ctx)
    const page = await signIn(ctx, me)
    await page.locator('.ptb').waitFor()
    await deafCalls(page)
    await sleep(1200)
    /** Every strip that can be seen, and the top and foot of what `sel` names. */
    const look = (sel = 'body') => page.evaluate(sel => {
      const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 1 && r.left < innerWidth - 1 && getComputedStyle(e).visibility !== 'hidden' }
      // The one on top at its own middle: a strip under a layer is not seen.
      const strips = [...document.querySelectorAll('.cb')].filter(seen).filter(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + 6, r.top + r.height / 2)) })
      const of = [...document.querySelectorAll(sel)].find(seen)?.getBoundingClientRect()
      return {
        strips: strips.map(e => [Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom)]),
        top: of ? Math.round(of.top) : null, foot: of ? Math.round(of.bottom) : null,
        connH: document.documentElement.style.getPropertyValue('--conn-h'), tabbarH: document.documentElement.style.getPropertyValue('--tabbar-h'),
      }
    }, sel)
    /** The top of a layer in every frame from the tap that closes it until it has gone. */
    const leaving = async (sel, close) => {
      await page.evaluate(sel => {
        window.__tops = []
        const end = performance.now() + 2500
        const step = () => {
          const e = document.querySelector(sel)
          if (e && getComputedStyle(e).visibility !== 'hidden') window.__tops.push(Math.round(e.getBoundingClientRect().top))
          if (performance.now() < end) requestAnimationFrame(step)
        }
        step()
      }, sel)
      await close()
      await sleep(2700)
      return page.evaluate(() => window.__tops)
    }
    const underHead = (r, head) => r.strips.length === 1 && Math.abs(r.strips[0][0] - head) <= 1
    const atTop = (r) => r.strips.length === 1 && r.strips[0][0] <= 1 && r.top >= r.strips[0][1] - 1

    await line.cut()
    await waitFor(async () => (await look()).strips.length > 0, 10_000)
    await sleep(600)
    await tabTo(page, 'You')
    await page.locator('.pyt-settings').tap()
    await sleep(1200)
    let r = await look('.sm-modal')
    say('T1: offline, Settings starts under the strip at the top', atTop(r), J(r))
    await shot(page, 'strip-settings', at.size)
    let tops = await leaving('.sm-modal', () => page.locator('.sm-mhead-btn[aria-label="Close settings"]').filter({ visible: true }).first().tap())
    say('T1: and does not jump up while it closes', tops.length > 2 && Math.min(...tops) >= r.top - 1, `from ${r.top}: ${[...new Set(tops)].slice(0, 12)}`)
    r = await look('.sidebar .pth')
    say('T1: closed, the strip is a row under the head again', underHead(r, r.foot), J(r))

    await tabTo(page, 'Voice')
    await page.locator('.pvt-body .pvt-join').first().tap()
    await page.locator('.pcs').waitFor()
    await sleep(1200)
    r = await look('.pcs')
    say('T2: with a call up, the strip is over the call screen', atTop(r), J(r))
    await shot(page, 'strip-call', at.size)
    tops = await leaving('.pcs', () => page.locator('.pcs-min').tap())
    say('T2: the call screen does not jump up while it leaves', tops.length > 2 && Math.min(...tops) >= r.top - 1, `from ${r.top}: ${[...new Set(tops)].slice(0, 12)}`)
    r = await look('.sidebar .pth')
    const bar = await look('.pcb')
    say('T2: then a row under the head, with the call bar at the foot', underHead(r, r.foot) && bar.top !== null && bar.top > r.foot, J([r, bar]))
    await shot(page, 'strip-call-bar', at.size)

    for (const [name, size] of [['landscape', { width: 640, height: 360 }], ['portrait again', at.viewport], ['wider than a phone', { width: 1280, height: 800 }], ['a phone again', at.viewport]]) {
      await page.setViewportSize(size)
      await sleep(1500)
      const wide = size.width > 768
      r = await look(wide ? 'body' : '.sidebar .pth')
      say(`T3 ${name}: one strip, in its place`, wide ? r.strips.length === 1 && r.strips[0][0] <= 1 : underHead(r, r.foot), J(r))
      await shot(page, `strip-${name.replace(/ /g, '-')}`, at.size)
    }

    await tabTo(page, 'Servers')
    line.restore()
    const watching = page.evaluate(() => new Promise(done => {
      const end = performance.now() + 100_000
      let hit = 0, ok = false
      const step = () => {
        const cb = [...document.querySelectorAll('.sidebar .cb')].find(e => e.getClientRects().length)
        ok ||= !!cb?.classList.contains('ok')
        const h = document.querySelector('.sidebar .sb-header')
        const r = h.getBoundingClientRect()
        for (const y of [r.top + 4, r.top + r.height / 2]) if (!h.contains(document.elementFromPoint(r.left + r.width / 2, y))) hit++
        if ((ok && !cb) || performance.now() > end) done({ ok, gone: !cb, hit })
        else requestAnimationFrame(step)
      }
      step()
    }))
    await page.locator('.sidebar .cb-retry').filter({ visible: true }).tap({ timeout: 2000 }).catch(() => {})
    const covered = await watching
    say('T4: "Back online" leaves the Servers head uncovered', covered.ok && covered.gone && covered.hit === 0, J(covered))

    await line.cut()
    await waitFor(async () => (await look()).strips.length > 0, 10_000)
    await tabTo(page, 'You')
    await page.locator('.pyt-settings').tap()
    await sleep(1200)
    await page.getByText('Log Out', { exact: true }).filter({ visible: true }).first().tap()
    await sleep(900)
    const sure = page.locator('[role="dialog"] button', { hasText: /^(Log ?Out|Sign ?out)$/i }).filter({ visible: true })
    if (await sure.count()) await sure.last().tap()
    await page.locator('input[type="password"]').waitFor()
    await sleep(1500)
    r = await look()
    say('T5: signed out while offline, no strip is left behind', r.strips.length === 0 && ['', '0px'].includes(r.connH) && ['', '0px'].includes(r.tabbarH), J(r))
    line.restore()
    await page.evaluate(async ({ email, password }) => {
      await fetch('/auth/login', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: email, password }) })
    }, { email: me.email, password: PASSWORD })
    await page.reload()
    await page.locator('.ptb').waitFor()
    await sleep(2000)
    r = await look()
    say('T5: and in again: no strip, and the bar’s height is kept free', r.strips.length === 0 && ['', '0px'].includes(r.connH) && r.tabbarH === '60px', J(r))
    await ctx.close()
  }

  // ── Rooms that did not come ───────────────────────────────────────────────
  const noRooms = async at => {
    const { say, ctx, server, enter } = await walk(at, 'norooms')
    await server('a')
    let refuse = true, wait = 0
    await ctx.route(url => /^\/servers\/[^/]+$/.test(url.pathname), async route => {
      if (refuse) return route.abort()
      await sleep(wait)
      return route.continue()
    })
    await ctx.addInitScript(() => {
      // Ever said, also for one frame.
      new MutationObserver(() => { if (document.querySelector('.pvt-none-title')) window.__none = true })
        .observe(document, { childList: true, subtree: true })
    })
    const line = await breakable(ctx)
    const page = await enter()
    await tabTo(page, 'Voice')
    const lost = page.locator('.pvt-none', { hasText: 'Could not load your rooms' })
    const rows = page.locator('.pvt-quiet:not(.pvt-wait), .pvt-room')
    const none = () => page.evaluate(() => !!window.__none)
    await sleep(5000)
    say('F1: rooms that did not come are said, with Try again, never that there are none',
      await lost.getByRole('button', { name: 'Try again' }).count() === 1 && !(await none()))
    await shot(page, 'no-rooms', at.size)
    await lost.getByRole('button', { name: 'Try again' }).tap()
    await sleep(1200)
    say('F1: a try that fails leaves it said', await lost.count() === 1 && !(await none()))
    refuse = false
    await line.cut()
    await sleep(1500)
    line.restore()
    await rows.first().waitFor({ timeout: 40_000 }).catch(() => {})
    say('F1: the connection comes back and the rooms come without a tap', await rows.count() > 0 && !(await none()))

    wait = 6000
    await page.reload()
    await page.locator('.ptb').waitFor()
    await tabTo(page, 'Voice')
    await sleep(3800)
    say('F1: a slow answer keeps the loading rows past four seconds',
      await page.locator('.pvt-wait').count() > 0 && !(await rows.count()) && !(await none()))
    await rows.first().waitFor({ timeout: 15_000 }).catch(() => {})
    say('F1: until it is there', await rows.count() > 0 && !(await none()))
    await ctx.close()
  }

  // ── A room joined from You ────────────────────────────────────────────────
  const fromYou = async at => {
    const { say, ctx, server, enter, me } = await walk(at, 'fromyou')
    const a = await server('a')
    const friend = await connectAs(F)
    friend.emit('call:join', { conversationId: a.room, kind: 'channel' })
    // Made up: the test server has no music service, and the row shows only with one.
    await ctx.route(url => url.pathname === '/instance', async route => {
      const answer = await route.fetch()
      await route.fulfill({ response: answer, json: { ...await answer.json(), music: true } })
    })
    const page = await enter()
    await deafCalls(page)
    await sleep(1500)
    // Written after the sign-in, so that it counts as new.
    await api(`/servers/${a.id}/channels/${a.text.general}/messages`, { token: F.token, body: { content: 'not read yet', authorName: F.name } })
    await sleep(700)
    await tabTo(page, 'You')
    await page.locator('.pyt-music').tap()
    await page.locator('.cr-room').first().tap()
    await page.locator('.pcs').waitFor()
    await sleep(900)
    await page.locator('.pcs-min').tap()
    await sleep(2500)
    const unread = await serverCounts(me, 'channel', a.text.general)
    const now = await where(page)
    say('F2: out of a call joined from You, the server’s channel is not read', now.tab === 'You' && !now.up && unread === 1, J([now, unread]))
    friend.disconnect()
    await ctx.close()
  }

  // Three sizes at a time: nine browsers on one dev server time each other out.
  // The walks go alongside, in two lanes: the joining one is mostly waiting.
  const one = SIZES.find(s => s.size === '390 dark')
  const lane = async walks => { for (const walk of walks) await together([one], walk) }
  const sizes = async () => { for (let i = 0; i < SIZES.length; i += 3) await together(SIZES.slice(i, i + 3), phone) }
  await Promise.all([sizes(), lane([joining]), lane([following, failing, fallback, noRail, calling, leaving, origins, newcomer, kept, stripping, noRooms, fromYou])])
})
