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
    const show = between('\nconst showTab = (t: MobileTab, asked = true): void => {', '\n}')
    expect(show).toContain('mobileNav.selectTab(t)')
    expect(show).toContain('if (!covered) followTab(asked)')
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
    // The ring's and the notification's own handlers name nothing: a join that
    // fails before a call screen came up must not have moved the tab.
    expect(between('const acceptIncomingCall ', 'const declineIncomingCall')).not.toContain('mobileNav.')
    expect(between('const stopCallActions = onCallAction', '} else {')).not.toContain('mobileNav.')
    const show = between('const showPhoneCall = (', '\n}')
    expect(show).toContain("returnToCall()\n    if (comingUp === true && callInView.value && (view.value === 'dm' || view.value === 'group')) mobileNav.setHome('chats')")
    expect(app).toContain('if (up && !was && noPushToTalkKey.value) showPhoneCall(true)')
  })

  it('leaves what is tapped in a tab where it is', () => {
    for (const [start, end] of [['const openDM = ', '\n}'], ['const openGroup = ', '\n}'], ['const selectChannel = ', '\n}'], ['const joinVoiceChannel = ', '\n}']]) {
      const open = between(start, end)
      expect(open).toContain('mobileNav.openConversation()')
    }
  })
})

describe('the bar', () => {
  const dock = between('<div v-if="isMobile" v-show="!keyboardOpen" ref="tabsDockRef" class="tabs-dock">', '</div>')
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
    expect(style).toContain('.shell.mobile.has-tabs{--tabs-h:var(--tabbar-h, calc(60px + env(safe-area-inset-bottom, 0px)))}')
    expect(style).toContain('.shell.mobile .rail,\n.shell.mobile .sidebar{bottom:calc(var(--tabs-h) + var(--call-bar-h, 0px))}')
    expect(style).toContain('.shell.mobile.has-tabs .rail{padding-bottom:10px}')
    // A phone has no user panel.
    expect(style).not.toContain('.shell.mobile .user-panel')
  })

  it('moves with the list, and is out of reach under a conversation', () => {
    expect(style).toMatch(/\.tabs-dock\{[^}]*z-index:1;[^}]*transform:translate3d\(calc\(var\(--m, 0\) \* -28vw\), 0, 0\);\s*opacity:calc\(1 - \(var\(--m, 0\) \* 0\.35\)\)/)
    // Hidden once the push has ended; back from the first pixel of a swipe.
    expect(style).toMatch(/\.shell\.mobile\.m-chat:not\(\.m-drag\) \.tabs-dock\{\s*visibility:hidden;[^}]*visibility 0s linear var\(--dur-4\)/)
    expect(style).toContain('.shell.mobile.m-drag .tabs-dock{transition:none}')
  })

  it('fades without travelling with motion reduced', () => {
    // Except under a finger: the bar goes with the list then, as the list does.
    expect(style).toContain('@media (prefers-reduced-motion: reduce){.shell.mobile:not(.m-drag) .tabs-dock{transform:none}}')
    expect(style).toContain(':global(:root[data-motion="off"] .shell.mobile:not(.m-drag) .tabs-dock){transform:none}')
  })

  it('is not covered by a toast', () => {
    expect(toastStack).toContain('bottom: calc(var(--tabbar-h, calc(60px + env(safe-area-inset-bottom, 0px))) + var(--call-bar-h, 0px) + 24px);')
  })
})

describe('the lists behind Chats and Servers', () => {
  it('are chosen by listShown, which goes by the tab on a phone', () => {
    expect(app).toContain('const shownList = computed(() => listShown(isMobile.value, mobileNav.tab.value, view.value))')
    expect(template).toContain('<aside v-if="homeMade" v-show="shownList===\'home\'"')
    expect(template).toContain('<aside v-else-if="shownList===\'server\'"')
    expect(template).not.toContain('<aside v-else-if="view===\'server\'"')
  })

  it('has the rail on a phone only under Servers, with no logo and no unread faces', () => {
    expect(template).toContain('<nav class="rail" v-show="!isMobile || (shownList === \'server\' && !noServers && !serversLost)">')
    expect(template).toContain('<div v-if="!isMobile" class="ri home"')
    expect(template).toContain('@leave="onHomeUnreadLeave" v-if="!isMobile">')
    expect(template).toContain(':class="{ active: shownList===\'server\' && activeServerId===srv.id }"')
  })

  it('has the Chats header in place of the search, Friends and the label on a phone', () => {
    expect(template).toContain('<PhoneChatsHeader v-if="isMobile" :requests="pendingReqs.length"')
    expect(template).toContain('<div v-else class="sb-search">')
    expect(template).toContain('<div class="sb-nav" v-if="!isMobile">')
    expect(template).toContain('<div class="sb-section-label" v-if="!isMobile">')
  })

  it('says so when there are no servers, once the list of them has come', () => {
    expect(app).toContain('const noServers = computed(() => serversLoaded.value && servers.value.length === 0)')
    expect(template).toContain('<aside v-if="isMobile && shownList===\'server\' && (noServers || serversLost)"')
    expect(template).toContain('<PhoneNoServers @create="showCreateServer = true" @explore="openDiscover"')
  })

  it('takes the full width without the rail', () => {
    expect(style).toContain('.shell.mobile .sidebar.phone-wide{left:0;')
  })

  it('leaves the status bar to whatever is above it, when something is', () => {
    expect(style).toContain('--head-inset:max(0px, env(safe-area-inset-top, 0px) - var(--conn-h, 0px))')
    expect(style).toContain('.shell.mobile :deep(.pth){')
  })
})

