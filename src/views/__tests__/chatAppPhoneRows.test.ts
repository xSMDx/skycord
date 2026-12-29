import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * The chat list on a phone is made of swipeable rows. What a row says and when
 * the open one closes are plain functions, tested in phoneRows.test.ts; read
 * from the source here, like the other ChatApp tests, is that the view goes
 * through them.
 */
const app = source.replace(/\r\n/g, '\n')
const between = (start: string, end: string): string => {
  const from = app.indexOf(start)
  const to = app.indexOf(end, from + start.length)
  // Nothing found must not pass for "does not contain".
  if (from === -1 || to === -1) throw new Error(`not in ChatApp.vue: ${start} … ${end}`)
  return app.slice(from, to)
}
const count = (text: string, part: string): number => text.split(part).length - 1
const template = app.slice(app.indexOf('\n<template>'), app.indexOf('\n<style'))
const style = app.slice(app.indexOf('\n<style'))
const list = between('<!-- Unified conversation list', '<MiniPlayer')
const phone = list.slice(list.indexOf('<template v-if="isMobile">'), list.indexOf('<template v-else>'))
const computers = list.slice(list.indexOf('<template v-else>'))
const script = between('// ── The chat list on a phone', '\n// ──')

describe('which list is drawn', () => {
  it('a phone draws the one row for all three kinds of chat, a computer none', () => {
    expect(phone).toContain('<PhoneChatRow')
    expect(phone).toContain('v-for="{ c, row } in phoneChats" :key="c.id"')
    expect(phone).not.toContain('dm-item')
    expect(count(template, '<PhoneChatRow')).toBe(1)
    expect(computers).not.toContain('PhoneChatRow')
    expect(count(computers, 'class="dm-item"')).toBe(3)
    expect(computers).toContain('v-for="c in conversations" :key="c.id"')
  })

  it('every row is fed by phoneRow, from the list the computer draws, in its order', () => {
    expect(script).toContain('if (!isMobile.value) return []')
    expect(script).toContain('return conversations.value.map(c => ({ c, row: phoneRow(c, ctx) }))')
    expect(phone).toContain('v-bind="row"')
  })

  it('the context is the app’s own rules', () => {
    for (const line of [
      'me: authUser.value?.id ?? \'\', now: rowNow.value,',
      'muted: isConvMuted, pinned: isPinned, inCall: convHasCall,',
      'typing: typingUsers.value, roomOf, groupName: groupDisplayName,',
    ]) expect(script).toContain(line)
    expect(script).toContain('const personRooms = computed(() => roomsByPerson(voiceActivityByServer.value))')
    expect(script).toContain('const roomOf = (userId: string): string | null => personRooms.value.get(userId) ?? null')
  })

  it('the open chat is the one the computer marks active', () => {
    expect(script).toContain("view.value === 'dm' ? activeDM.value?.id ?? null")
    expect(script).toContain(": view.value === 'group' ? activeGroup.value?.id ?? null")
    expect(script).toContain(": view.value === 'notices' && noticeServerId.value ? noticeConvId(noticeServerId.value) : null,")
  })

  it('hands the row plain props only: a slot would redraw every row whenever the app draws', () => {
    expect(phone).not.toContain('<template #')
    expect(phone).not.toContain('<Avatar')
    expect(phone).toContain('/>')
    for (const line of ['presence: livePresence,', 'serverIcon: serverIconFor,']) expect(script).toContain(line)
  })

  it('the times are written against a clock that runs on a phone only and stops with the view', () => {
    expect(script).toContain('const rowClock = minuteClock(() => { rowNow.value = Date.now() })')
    // And ticks when the app comes back to the front, not up to a minute later.
    expect(script).toContain("watch([isMobile, appFocused, shownList], () => rowClock(isMobile.value && shownList.value === 'home'), { immediate: true })")
    expect(script).toContain('onBeforeUnmount(() => rowClock(false))')
  })
})

