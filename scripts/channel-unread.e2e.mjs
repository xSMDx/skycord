#!/usr/bin/env node
/**
 * Unread counts on server channels, and what counts as looking at a chat, in
 * the real app.
 *
 * Counts used to live only in the open window: a reload lost them, and a
 * message in a server that had not been opened yet was counted nowhere. And on
 * a phone, a chat you had gone back from still counted as the one on screen:
 * a new message in it got no badge and was marked as read on the server, and a
 * call from it did not ring.
 * See src/composables/channelCounts.ts and src/composables/onScreen.ts.
 *
 * Seven people sign in at the same time: one at 1280 wide, and six on touch
 * screens (PHONES in lib/e2eApp.mjs). Each has a server of their own with two
 * channels, "general" (where opening the server lands) and "side". For everyone:
 *
 *   U1  a message in a server never opened here puts a count on its icon
 *   U2  the count is still there after a reload
 *   U3  opening the server reads the landing channel only if it is on screen:
 *       at once at 1280, not on a phone, which shows the list
 *   U4  opening a channel clears its count, here and on the server
 *   U5  it is still clear after a reload
 *   U6  a second window that showed the count has lost it after its own reload
 *   U7  a message that lands in the channel you are looking at is read
 *   U8  what is written while the connection is down is counted once it is back,
 *       for a channel, a person and a group: nothing replays it
 *   U9  what the chat on screen missed meanwhile is shown, and only then read,
 *       also when the last message it had was deleted in that time
 *
 * On the phones only:
 *
 *   P1  open a chat, a group and a channel, go back, let someone write there:
 *       each row gets a count of 1, and the server says 1 too
 *   P2  joining a voice room does not read the text channel under its stage
 *   P3  a group's details stay open when the connection is lost and comes back
 *
 * And one more phone, with a caller of its own:
 *
 *   R1  a call from a chat you went back from rings
 *   R2  a call in the chat on screen does not ring over it
 *
 * What it needs and which settings it takes: scripts/lib/e2eApp.mjs.
 * Prints one line per check. Exits 0 when every check passed, 1 otherwise.
 */
import {
  api, badgeIs, befriend, breakable, check, COMPUTER, connectAs, makeServer, openTab, PHONES, register, runE2E, serverCounts, sleep, tabButton, waitFor,
} from './lib/e2eApp.mjs'

const goBack = async page => { await page.locator('.m-back').first().tap(); await sleep(700) }
const chatRow = (page, name) => page.locator('.dm-item, .pc-row', { hasText: name }).filter({ visible: true }).first()