describe('a server whose channels never came', () => {
  it('says so in their place on a phone, unless they are on their way', () => {
    expect(app).toContain('const opening = reactive(new Set<string>())')
    const missing = between('const serverMissing = computed(', '\n\n')
    expect(missing).toContain('isMobile.value')
    expect(missing).toContain('!channelsByServer.value[')
    expect(missing).toContain('!opening.has(')
    expect(missing).toContain('!loadingServerDetail.value')
    expect(template).toMatch(/<div v-if="serverMissing" class="sb-lost">\s*<PhoneLoadFailed title="Could not load this server" @retry="pickServer\(activeServer!\)" \/>/)
  })
})

describe('the view follows the tab', () => {
  const follow = () => between('const followTab = (asked = false): void => {', '\n}')

  it('only with a list up on a phone, and never after sign-out', () => {
    // Nor while a conversation is still on its way off: a call may end in the slide.
    expect(follow()).toContain('if (unmounted || !isMobile.value || mobileNav.onConversation.value || pop.leaving()) return')
    expect(follow()).toContain('viewFollows(mobileNav.tab.value, view.value, serverUp)')
    // A server whose channels never came is not up: choosing the tab tries again.
    expect(follow()).toContain('const serverUp = !!activeServer.value && !!channelsByServer.value[activeServer.value.id]')
    // One on its way is waited for, not asked for again.
    expect(follow()).toContain("if (next && !next.open) view.value = 'server'\n  else if (next) void openServer(next.server)")
    // Only a tap on Servers tries a failed one again, also one the slide has still to follow.
    expect(follow()).toMatch(/if \(asked && mobileNav\.tab\.value === 'servers'\) failedOpen = null\n  if \(unmounted/)
    expect(between('const openServer = async (srv: Server) => {', 'const toServerList')).toContain('opening.add(srv.id)')
    expect(between('const openServer = async (srv: Server) => {', 'const toServerList')).toContain('finally { opening.delete(srv.id) }')
    expect(follow()).toContain('serverToFollow(servers.value, activeServer.value, failedOpen, id => opening.has(id))')
    expect(follow()).not.toContain('openFriends')
    expect(follow()).not.toContain('openConversation')
  })

  it('is not set off by the view itself, which changes while a notification opens', () => {
    expect(app).not.toMatch(/watch\(view[,)][^\n]*followTab/)
  })

  it('waits for the pop to end, and a new push takes the wait back', () => {
    expect(app).toContain('const pop = createPopWait(followTab, POP_MS)')
    // At once: whatever else hears of the same change must find the wait running.
    expect(app).toContain("watch(() => mobileNav.onConversation.value, pop.changed, { flush: 'sync' })")
    expect(app).toContain('onBeforeUnmount(pop.stop)')
    // A server removed from under the leaving screen waits for it too.
    expect(between('watch([() => !!activeServer.value, () => servers.value.length]', '\n})')).toContain('if (pop.leaving()) return')
  })

  it('is in order before something is opened from a list the view has not caught up with', () => {
    expect(between('const selectChannel = ', '\n}')).toContain("if (isMobile.value) view.value = 'server'\n")
    expect(between('const joinVoiceChannel = ', '\n}')).toContain("if (isMobile.value && ch.serverId === activeServerId.value) view.value = 'server'")
  })

  it('takes the tab from the view when a window is made narrow', () => {
    const narrow = between('watch(isMobile, phone => {', '\n})')
    expect(narrow).toContain('mobileNav.setHome(tabForView(view.value))')
    expect(narrow).toContain('followTab()')
  })
})

describe('a server that goes away', () => {
  it('leaves a phone on Servers if it was on screen, and alone if not', () => {
    const leave = between('const leaveLostServer = ', '\n}')
    expect(leave).toContain("if (!isMobile.value) { openFriends(); return }\n  if (view.value !== 'server') return\n")
    // Looking at it: its channel is up, or its list is. Under the other tabs the view lets go quietly.
    expect(leave).toContain("if (mobileNav.onConversation.value || mobileNav.tab.value === 'servers') showTab('servers', false)\n  else view.value = 'friends'")
    for (const [start, end] of [['const doLeaveServer = ', 'const doDeleteServer'], ["socketOn('onServerDeleted'", '})'], ["socketOn('onServerMemberLeft'", 'const openDM = ']]) {
      expect(between(start, end)).toContain('leaveLostServer()')
    }
  })

  it('has another under the list at once, without reading it behind a message', () => {
    const gone = between('watch([() => !!activeServer.value, () => servers.value.length]', '\n})')
    expect(gone).toContain("if (!isMobile.value || mobileNav.tab.value !== 'servers' || activeServer.value) return")
    expect(gone).toContain('if (!mobileNav.onConversation.value) followTab()')
    expect(gone).toContain("else if (first && view.value !== 'server') void enterServer(first.id)")
  })

  it('keeps the tab for a message a server opens by itself', () => {
    const open = between('const openNotices = (sid: string): void => {', '\n}')
    expect(open).toContain('mobileNav.openConversation()')
    expect(between('const syncNotices = ', 'watch(socketConnected')).not.toMatch(/showTab|setHome|selectTab/)
  })

  it('stays on the phone\'s Servers tab when it cannot be opened, with nothing pushed', () => {
    const open = between('const openServer = async ', '\nconst onServerCreated')
    expect(open).toContain('if (!isMobile.value) {\n      activeChannelId.value = null\n      openFriends()\n      return\n    }')
    // A phone pops only what this open still has on screen.
    expect(open).toContain('const left = afterFailedOpen({ failed: srv.id, selected: activeServerId.value, view: view.value })')
    expect(open).toContain('if (left.clear) activeChannelId.value = null\n    if (left.pop) mobileNav.backToList()\n    return\n')
    expect(between('const openConversationRef = ', 'const markConversationRead')).toContain('if (isMobile.value && !channelsByServer.value[home.srv.id]) return false')
  })
})

describe('what ends on the list of a server', () => {
  it('goes there before the server is opened, so nothing is read on the way', () => {
    expect(between('const toServerList = ', '\n}')).toContain("if (!isMobile.value) return\n  mobileNav.setHome('servers')\n  mobileNav.backToList()")
    const made = between('const onServerCreated = async ', '\n}')
    expect(made.indexOf('toServerList()')).toBeGreaterThan(-1)
    expect(made.indexOf('toServerList()')).toBeLessThan(made.indexOf("view.value = 'server'"))
    const found = between('const joinFromDiscover = ', '\n}')
    expect(found).toContain('toServerList()\n      await openServer(joined)')
  })
})

describe('what a list that is up leaves behind', () => {
  it('parks the view on Friends when there is no server to open', () => {
    expect(between('const followTab = (asked = false): void => {', '\n}')).toContain("else if (to === 'server' && noServers.value) { view.value = 'friends'; activeDM.value = null }")
  })

  it('fills no chat row: none is open while the list is up', () => {
    expect(app).toContain("activeId: !mobileNav.onConversation.value ? null\n      : view.value === 'dm'")
  })
})

describe('a list of servers that did not come', () => {
  it('is said on Servers and Voice, with a way to try again', () => {
    expect(app).toContain('const serversLost = computed(() => serversFailed.value && servers.value.length === 0)')
    for (const name of ['PhoneNoServers', 'PhoneVoiceTab']) {
      const tag = template.match(new RegExp(`<${name}\\b[\\s\\S]*?/>`))![0]
      expect(tag).toContain(':failed="serversLost" :retrying="retryingServers" @retry="retryServers"')
    }
  })

  it('is asked for the same way at the start and on another try, one at a time', () => {
    const load = between('const loadRail = ', '\nconst retryServers')
    expect(load).toContain('serversLoaded.value = true')
    expect(load).toContain('serversFailed.value = true')
    const retry = between('const retryServers = async ', '\n}')
    expect(retry).toContain('if (retryingServers.value) return')
    expect(retry).toContain('await loadRail()\n  if (unmounted) return')
    // Before the list is in place: the Voice tab's patience may have run out on the failure.
    expect(load).toContain('if (serversFailed.value) names.again(voiceUp.value)\n    serversLoaded.value = true')
    expect(app).toContain('\n  void loadRail()\n')
  })
})

describe('a call put away over a list', () => {
  it('leaves that list its view, when the screen is minimised and when the call ends', () => {
    expect(between('const onCallMinimize = ', '\n}')).toContain('followTab()')
    expect(between('watch(callSurfaceUp, (up, was) =>', '\n})')).toContain('if (!up && !stageComing.value) followTab()')
  })
})

describe('Watch on the card of the call you are in', () => {
  it('ends a join that is waiting, as Return does', () => {
    const watch = between('const onLiveWatch = () => {', '\n}')
    expect(watch).toContain('if (voice.connected && voice.activeConvId === t.channelId) { joins.drop(); void goToStream(t.channelId, t.o.id); return }')
    expect(between('const goToStream = async ', '\n}')).not.toContain('joins.drop')
  })
})

describe('what a server holds off', () => {
  it('reaches the You tab from the restriction in force in your call', () => {
    expect(app).toContain('serverBlocks(holdsCall(voice), voiceRestrictionOf(myVoiceServerId.value ?? \'\', authUser.value?.id ?? \'\'))')
    expect(template.match(/<PhoneYouTab\b[\s\S]*?\/>/)![0]).toContain(':server-muted="heldOff.mic" :server-deafened="heldOff.sound"')
    // A rejoin is still the call: the hold is in force through it.
    expect(app).toContain('const heldOff = computed(() => serverBlocks(holdsCall(voice), ')
  })
})