describe('the open row', () => {
  it('is one id, set by the row that asks', () => {
    expect(script).toContain('const openRow = ref<string | null>(null)')
    expect(script).toContain('openRow.value = nextOpen(openRow.value, id, open)')
    expect(phone).toContain(':open="openRow === c.id"')
    expect(phone).toContain('@open="setRowOpen(c.id, $event)"')
  })

  it('a tap anywhere else is met before anything else hears it', () => {
    const tap = between('const onRowTap = ', 'const onRowKey = ')
    expect(tap).toContain("closest('.pc-row')?.getAttribute('data-chat') === openRow.value ? 'row'")
    expect(tap).toContain(": at.closest('.sidebar') ? 'list' : 'outside')")
    expect(tap).toContain('if (tap.close) openRow.value = null')
    expect(tap).toContain('if (tap.swallow) { e.preventDefault(); e.stopPropagation() }')
    expect(script).toContain("document.addEventListener('click', onRowTap, true)")
    expect(script).toContain("document.removeEventListener('click', onRowTap, true)")
    expect(script).toContain('watch(() => openRow.value !== null, listenForRow)')
    expect(script).toContain('onBeforeUnmount(() => listenForRow(false))')
  })

  it('Back and Escape close it', () => {
    expect(phone).toContain(`:data-overlay="openRow === c.id ? '' : undefined"`)
    expect(script).toContain("if (e.key === 'Escape') openRow.value = null")
    expect(script).toContain("document.addEventListener('keydown', onRowKey)")
    expect(script).toContain("document.removeEventListener('keydown', onRowKey)")
  })

  it('scrolling the list closes it', () => {
    expect(between('<div class="sb-body"', '<div class="sb-nav"')).toContain('@scroll.passive="openRow = null"')
  })

  it('it closes when the list is left, the window grows, or its chat moves on', () => {
    expect(script).toContain('watch([view, () => mobileNav.tab.value, () => mobileNav.onConversation.value, isMobile], () => { openRow.value = null })')
    // The list is handed over to be asked for: with no row open it is not read.
    expect(script).toContain('watch(() => rowStand(openRow.value, () => phoneChats.value), (now, before) => {')
    expect(script).toContain('if (movedOn(before, now)) openRow.value = null')
  })

  it('opening a chat or its menu closes it', () => {
    expect(between('const openChat = ', '\n}')).toContain('openRow.value = null')
    expect(between('const openRowMenu = ', '\n}')).toContain('openRow.value = null\n  openConversationMenu(e, c)')
  })
})

describe('what the row’s buttons do', () => {
  it('a tap opens the chat of its kind', () => {
    const open = between('const openChat = ', '\n}')
    expect(open).toContain("if (c.kind === 'dm') void openDM(c.dm)")
    expect(open).toContain("else if (c.kind === 'group') void openGroup(c.group)")
    expect(open).toContain('else openNotices(c.thread.serverId)')
    expect(phone).toContain('@select="openChat(c)"')
    expect(phone).toContain('@menu="openRowMenu($event, c)"')
  })

  it('Mute is for ever, and unmutes a muted chat; Pin turns over', () => {
    expect(script).toContain("const toggleRowMute = (id: string) => void convActions.setMute(id, isConvMuted(id) ? null : 'forever')")
    expect(script).toContain('const toggleRowPin = (id: string) => void convActions.setPinned(id, !isPinned(id))')
    expect(phone).toContain('@mute="toggleRowMute(c.id)"')
    expect(phone).toContain('@pin="toggleRowPin(c.id)"')
  })

  it('Read goes through the functions that tell the server', () => {
    expect(script).toContain("c.kind === 'server' ? readNotices(c.thread.serverId) : readByHand(c.kind, c.id)")
    expect(phone).toContain('@read="readChat(c)"')
  })

  // Read by hand, the chat was never on screen, so the app has to be told.
  it('a chat marked read by hand loses its notification too', () => {
    const read = between('const readByHand = ', '\n}')
    expect(read).toContain('readConversation(kind, id)')
    expect(read).toContain('try { appBridge()?.seen?.({ kind, id }) } catch')
  })

  it('the menu can mark read too, on a phone only', () => {
    const menu = between('const openConversationMenu = ', 'const openServerMenu')
    expect(menu).toContain('isMobile.value && unread\n')
    expect(menu).toContain("[{ label: 'Mark as Read', icon: CheckCheck, onSelect: () => readByHand(kind, id) }]")
    expect(menu).toContain("...markRead('dm', c.dm.id, c.dm.unread),")
    expect(menu).toContain("...markRead('group', c.group.id, c.group.unread),")
  })
})

describe('the phone’s old row rules are gone', () => {
  it('nothing on a phone styles a row that is no longer drawn there', () => {
    expect(style).not.toMatch(/\.shell\.mobile \.dm-(item|x)/)
    expect(style).toContain('.dm-item.active{')
  })
})
