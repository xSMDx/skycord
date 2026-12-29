#!/usr/bin/env node
/**
 * The running call at the bottom of a phone, and "Live now" over the chats, in
 * the real app with real calls.
 *
 * At 320, 360, 390 and 430 wide in Dark and Light:
 *
 *   L1  Live now with one room, then with four; Join and each card at least 44px
 *   C1  joined from Live now and folded away, the bar rests on the tabs
 *   C2  in a chat it rests on the composer, and the newest message is above it
 *   C3  half way through the back swipe it is in between
 *   C4  the microphone on the bar and on the call screen always agree
 *   C5  with the keyboard up the chip is there, the bar is not, the composer is
 *       uncovered and the newest message in view
 *   C6  with the connection strip up nothing overlaps, and the last row of
 *       every list scrolls clear of the bar
 *   C7  Leave ends the call, and a second press right after does nothing
 *   F1  a join that fails turns the bar red with the reason, and Leave clears it
 *   K   the name and the time have at least 4.5 to 1 against the bar
 *
 * And: at 390 Dark a second person is in the call, sees you go, and is on the
 * bar's faces (C8). At 390 Light the page is the Android app's: the lower window
 * with a field focused is its keyboard (A1), and Back on Chats in a call stays
 * and says why (A2). At 320 Dark, text twice as large (T1). At 390 Dark, turned
 * to 640x360 (R1) and 844x390, where there is no bar and no gap (R2).
 *
 * Needs, besides what scripts/lib/e2eApp.mjs says, a LiveKit on
 * ws://127.0.0.1:17880 (E2E_LIVEKIT_URL, _KEY, _SECRET), as the voice scripts.
 */
import { api, befriend, breakable, check, connectAs, drag, makeServer, openTab, register, runE2E, sleep, waitFor } from './lib/e2eApp.mjs'

const LIVEKIT = {
  LIVEKIT_URL: process.env.E2E_LIVEKIT_URL ?? 'ws://127.0.0.1:17880',
  LIVEKIT_API_KEY: process.env.E2E_LIVEKIT_KEY ?? 'devkey',
  LIVEKIT_API_SECRET: process.env.E2E_LIVEKIT_SECRET ?? 'secretsecretsecretsecretsecret12',
}
const size = (width, theme) => ({ size: `${width} ${theme}`, width, phone: true, viewport: { width, height: width < 360 ? 640 : 844 }, light: theme === 'light' })
const BATCHES = [
  [size(390, 'dark'), size(390, 'light'), size(360, 'dark')],
  [size(360, 'light'), size(430, 'dark'), size(430, 'light')],
  [size(320, 'dark'), size(320, 'light')],
]

/** A keyboard the script can put up: the page's visualViewport says how much of it is left. */
const fakeKeyboard = () => {
  const vv = new EventTarget()
  let taken = 0
  Object.defineProperties(vv, { height: { get: () => innerHeight - taken }, offsetTop: { get: () => 0 } })
  Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true })
  window.__keyboard = px => { taken = px; vv.dispatchEvent(new Event('resize')) }
}
const androidApp = () => {
  window.skycordAndroid = { platform: 'android', changeInstance() {}, onBack(fn) { window.__back = fn; return () => {} } }
}

/** As Android's text size does: every text twice as big, its line with it. */
const bigText = page => page.evaluate(() => {
  const all = [...document.querySelectorAll('body, body *')]
  const was = all.map(e => { const s = getComputedStyle(e); return [parseFloat(s.fontSize), s.lineHeight] })
  all.forEach((e, i) => {
    e.style.setProperty('font-size', `${was[i][0] * 2}px`, 'important')
    if (was[i][1].endsWith('px')) e.style.setProperty('line-height', `${parseFloat(was[i][1]) * 2}px`, 'important')
  })
})

