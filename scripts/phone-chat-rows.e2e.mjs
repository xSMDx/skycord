#!/usr/bin/env node
/**
 * The chat list on a phone, in the real app and with real touches: what a row
 * says, and what a finger does to it. See src/components/phone/PhoneChatRow.vue
 * and src/composables/rowSwipe.ts.
 *
 * Six phones at the same time (PHONES in lib/e2eApp.mjs), each with a person,
 * a group, a server's own message, somebody with a very long name, and enough
 * friends to scroll:
 *
 *   L1  a row says who wrote last and what, on one line however long it is
 *   L2  "You:" after writing from another device
 *   L3  a mention in a group is marked
 *   L4  typing, and the voice room somebody is in
 *   L5  nothing scrolls sideways, and every row is at least 44px high
 *   S1  a swipe to the left uncovers Mute and Pin, and does not open the chat
 *   S2  Mute and Pin work, and hold after a reload
 *   S3  a swipe to the right marks a chat read, on the server too
 *   S4  swiping a second row closes the first; a tap elsewhere only closes it
 *   S5  a drag up scrolls the list and moves no row; one from the edge of the
 *       screen moves none either
 *   S6  a server's own message has nothing on its left side
 *   T1  a tap opens the chat; a long press opens its menu and nothing else
 *   N1  a row's spoken name says a person's presence
 *   E1  a friend never written to has the name in the middle of the row
 *   K1  an open row stays open when another chat moves above it
 *
 * And at 1280 wide:
 *
 *   D1  the list is the computer's, with no phone row in it
 *   O1  a file picked and not sent is gone for whoever signs in next on the page
 *
 * What it needs and which settings it takes: scripts/lib/e2eApp.mjs.
 * Prints one line per check. Exits 0 when every check passed, 1 otherwise.
 */
import {
  api, badgeIs, befriend, check, COMPUTER, connectAs, drag, makeServer, openTab, PASSWORD, PHONES, register, runE2E, serverCounts, sleep, waitFor,
} from './lib/e2eApp.mjs'

const LONG_NAME = 'Maximiliana Featherstonehaugh-Cholmondeley'
const LONG_TEXT = 'and then we went all the way round the lake twice because nobody had the map '.repeat(8)