runE2E('unread', async ({ open, signIn, shot, together }) => {
  const F = await register('f', 'Fin E2E')

  const counts = async at => {
    const { size, phone } = at
    const say = (name, r) => check(`${size}  ${name}`, r.ok, r.detail)
    const me = await register(size.replace(' ', ''), `${size} E2E`)
    await befriend(F, me)
    const { group } = await api('/conversations/groups', { token: F.token, body: { name: `Group ${size}`, memberIds: [me.id] } })
    const server = await makeServer(F, `Server ${size}`, [me], ['side'])
    const { side: sideId, general: generalId } = server.text

    const post = (url, content) => api(url, { token: F.token, body: { content, authorName: F.name } })
    const write = {
      dm: text => post(`/messages/dm/${me.id}`, text),
      group: text => post(`/conversations/groups/${group.id}/messages`, text),
      channel: (cid, text) => post(`/servers/${server.id}/channels/${cid}/messages`, text),
    }
    const serverSays = async (kind, id, want) => {
      await waitFor(async () => await serverCounts(me, kind, id) === want, 6000, 300)
      const n = await serverCounts(me, kind, id)
      return { ok: n === want, detail: `the server says ${n}, expected ${want}` }
    }

    const ctx = await open(at)
    const link = await breakable(ctx)
    const press = l => phone ? l.tap() : l.click()
    const icon = page => page.locator('.ri', { has: page.locator(`img[alt="${server.name}"]`) })
    const row = (page, name, kind = ':not(.voice)') =>
      page.locator(`.ch-item${kind}`, { has: page.locator('.ch-name', { hasText: new RegExp(`^${name}$`) }) })

    // A phone's rail is in its Servers tab; its chats are in Chats.
    const toServers = async p => { if (phone) await openTab(p, 'Servers') }
    const toChats = async p => { if (phone) await openTab(p, 'Chats') }

    const page = await signIn(ctx, me)
    // The rail is in the page before it is shown: this waits for the server list.
    await icon(page).waitFor({ state: 'attached' })
    await sleep(1200)

    await write.channel(sideId, 'side one')
    await write.channel(sideId, 'side two')
    await write.channel(generalId, 'general one')
    if (phone) say('U1: a server never opened here counts on the Servers tab', await badgeIs(tabButton(page, 'Servers'), 1))
    await toServers(page)
    say('U1: a server never opened here has a count on its icon', await badgeIs(icon(page), 3))
    if (phone) {
      // The tab opens the only server, on the list: its landing channel is not on screen.
      await row(page, 'general').waitFor()
      say('U3: choosing the Servers tab leaves the landing channel unread', await badgeIs(row(page, 'general'), 1))
      say('U3: after choosing the tab the server agrees', await serverSays('channel', generalId, 1))
    }
    await page.reload()
    await toServers(page)
    await icon(page).waitFor()
    say('U2: the count is still there after a reload', await badgeIs(icon(page), 3))
    await shot(page, 'count-after-reload', size)
    const second = await signIn(ctx, me)
    await toServers(second)
    await icon(second).waitFor()
    say('U6: a second window shows the count too', await badgeIs(icon(second), 3))

    if (phone) {
      await toChats(page)
      for (const [kind, id, name] of [['dm', F.id, F.name], ['group', group.id, `Group ${size}`]]) {
        await write[kind]('before you open it')
        const r = chatRow(page, name)
        await r.waitFor()
        await r.tap()
        await sleep(1200)
        await goBack(page)
        await write[kind]('after you went back')
        say(`P1: ${kind}, gone back from: a count of 1`, await badgeIs(r, 1))
        say(`P1: ${kind}, gone back from: the server says 1`, await serverSays(kind, id, 1))
      }
      await shot(page, 'chats-after-going-back', size)
    }

    await toServers(page)
    await press(icon(page))
    await row(page, 'side').waitFor()
    const landing = phone ? 1 : 0
    say(phone ? 'U3: opening the server leaves the landing channel unread' : 'U3: opening the server reads the landing channel',
      await badgeIs(row(page, 'general'), landing))
    say('U3: the server agrees', await serverSays('channel', generalId, landing))
    say('U3: the other channel keeps its count', await badgeIs(row(page, 'side'), 2))
    await shot(page, 'server-opened', size)

    if (phone) {
      // There is no media server here: the stage says it is connecting, which is all this needs.
      await row(page, 'General', '.voice').locator('.ch-open').first().tap()
      await sleep(1000)
      say('P2: joining a voice room does not read the channel under it', await serverSays('channel', generalId, 1))
      await page.reload()
      await toServers(page)
      await icon(page).waitFor()
      await sleep(1000)
      await icon(page).tap()
      await row(page, 'side').waitFor()
    }

    await press(row(page, 'side').locator('.ch-open'))
    await sleep(900)
    say('U4: the server has the channel as read', await serverSays('channel', sideId, 0))
    await write.channel(sideId, 'while you look')
    await sleep(900)
    say('U7: a message in the channel on screen is read', await serverSays('channel', sideId, 0))
    if (phone) await goBack(page)
    say('U4: opening a channel clears its count', await badgeIs(row(page, 'side'), 0))
    if (phone) {
      await write.channel(sideId, 'after you went back')
      say('P1: channel, gone back from: a count of 1', await badgeIs(row(page, 'side'), 1))
      say('P1: channel, gone back from: the server says 1', await serverSays('channel', sideId, 1))
      await shot(page, 'channel-after-going-back', size)
      for (const name of ['side', 'general']) {
        await row(page, name).locator('.ch-open').tap()
        await sleep(900)
        await goBack(page)
      }
    }

    await page.reload()
    await toServers(page)
    await icon(page).waitFor()
    await sleep(1500)
    say('U5: still clear after a reload', await badgeIs(icon(page), 0))
    await second.reload()
    await toServers(second)
    await icon(second).waitFor()
    await sleep(1500)
    say('U6: the second window has lost it after its own reload', await badgeIs(icon(second), 0))

    await link.cut()
    await sleep(500)
    await write.channel(generalId, 'while you were gone')
    await write.dm('while you were gone')
    await write.group('while you were gone')
    link.restore()
    // On the phones one was waiting already, from P1.
    const waiting = phone ? 2 : 1
    say('U8: back online, the channel is counted', await badgeIs(icon(page), 1, 20_000))
    await toChats(page)
    say('U8: back online, the direct message is counted', await badgeIs(chatRow(page, F.name), waiting))
    say('U8: back online, the group is counted', await badgeIs(chatRow(page, `Group ${size}`), waiting))
    await shot(page, 'back-online', size)

    await press(chatRow(page, F.name))
    await page.getByText('while you were gone').first().waitFor()
    await sleep(600)
    const last = await write.dm('taken back later')
    await page.locator('.chat').getByText('taken back later').first().waitFor()
    await link.cut()
    await sleep(500)
    await api(`/messages/${last.message?.id ?? last.message?._id ?? last._id ?? last.id}`, { token: F.token, method: 'DELETE' })
    await write.dm('and while you looked')
    link.restore()
    const missed = page.locator('.chat').getByText('and while you looked')
    say('U9: back online, the chat on screen shows what it missed', { ok: !!await waitFor(async () => await missed.count() > 0, 20_000), detail: 'not there after 20 s' })
    say('U9: and the server has it as read', await serverSays('dm', F.id, 0))
    if (phone) await goBack(page)
    say('U9: and no count is left on it', await badgeIs(chatRow(page, F.name), 0))

    if (phone) {
      await chatRow(page, `Group ${size}`).tap()
      await sleep(900)
      await page.locator('.ch-ident:visible').first().tap()
      const details = page.locator('.cd-head')
      await details.waitFor()
      await link.cut()
      await sleep(500)
      await write.group('while you read the details')
      link.restore()
      // The list is asked for again within three seconds of the connect.
      await sleep(9000)
      say('P3: the details stay open after a lost connection', { ok: await details.count() === 1, detail: 'they closed' })
    }
  }

  const ringing = async at => {
    const [me, caller, other] = await Promise.all([register('ring', 'Ring E2E'), register('call', 'Cal E2E'), register('oth', 'Ola E2E')])
    await Promise.all([befriend(caller, me), befriend(other, me)])
    for (const who of [caller, other]) await api(`/messages/dm/${me.id}`, { token: who.token, body: { content: 'hello', authorName: who.name } })
    const page = await signIn(await open(at), me)
    const box = page.locator('.ic-card')
    const rings = async want => { await waitFor(async () => (await box.count() > 0) === want, 5000); await sleep(500); return (await box.count() > 0) === want }
    const call = async who => { const s = await connectAs(who); await sleep(400); s.emit('call:join', { conversationId: me.id, kind: 'dm' }); return s }

    await chatRow(page, caller.name).tap()
    await sleep(1000)
    await goBack(page)
    const first = await call(caller)
    check(`${at.size}  R1: a call from a chat you went back from rings`, await rings(true))
    await shot(page, 'ringing-after-going-back', at.size)
    first.disconnect()
    await rings(false)
    await chatRow(page, other.name).tap()
    await sleep(1000)
    const over = await call(other)
    check(`${at.size}  R2: a call in the chat on screen does not ring over it`, await rings(false))
    over.disconnect()
  }

  await Promise.all([together([COMPUTER, ...PHONES], counts), together([PHONES[2]], ringing)])
})