/** The first of `sel` that is drawn, as its box; null when none is. */
const box = (page, sel) => page.evaluate(sel => {
  const e = [...document.querySelectorAll(sel)].find(e => e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden')
  const r = e?.getBoundingClientRect()
  return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } : null
}, sel)
const near = (a, b) => Math.abs(a - b) <= 1.5
const J = JSON.stringify

/** Name and time against the bar's ground: the tint over the panel colour. */
const contrast = page => page.evaluate(() => {
  const rgb = v => v.match(/[\d.]+/g).map(Number)
  const bar = document.querySelector('.pcb')
  const under = rgb(getComputedStyle(bar).backgroundColor)
  const tint = getComputedStyle(bar).backgroundImage.match(/rgba\(([^)]+)\)/)[1].split(',').map(Number)
  const ground = [0, 1, 2].map(i => tint[i] * tint[3] + under[i] * (1 - tint[3]))
  const lum = c => c.slice(0, 3).map(x => x / 255).map(x => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4))
    .reduce((n, x, i) => n + x * [.2126, .7152, .0722][i], 0)
  const ratio = sel => {
    const [a, b] = [lum(rgb(getComputedStyle(document.querySelector(sel)).color)), lum(ground)].sort((x, y) => y - x)
    return Math.round((a + .05) / (b + .05) * 100) / 100
  }
  return { name: ratio('.pcb-name'), time: ratio('.pcb-time') }
})

