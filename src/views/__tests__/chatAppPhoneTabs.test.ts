import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'
import toastStack from '../../components/ui/ToastStack.vue?raw'

/**
 * The phone's four tabs in the running app. What the state and the counts do is
 * tested with them (useMobileNav.test.ts, phoneTabs.test.ts); read from the
 * source here, like the other ChatApp tests, is that the view goes through them.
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

describe('choosing a tab', () => {
  it('goes through one function, and nothing else selects one but signing out', () => {
    expect(app).toContain('\nconst showTab = (t: MobileTab): void => { mobileNav.selectTab(t) }\n')
    expect(count(app, 'mobileNav.selectTab(')).toBe(2)
    expect(app).toContain("\n  mobileNav.selectTab('chats')\n")
    expect(template).toContain('@select="showTab"')
  })

  it('Back goes to Chats from another tab, on a phone only', () => {
    const back = between('onBack?.(() => {', "return a !== 'none'")
    expect(back).toContain("onOtherTab: isMobile.value && mobileNav.tab.value !== 'chats',")
    expect(back).toContain("else if (a === 'to-chats') showTab('chats')")
  })

  it('closes a chat row that was swiped open', () => {
    expect(app).toContain('watch([view, () => mobileNav.tab.value, () => mobileNav.onConversation.value, isMobile], () => { openRow.value = null })')
  })
})

describe('the home tab of what was not tapped in a tab', () => {
  const ref = between('const openConversationRef = ', 'const markConversationRead')

  it('is Chats for a person and a group, once they are found', () => {
    expect(ref).toContain("if (!dm) return false\n    mobileNav.openConversation('chats')\n    await openDM(dm); return true\n")
    expect(ref).toContain("if (!g) return false\n    mobileNav.openConversation('chats')\n    await openGroup(g); return true\n")
  })

  it('is Servers for a channel that opened, named before its history is waited for', () => {
    // Named after the wait, it would pull the conversation up again for
    // somebody who had gone back meanwhile.
    expect(ref).toContain('const shown = selectChannel(home.ch)\n')
    expect(ref).toContain("if (activeChannelId.value === home.ch.id) mobileNav.openConversation('servers')\n  await shown\n")
    expect(count(ref, "openConversation('servers')")).toBe(1)
  })

  it('is Chats for what a server itself told you', () => {
    const notice = between('const stopNotices = onNoticeActivated', "if (a.type === 'read') { markConversationRead")
    expect(notice).toContain("openNotices(fromServer)\n      mobileNav.openConversation('chats')\n")
  })

  it('is Chats for a call answered from the ring or its notification, with no screen pushed', () => {
    const ring = between('const acceptIncomingCall ', 'const declineIncomingCall')
    expect(ring).toContain("mobileNav.setHome('chats')")
    const action = between('const stopCallActions = onCallAction', '} else {')
    expect(action).toContain("mobileNav.setHome('chats')")
  })

  it('leaves what is tapped in a tab where it is', () => {
    for (const [start, end] of [['const openDM = ', '\n}'], ['const openGroup = ', '\n}'], ['const selectChannel = ', '\n}'], ['const joinVoiceChannel = ', '\n}']]) {
      const open = between(start, end)
      expect(open).toContain('mobileNav.openConversation()')
    }
  })
})

describe('the bar', () => {
  const dock = between('<div v-if="isMobile" v-show="!keyboardOpen" class="tabs-dock">', '</div>')
  const counts = between('const phoneTabBadges = computed(', '\n}))')

  it('is drawn once, on a phone, inside the shell, and not over the keyboard', () => {
    expect(dock).toContain('<PhoneTabBar :tab="mobileNav.tab.value" :badges="phoneTabBadges" @select="showTab" />')
    expect(count(template, '<PhoneTabBar')).toBe(1)
    expect(template.indexOf('<PhoneTabBar')).toBeGreaterThan(template.indexOf('class="shell"'))
    expect(template).toContain("'has-tabs': isMobile && !keyboardOpen")
  })

  it('counts servers as the rail does, and reads neither typing nor the time', () => {
    expect(counts).toContain('serverUnread: id => serverUnreads.value[id] ?? 0,')
    expect(counts).toContain('voice: voiceActivityByServer.value,')
    expect(counts).toContain('isMuted: isConvMuted,')
    expect(counts).toContain('conversations.value.map(')
    for (const no of ['typing', 'rowNow', 'phoneChats']) expect(counts).not.toContain(no)
  })

  it('has its room kept free under the list, the safe area counted once', () => {
    expect(style).toContain('.shell.mobile.has-tabs{--tabs-h:calc(60px + env(safe-area-inset-bottom, 0px))}')
    expect(style).toContain('.shell.mobile .rail,\n.shell.mobile .sidebar{bottom:var(--tabs-h)}')
    expect(style).toContain('.shell.mobile.has-tabs .rail{padding-bottom:10px}')
    expect(style).toContain('.shell.mobile.has-tabs .user-panel{padding-bottom:0}')
  })

  it('moves with the list, and is out of reach under a conversation', () => {
    expect(style).toMatch(/\.tabs-dock\{[^}]*z-index:1;[^}]*transform:translate3d\(calc\(var\(--m, 0\) \* -28vw\), 0, 0\);\s*opacity:calc\(1 - \(var\(--m, 0\) \* 0\.35\)\)/)
    // Hidden once the push has ended; back from the first pixel of a swipe.
    expect(style).toMatch(/\.shell\.mobile\.m-chat:not\(\.m-drag\) \.tabs-dock\{\s*visibility:hidden;[^}]*visibility 0s linear var\(--dur-4\)/)
    expect(style).toContain('.shell.mobile.m-drag .tabs-dock{transition:none}')
  })

  it('fades without travelling with motion reduced', () => {
    expect(style).toContain('@media (prefers-reduced-motion: reduce){.tabs-dock{transform:none}}')
    expect(style).toContain(':global(:root[data-motion="off"] .tabs-dock){transform:none}')
  })

  it('is not covered by a toast', () => {
    expect(toastStack).toContain('bottom: calc(84px + env(safe-area-inset-bottom, 0px));')
  })
})