runE2E('rows', async ({ open, signIn, shot, together }) => {
  const [F, L] = await Promise.all([register('f', 'Fin Adler'), register('l', LONG_NAME)])
  const crowd = await Promise.all(Array.from({ length: 12 }, (_, i) => register(`c${i}`, `Crowd ${i + 1}`)))
  await befriend(F, L)
  const dm = (from, to, content) => api(`/messages/dm/${to.id}`, { token: from.token, body: { content, authorName: from.name } })

  const phone = async at => {
    const { size } = at
    const say = (name, ok, detail) => check(`${size}  ${name}`, ok, detail)
    const me = await register(size.replace(' ', ''), `${size} E2E`)
    for (const p of [F, L, ...crowd]) await befriend(p, me)
    const { group } = await api('/conversations/groups', { token: F.token, body: { name: `Group ${size}`, memberIds: [me.id, L.id] } })
    const home = await makeServer(F, `Server ${size}`, [me])
    const left = await makeServer(F, `Gone ${size}`, [me])

    const page = await signIn(await open(at), me)
    const row = id => page.locator(`.pc-row[data-chat="${id}"]`)
    const main = id => row(id).locator('.pc-main')
    const text = async id => (await main(id).innerText()).replace(/\s+/g, ' ')
    const says = async (id, re) => { await waitFor(async () => re.test(await text(id).catch(() => '')), 6000); return re.test(await text(id).catch(() => '')) }
    /** How far the row is moved from its place. */
    const shift = async id => {
      const [r, m] = [await row(id).boundingBox(), await main(id).boundingBox()]
      return Math.round(m.x - r.x)
    }
    const rests = async (id, want) => { await waitFor(async () => Math.abs(await shift(id) - want) <= 1, 2500); await sleep(150); return shift(id) }
    const middle = async id => { const r = await row(id).boundingBox(); return { x: r.x + r.width * 0.6, y: r.y + r.height / 2 } }
    const swipe = async (id, dx, opts) => { await main(id).scrollIntoViewIfNeeded(); await drag(page, await middle(id), { x: dx, y: 0 }, { ms: 260, ...opts }) }
    const onList = async () => (await page.locator('.shell.m-chat').count()) === 0
    const button = (id, name) => row(id).getByRole('button', { name, exact: true })

    await row(F.id).waitFor()
    await sleep(1200)

    // What a row says.
    await dm(L, me, LONG_TEXT)
    await dm(F, me, 'see you **there**')
    await api(`/conversations/groups/${group.id}/messages`, { token: F.token, body: { content: `hi <@${me.name}>`, authorName: F.name } })
    await api(`/servers/${left.id}/members/${me.id}`, { token: F.token, method: 'DELETE' })
    // Read once the row has its last message: it may come after the name.
    await waitFor(async () => /see you there/.test(await main(F.id).getAttribute('aria-label') ?? ''), 8000)
    const spoken = await main(F.id).getAttribute('aria-label') ?? ''
    say('N1: the spoken name says presence after the name', /^Fin Adler, (online|idle|do not disturb|offline), /.test(spoken), spoken)
    /** How far the name's middle is from the face's, and the row's height. */
    const middles = await row(crowd[11].id).evaluate(r => {
      const mid = e => { const b = e.getBoundingClientRect(); return b.y + b.height / 2 }
      return { off: Math.abs(mid(r.querySelector('.pc-name')) - mid(r.querySelector('.pc-face'))), height: Math.round(r.getBoundingClientRect().height) }
    })
    say('E1: a friend never written to has the name at the middle of the face', middles.off <= 1 && middles.height === 66, JSON.stringify(middles))
    say('L1: a chat with one person says what, without a name', await says(F.id, /see you there/) && !/Fin:/.test(await text(F.id)), await text(F.id))
    say('L1: a group says who, by first name', await says(group.id, /Fin: hi @/), await text(group.id))
    say('L3: a mention is marked', /mentioned/i.test(await main(group.id).getAttribute('aria-label') ?? await text(group.id)))
    const heights = await page.locator('.pc-row').evaluateAll(rs => rs.map(r => Math.round(r.getBoundingClientRect().height)))
    say('L1: a very long name and message stay on one line each', new Set(heights).size === 1, `heights ${[...new Set(heights)]}`)
    say('L5: rows are at least 44px high', Math.min(...heights) >= 44, `${Math.min(...heights)}`)
    say('L5: nothing scrolls sideways', await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.sb-body')].every(e => e.scrollWidth <= e.clientWidth)))
    const fin = await connectAs(F)
    fin.emit('typing:start', { partnerId: me.id })
    say('L4: typing shows', await says(F.id, /typing/i), await text(F.id))
    await shot(page, 'list', size)
    fin.emit('typing:stop', { partnerId: me.id })

    // Fingers. A swipe right first, while there is something new.
    await swipe(F.id, 78)
    say('S3: a swipe to the right takes the count away', (await badgeIs(row(F.id), 0)).ok)
    await waitFor(async () => await serverCounts(me, 'dm', F.id) === 0, 5000, 300)
    say('S3: the server has it as read', await serverCounts(me, 'dm', F.id) === 0)
    say('S3: the row is back in its place', await rests(F.id, 0) === 0)
    say('S3: the chat did not open', await onList())

    const half = await drag(page, await middle(L.id), { x: -96, y: 0 }, { ms: 260, hold: true })
    await shot(page, 'swipe-held', size)
    await half()
    const rest = await rests(L.id, -144)
    say('S1: let go past half, it rests at two buttons', Math.abs(rest + 144) <= 1, `at ${rest}`)
    say('S1: the chat did not open', await onList())
    say('S1: no menu half a second later', await sleep(700).then(() => page.locator('.cm-grab').count()) === 0)
    await shot(page, 'swiped', size)
    await swipe(group.id, -96)
    say('S4: a second row closes the first', await rests(L.id, 0) === 0 && Math.abs(await rests(group.id, -144) + 144) <= 1)
    const other = await middle(F.id)
    await page.touchscreen.tap(other.x, other.y)
    say('S4: a tap elsewhere closes it', await rests(group.id, 0) === 0)
    say('S4: and opens nothing', await sleep(300).then(onList))

    await swipe(L.id, -96)
    await rests(L.id, -144)
    const place = () => page.locator('.pc-row').evaluateAll((rs, id) => rs.findIndex(r => r.dataset.chat === id), L.id)
    const stood = await place()
    await dm(crowd[0], me, 'just passing')
    await waitFor(async () => await place() > stood, 6000)
    say('K1: another chat moved above the open one', await place() > stood, `from ${stood} to ${await place()}`)
    await sleep(600)
    say('K1: and the row stays open', Math.abs(await shift(L.id) + 144) <= 1, `at ${await shift(L.id)}`)
    await button(L.id, 'Mute').tap()
    await sleep(600)
    await swipe(L.id, -96)
    await rests(L.id, -144)
    say('S2: after Mute it offers Unmute', await button(L.id, 'Unmute').count() === 1)
    await button(L.id, 'Pin').tap()
    await sleep(900)
    await page.reload()
    await row(L.id).waitFor()
    await sleep(1500)
    say('S2: the pinned chat is first after a reload', await page.locator('.pc-row').first().getAttribute('data-chat') === L.id)
    const name = `${await main(L.id).getAttribute('aria-label') ?? ''} ${await text(L.id)}`
    say('S2: it says it is muted and pinned', /muted/i.test(name) && /pinned/i.test(name), name)

    const notice = page.locator('.pc-row', { hasText: `Gone ${size}` })
    const noticeId = await notice.getAttribute('data-chat')
    await swipe(noticeId, -120)
    say("S6: a server's own message does not swipe to the left", await rests(noticeId, 0) === 0)

    const from = await middle(group.id)
    const list = page.locator('.sidebar .pch ~ .sb-body')
    const top = () => list.evaluate(e => e.scrollTop)
    const before = await top()
    await drag(page, { x: from.x, y: 600 }, { x: 14, y: -260 }, { ms: 220 })
    await sleep(400)
    say('S5: a drag up scrolls the list', await top() > before + 100, `${before} to ${await top()}`)
    const moved = await page.locator('.pc-main').evaluateAll(ms => ms.filter(m => Math.abs(m.getBoundingClientRect().x - m.closest('.pc-row').getBoundingClientRect().x) > 1).length)
    say('S5: and moves no row', moved === 0)
    await list.evaluate(e => { e.scrollTop = 0 })
    await sleep(200)
    const y = (await middle(group.id)).y
    await drag(page, { x: at.viewport.width - 8, y }, { x: -110, y: 0 }, { ms: 260 })
    say('S5: a drag from the edge of the screen moves no row', await rests(group.id, 0) === 0)
    say('S5: and opens nothing', await onList())

    // Other people, and yourself on another device.
    fin.emit('call:join', { conversationId: (await api(`/servers/${home.id}`, { token: F.token })).channels.find(c => c.type === 'voice').id, kind: 'channel' })
    await openTab(page, 'Servers')
    await page.locator('.ri', { has: page.locator(`img[alt="${home.name}"]`) }).tap()
    await page.locator('.ch-item').first().waitFor()
    await openTab(page, 'Chats')
    await sleep(700)
    if (!(await onList())) await page.locator('.m-back').first().tap()
    await sleep(700)
    await row(F.id).waitFor()
    say('L4: the voice room somebody is in shows', await says(F.id, /General/), await text(F.id))
    await dm(me, F, 'on my way')
    say('L2: written from another device it says You', await says(F.id, /You: on my way/), await text(F.id))
    await shot(page, 'list-later', size)

    // Opening.
    const p = await middle(F.id)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
    await sleep(750)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await sleep(500)
    say('T1: a long press opens the menu', await page.locator('.cm-grab').count() > 0)
    say('T1: and not the chat', await onList())
    await page.keyboard.press('Escape')
    await sleep(500)
    await main(F.id).tap()
    say('T1: a tap opens the chat', await waitFor(async () => !(await onList()), 4000))
    fin.disconnect()
  }

  const computer = async at => {
    const me = await register('desk', 'Desk E2E')
    await befriend(F, me)
    const page = await signIn(await open(at), me)
    await page.locator('.dm-item').first().waitFor()
    check(`${at.size}  D1: the list is the computer's`, await page.locator('.pc-row').count() === 0)
    await shot(page, 'list', at.size)
  }

  // Signing out swaps the app for the sign-in page without a reload, so both accounts use one page.
  const handover = async at => {
    const [first, next] = await Promise.all([register('one', 'First Owner'), register('two', 'Next Owner')])
    for (const p of [first, next]) await befriend(F, p)
    await api('/conversations/groups', { token: F.token, body: { name: 'Shared', memberIds: [first.id, next.id] } })
    const page = await signIn(await open(at), first)
    const shared = () => page.locator('.dm-item', { hasText: 'Shared' }).click()
    const tiles = page.locator('ul[aria-label="Files to send"] li')
    await shared()
    await page.locator('input[type="file"]').setInputFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('not for you') })
    await tiles.first().waitFor()
    await sleep(1500)
    await page.evaluate(() => { window.__samePage = true })
    await page.locator('.btn-settings').first().click()
    await page.locator('.sm-nav-item.danger').click()
    await page.locator('#login-identifier').fill(next.email)
    await page.locator('#login-password').fill(PASSWORD)
    await page.locator('#login-password').press('Enter')
    await shared()
    await page.locator('input[type="file"]').waitFor({ state: 'attached' })
    await sleep(1000)
    check(`${at.size}  O1: the next account is on the same page`, await page.evaluate(() => window.__samePage === true))
    const left = await tiles.count()
    check(`${at.size}  O1: and finds no file of the last one's`, left === 0, `${left} tiles`)
  }

  await Promise.all([together(PHONES, phone), together([COMPUTER], computer), together([COMPUTER], handover)])
})