runE2E('call_bar', async ({ open, signIn, shot, together }) => {
  const began = Date.now()
  const friends = []
  for (const [key, name] of [['f', 'Fin Adler'], ['g', 'Gia Moss'], ['h', 'Hal Berg'], ['i', 'Ivy Stone']]) friends.push(await register(key, name))
  const F = friends[0]

  const phone = async at => {
    const { size, width } = at
    const say = (name, ok, detail) => check(`${size}  ${name}`, ok, detail)
    const android = size === '390 light'
    const second = size === '390 dark'
    const me = await register(size.replace(/ /g, ''), `Me ${size}`)
    for (const p of friends) await befriend(p, me)
    const server = await makeServer(F, `Studio ${size}`, [me, ...friends.slice(1)], Array.from({ length: 14 }, (_, i) => `room-${i + 1}`))
    for (const name of ['Lounge', 'Studio B', 'Attic']) await api(`/servers/${server.id}/channels`, { token: F.token, body: { name, type: 'voice', category: null } })
    const voice = (await api(`/servers/${server.id}`, { token: F.token })).channels.filter(c => c.type === 'voice')
    // A server nobody is in a room of: Live now has no business asking for it.
    const quiet = await makeServer(F, `Quiet ${size}`, [me])
    // Enough chats that the list scrolls.
    for (let i = 0; i < 10; i++) {
      const p = await register(`${size.replace(/ /g, '')}${i}`, `Crowd ${i + 1}`)
      await befriend(p, me)
      await api(`/messages/dm/${me.id}`, { token: p.token, body: { content: 'hello', authorName: p.name } })
    }
    for (let i = 0; i < 20; i++) await api(`/messages/dm/${me.id}`, { token: F.token, body: { content: `line ${i}`, authorName: F.name } })
    const sockets = []
    const sit = async (who, room) => {
      const s = await connectAs(who)
      sockets.push(s)
      await sleep(200)
      s.emit('call:join', { conversationId: room.id, kind: 'channel' })
    }
    await sit(friends[1], voice[0])

    const ctx = await open(at)
    await ctx.grantPermissions(['microphone'])
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }))
    await ctx.addInitScript(android ? androidApp : fakeKeyboard)
    const line = await breakable(ctx)
    const page = await signIn(ctx, me)
    const asked = []
    page.on('request', r => asked.push(r.url()))
    const bar = () => box(page, '.pcb')
    const tabs = () => box(page, '.tabs-dock')
    const composer = () => box(page, '.chat .input-area')
    const shown = () => page.locator('.pcb').waitFor({ state: 'visible' })
    const gone = () => page.locator('.pcb').waitFor({ state: 'hidden' })
    const fold = async () => { await page.locator('.pcs-min').tap(); await page.locator('.pcs').waitFor({ state: 'detached' }) }
    const settled = () => sleep(600)

    // ── Live now ──────────────────────────────────────────────────────────
    const cards = page.locator('.pln-card')
    await cards.first().waitFor()
    await settled()
    await shot(page, 'live-one', size)
    for (const [i, who] of [F, friends[2], friends[3]].entries()) await sit(who, voice[i + 1])
    await waitFor(async () => await cards.count() === 4, 10_000)
    await settled()
    await shot(page, 'live-four', size)
    const small = await page.evaluate(() => [...document.querySelectorAll('.pln-who, .pln-card .pvt-join')]
      .map(e => e.getBoundingClientRect()).filter(r => r.height < 43.5 || r.width < 43.5).length)
    say('L2: nothing is asked for a server with nobody in a room', !asked.some(u => u.includes(quiet.id)), J(asked.filter(u => u.includes(quiet.id)).slice(0, 3)))
    // The name opens who is inside.
    await cards.first().locator('.pln-who').tap()
    const inside = page.locator('[role="dialog"]').filter({ hasText: friends[1].name })
    const opened = await inside.waitFor({ timeout: 5000 }).then(() => true, () => false)
    say('L3: the name opens the room, with who is inside', opened)
    await shot(page, 'live-room', size)
    await page.keyboard.press('Escape')
    await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 5000 })
    say('L1: Live now shows the rooms with people, each control 44px or more', await cards.count() === 4 && small === 0, `${await cards.count()} cards, ${small} small`)

    // Another person in the call, for the faces and for seeing you go.
    let other = null
    if (second) {
      const octx = await open(at)
      await octx.grantPermissions(['microphone'])
      other = await signIn(octx, friends[1])
      await openTab(other, 'Voice')
      await other.locator(`.pvt-body .pvt-join[aria-label="Join General, ${server.name}"]`).tap()
      await other.locator('.pcs').waitFor()
    }

    // ── The bar ───────────────────────────────────────────────────────────
    const joinLounge = () => cards.locator(`.pvt-join[aria-label="Join General, ${server.name}"]`).tap()
    // The server's opening is held, so the wait can be seen.
    let letGo
    const opening = new Promise(done => { letGo = done })
    await page.route(`**/channels/${server.text.general}/messages*`, async route => { await opening; await route.continue() })
    await joinLounge()
    const waiting = await cards.locator(`.pvt-join[aria-label="Joining General, ${server.name}"]`).waitFor({ timeout: 5000 }).then(() => true, () => false)
    say('L4: the button says Joining while it waits', waiting)
    letGo()
    await page.locator('.pcs').waitFor()
    await page.locator('.pcsh-c[aria-label="Mute"]').waitFor()
    await fold()
    await shown()
    await settled()
    // The spring may still be settling on a busy machine.
    await waitFor(async () => near((await bar())?.bottom, (await tabs())?.top), 5000)
    let [b, t] = [await bar(), await tabs()]
    say('C1: joined from Live now and folded, the bar rests on the tabs, on Chats',
      !!b && !!t && near(b.bottom, t.top) && await page.locator('.ptb-tab[aria-current="page"]').textContent().then(x => x.includes('Chats')), J([b, t]))
    say('C1: and your own room has left Live now', await cards.count() === 3, `${await cards.count()}`)
    if (second) {
      await page.locator('.pcb-face').first().waitFor({ timeout: 15_000 }).catch(() => {})
      say('C8: the other person is on the bar', await page.locator('.pcb-face').count() === 1)
    }
    const ratio = await contrast(page)
    say('K: name and time are 4.5 to 1 or better', ratio.name >= 4.5 && ratio.time >= 4.5, J(ratio))
    await shot(page, 'bar-tabs', size)

    // The microphone, here and on the screen.
    const mic = () => page.locator('.pcb-mic').getAttribute('aria-label')
    await page.locator('.pcb-mic').tap()
    await waitFor(async () => await mic() === 'Unmute', 3000)
    await page.locator('.pcb-open').tap()
    await page.locator('.pcs').waitFor()
    const onScreen = await page.locator('.pcsh-c[aria-label="Unmute"]').count()
    await page.locator('.pcsh-c[aria-label="Unmute"]').tap()
    await fold()
    await shown()
    say('C4: the microphone on the bar and on the screen agree', onScreen === 1 && await mic() === 'Mute', `screen ${onScreen}, bar ${await mic()}`)

    // ── In a chat ─────────────────────────────────────────────────────────
    await page.locator(`.pc-row[data-chat="${F.id}"]`).tap()
    await page.locator('.chat .input-area').waitFor()
    await sleep(900)
    const newest = () => page.evaluate(() => {
      const row = [...document.querySelectorAll('.chat [data-msg-id], .chat .ml-row, .chat .msg')].at(-1)
      const last = row ?? [...document.querySelectorAll('.chat *')].filter(e => e.textContent.trim() === 'line 19').at(-1)
      return last ? last.getBoundingClientRect().bottom : null
    })
    let [c, n] = [await composer(), await newest()]
    b = await bar()
    say('C2: in a chat the bar rests on the composer, the newest message above it', !!b && near(b.bottom, c.top) && n !== null && n <= b.top + 1, J([b, c, n]))
    await shot(page, 'bar-composer', size)

    // ── Under the emoji sheet, clear of the details page ──────────────────
    const old = await bar()
    await page.locator('.chat .btn-emoji').tap()
    await page.locator('.emoji-float').waitFor()
    await sleep(600)
    const through = await page.evaluate(b => {
      let hits = 0, seen = 0
      for (let x = b.left + 4; x < b.right; x += 12) for (let y = b.top + 4; y < b.bottom; y += 8) {
        seen++
        if (document.elementFromPoint(x, y)?.closest('.pcb-place')) hits++
      }
      return [hits, seen]
    }, old)
    say('E1: with the emoji sheet up no point of where the bar was is the bar’s', through[0] === 0 && through[1] > 50, J(through))
    await shot(page, 'emoji', size)
    await page.touchscreen.tap(width / 2, 30)
    await page.locator('.emoji-float').waitFor({ state: 'detached' })

    await page.locator('.chat-header .ch-ident').tap()
    await page.locator('.cd .cd-member').first().waitFor()
    await settled()
    const page_ = await page.evaluate(() => {
      const body = document.querySelector('.cd-body')
      body.scrollTop = body.scrollHeight
      const b = document.querySelector('.pcb').getBoundingClientRect()
      const rows = [...body.querySelectorAll('.cd-member')].map(e => e.getBoundingClientRect().bottom)
      return { bar: [b.top, b.bottom], body: body.getBoundingClientRect().bottom, last: Math.max(...rows), end: innerHeight }
    })
    say('E2: on the details page the bar rests at the foot, and the last row is clear of it',
      near(page_.bar[1], page_.end) && page_.body <= page_.bar[0] + 1 && page_.last <= page_.bar[0] + 1, J(page_))
    await shot(page, 'details', size)
    await page.locator('.cd-back').tap()
    await page.locator('.cd').waitFor({ state: 'detached' })
    await settled()

    const lift = await drag(page, { x: 6, y: 300 }, { x: width / 2, y: 0 }, { ms: 500, hold: true })
    await sleep(250)
    b = await bar()
    const low = (await composer()).top
    const high = await page.evaluate(() => innerHeight - document.querySelector('.ptb').offsetHeight)
    say('C3: half way through the swipe it is in between',
      !!b && b.bottom > Math.min(low, high) - 1 && b.bottom < Math.max(low, high) + 1 && (near(low, high) || (!near(b.bottom, low) && !near(b.bottom, high))), J([b.bottom, low, high]))
    await shot(page, 'bar-half', size)
    await lift()
    await sleep(900)
    if (!await composer() || !await page.locator('.shell.m-chat').count()) {
      await page.locator(`.pc-row[data-chat="${F.id}"]`).tap()
      await sleep(900)
    }

    // ── The keyboard ──────────────────────────────────────────────────────
    await page.locator('.chat textarea').tap()
    const up = android
      ? () => page.setViewportSize({ width, height: 510 })
      : () => page.evaluate(() => window.__keyboard(330))
    const down = android
      ? () => page.setViewportSize(at.viewport)
      : () => page.evaluate(() => window.__keyboard(0))
    /** Presses Leave a moment after the keyboard moves, while the bar slides. */
    const pressSliding = async move => {
      await move()
      await page.evaluate(async () => {
        await new Promise(r => setTimeout(r, 60))
        document.querySelector('.pcb-leave').click()
      })
    }
    await pressSliding(up)
    await page.locator('.chat-header .pcc').waitFor({ timeout: 5000 }).catch(() => {})
    await gone()
    await sleep(700)
    const chip = await box(page, '.chat-header .pcc')
    c = await composer()
    n = await newest()
    const covered = await page.evaluate(() => {
      const a = document.querySelector('.chat textarea')
      const r = a.getBoundingClientRect()
      return !document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.input-area')
    })
    say(`${android ? 'A1' : 'C5'}: keyboard up: the chip, no bar, the composer uncovered, the newest message in view`,
      !!chip && chip.height >= 43.5 && !await bar() && !covered && n !== null && n <= c.top + 1, J([chip, c, n, covered]))
    await shot(page, 'chip', size)
    const name = await page.evaluate(() => { const t = document.querySelector('.chat-header .chat-title'); return [t.textContent.trim(), t.scrollWidth, t.clientWidth] })
    if (width >= 360) say('N: beside the chip the chat’s name is whole', name[1] <= name[2], J(name))
    await page.evaluate(() => document.activeElement?.blur())
    await pressSliding(down)
    await sleep(900)
    say('P: a press on the sliding bar does not leave', !!await bar(), J(await bar()))
    await shown()
    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await sleep(900)

    // The pinned messages, from the chat's own menu.
    const row = await box(page, `.pc-row[data-chat="${F.id}"]`)
    const unhold = await drag(page, { x: row.left + row.width / 2, y: row.top + row.height / 2 }, { x: 0, y: 0 }, { ms: 700, hold: true })
    await unhold()
    await page.getByText('Pinned Messages', { exact: true }).tap()
    await page.locator('.pinned-sidebar').waitFor()
    await sleep(900)
    const pins = await page.evaluate(() => {
      const b = document.querySelector('.pcb').getBoundingClientRect()
      return { bar: [b.top, b.bottom], panel: document.querySelector('.pinned-sidebar > *').getBoundingClientRect().bottom, end: innerHeight }
    })
    say('E3: under the pinned messages the bar rests at the foot, the panel ending above it',
      near(pins.bar[1], pins.end) && pins.panel <= pins.bar[0] + 1, J(pins))
    await shot(page, 'pinned', size)
    // Going back with it still open: the bar returns to the tabs.
    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await waitFor(async () => near((await bar())?.bottom, (await tabs())?.top), 5000)
    say('E3: and back on the list the bar is on the tabs, the panel still open', near((await bar())?.bottom, (await tabs())?.top), J([await bar(), await tabs()]))
    await page.locator(`.pc-row[data-chat="${F.id}"]`).tap()
    await page.locator('.pinned-close').tap()
    await page.locator('.pinned-sidebar').waitFor({ state: 'detached' })
    await page.locator('.m-back').filter({ visible: true }).first().tap()
    await sleep(900)

    // ── Text twice as large, turned, offline ──────────────────────────────
    if (size === '320 dark') {
      await bigText(page)
      await sleep(900)
      b = await bar()
      t = await tabs()
      const buttons = await page.evaluate(() => [...document.querySelectorAll('.pcb button')]
        .map(e => e.getBoundingClientRect()).every(r => r.width >= 43.5 && r.left >= 0 && r.right <= innerWidth + 1))
      say('T1: at twice the text size the three buttons stay whole, the bar on the tabs', !!b && near(b.bottom, t.top) && buttons, J([b, t, buttons]))
      await shot(page, 'bar-large-text', size)
    }
    if (second) {
      await page.setViewportSize({ width: 640, height: 360 })
      await sleep(1200)
      b = await bar()
      t = await tabs()
      const room = b ? b.top - (await box(page, '.sidebar .pch')).bottom : 0
      say('R1: on its side the bar rests on the tabs and the list still has room', !!b && near(b.bottom, t.top) && room >= 60, J([b, t, room]))
      await shot(page, 'bar-landscape', size)
      await page.setViewportSize({ width: 844, height: 390 })
      await sleep(1200)
      const wide = await page.evaluate(() => ({ bar: !!document.querySelector('.pcb')?.offsetHeight, gap: !!document.querySelector('.app.has-call-bar') }))
      say('R2: as wide as a computer there is no bar and no gap', !wide.bar && !wide.gap, J(wide))
      await page.setViewportSize(at.viewport)
      await sleep(1200)
      if (await page.locator('.pcs').count()) await fold()
      if (await page.locator('.shell.m-chat').count()) await page.locator('.m-back').filter({ visible: true }).first().tap()
      await openTab(page, 'Chats')
      await shown()
    }

    await line.cut()
    await page.locator('.sidebar .cb').filter({ visible: true }).first().waitFor()
    const clear = []
    for (const [tab, list, row] of [['Chats', '.sidebar .pch ~ .sb-body', '.pc-row'], ['Servers', '.sidebar .sb-header ~ .sb-body', '.ch-item'],
      ['Voice', '.pvt-body', '.pvt-body > *'], ['You', '.pyt-body', '.pyt-body button']]) {
      await openTab(page, tab)
      if (tab === 'Servers') await page.locator('.ri', { has: page.locator(`img[alt="${server.name}"]`) }).tap().catch(() => {})
      await sleep(700)
      const last = await page.evaluate(([list, row]) => {
        const body = [...document.querySelectorAll(list)].find(e => e.clientHeight)
        if (!body) return null
        body.scrollTop = body.scrollHeight
        const rows = [...body.querySelectorAll(row), ...document.querySelectorAll(row)].filter(e => body.contains(e) && e.offsetHeight)
        return rows.length ? Math.max(...rows.map(e => e.getBoundingClientRect().bottom)) : null
      }, [list, row])
      const [at_, head, strip] = [await bar(), await box(page, '.sidebar .pth, .sidebar .sb-header'), await box(page, '.sidebar .cb')]
      clear.push([tab, !!at_ && last !== null && last <= at_.top + 1 && (!strip || (strip.bottom <= at_.top && (!head || strip.top >= head.bottom - 1))), last, at_?.top])
    }
    say('C6: offline, the strip overlaps nothing and the last row of every list scrolls clear', clear.every(x => x[1]), J(clear))
    await openTab(page, 'You')
    await sleep(500)
    await shot(page, 'bar-you-offline', size)
    if (second) {
      await openTab(page, 'Chats')
      await page.setViewportSize({ width: 640, height: 360 })
      await sleep(1200)
      const [low, tab, strip, head] = [await bar(), await tabs(), await box(page, '.sidebar .cb'), await box(page, '.sidebar .pch')]
      const end = await page.evaluate(() => {
        const body = [...document.querySelectorAll('.sidebar .pch ~ .sb-body')].find(e => e.clientHeight)
        body.scrollTop = body.scrollHeight
        return Math.max(...[...body.querySelectorAll('.pc-row')].map(e => e.getBoundingClientRect().bottom))
      })
      say('R3: offline and on its side, nothing overlaps and the last chat scrolls clear',
        !!low && !!strip && near(low.bottom, tab.top) && strip.top >= head.bottom - 1 && strip.bottom <= low.top && end <= low.top + 1, J([low, strip, head, end]))
      await shot(page, 'bar-landscape-offline', size)
      await page.setViewportSize(at.viewport)
      await sleep(900)
    }
    line.restore()
    await openTab(page, 'Chats')
    await page.locator('.sidebar .cb-retry').filter({ visible: true }).tap({ timeout: 2000 }).catch(() => {})
    await page.locator('.sidebar .cb').waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {})

    if (android) {
      await page.evaluate(() => window.__back())
      await sleep(700)
      const said = await page.locator('.ts-item').filter({ hasText: 'Leave the call first' }).count()
      const toast = await box(page, '.ts-item')
      b = await bar()
      say('A2: Back on Chats in a call stays, says why, and leaves the bar free', said === 1 && !!b && toast.bottom <= b.top + 1, J([said, toast, b]))
      await shot(page, 'back-in-call', size)
      await page.locator('.ts-item').filter({ hasText: 'Leave the call first' }).waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
    }

    // ── Leave ─────────────────────────────────────────────────────────────
    const leave = await box(page, '.pcb-leave')
    const where = () => page.evaluate(() => [document.querySelector('.ptb-tab[aria-current="page"]')?.textContent.trim(),
      !!document.querySelector('.shell.m-chat'), !!document.querySelector('.pcs'), !!document.querySelector('[role="dialog"]')].join())
    const before = await where()
    const point = { x: leave.left + leave.width / 2, y: leave.top + leave.height / 2 }
    // A second press, as a finger's: the place is held until the bar has gone.
    const pressed = Date.now()
    await page.touchscreen.tap(point.x, point.y)
    await sleep(120)
    await page.touchscreen.tap(point.x, point.y)
    const gap = Date.now() - pressed
    // And one more while it is still on its way out.
    await sleep(200)
    await page.touchscreen.tap(point.x, point.y)
    await gone()
    await sleep(700)
    say('C7: Leave ends the call, and a second press does nothing to what is under it', !await bar() && await where() === before, `${before} -> ${await where()}; both taps in ${gap}ms`)
    if (second) {
      const alone = await waitFor(async () => !(await other.locator('.pcs').textContent()).includes(me.name), 10_000)
      say('C8: and the other person sees you gone', !!alone)
      await other.context().close()
    }

    // ── A join that fails ─────────────────────────────────────────────────
    let refuse
    const held = new Promise(done => { refuse = done })
    await page.route('**/voice/token', async route => {
      await held
      await route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"No calls here"}' })
    })
    await joinLounge()
    await page.locator('.pcs').waitFor()
    await fold()
    await shown()
    refuse()
    await page.locator('.pcb.failed').waitFor({ timeout: 10_000 })
    await settled()
    const failed = await page.evaluate(() => ({ text: document.querySelector('.pcb').textContent.trim(), mic: !!document.querySelector('.pcb-mic') }))
    say('F1: a failed join is red with the reason, and has no microphone', failed.text.includes('No calls here') && !failed.mic, J(failed))
    await shot(page, 'failed', size)
    await page.locator('.pcb-leave').tap()
    await gone()
    say('F1: and Leave clears it', !await bar())

    console.log(`      ${size} took ${Math.round((Date.now() - began) / 1000)}s from the start`)
    for (const s of sockets) s.close()
    await ctx.close()
  }

  for (const batch of BATCHES) await together(batch, phone)
}, {
  env: LIVEKIT,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})
