import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * The phone's Voice and You tabs, the sheet of a room and "Join with an invite"
 * in the running app. What they list and how servers are loaded for them is
 * tested with them (phoneTabs, roomNames, inviteCode); read from the source
 * here, like the other ChatApp tests, is the wiring.
 */
const app = source.replace(/\r\n/g, '\n')
const between = (start: string, end: string): string => {
  const from = app.indexOf(start)
  const to = app.indexOf(end, from + start.length)
  if (from === -1 || to === -1) throw new Error(`not in ChatApp.vue: ${start} … ${end}`)
  return app.slice(from, to)
}
const count = (text: string, part: string): number => text.split(part).length - 1
const template = app.slice(app.indexOf('\n<template>'), app.indexOf('\n<style'))
const tag = (name: string): string => {
  const found = template.match(new RegExp(`<${name}\\b[\\s\\S]*?/>`, 'g'))
  expect(found, name).toHaveLength(1)
  return found![0]
}

describe('the screens behind Voice and You', () => {
  it('tell Voice when it is away, so that it sorts anew each time it is opened', () => {
    expect(tag('PhoneVoiceTab')).toContain(':away="!voiceUp"')
    expect(template).toContain('<aside v-if="isMobile && mobileNav.tab.value === \'you\'"')
    expect(template).not.toContain('<PhoneTabHead')
  })

  it('gives Voice the rooms, the wait, the room you are in and your id', () => {
    const t = tag('PhoneVoiceTab')
    for (const p of [':rooms="voiceRows"', ':loading="voiceLoading"', ':live-id="liveRoomId"', ':self-id="authUser?.id || \'\'"',
      '@join="joinFromVoice"', '@people="sheetId = $event"', '@return="returnFromVoice"', '@invite="showJoinInvite = true"']) expect(t).toContain(p)
  })

  it('takes the people of a room from the resolved occupants, never the speaking ones', () => {
    const rows = between('const rooms = (): VoiceRoomRow[] => voiceRooms', '\n})')
    expect(rows).toContain('voiceRooms(')
    expect(rows).toContain("voiceRoomOccupants.value[voiceRoomName('channel', id, authUser.value?.id || '')]")
    expect(rows).not.toContain('voiceOccupants(')
  })

  it('wires You to the same switches as the call’s buttons', () => {
    const t = tag('PhoneYouTab')
    for (const p of [':mic-on="!micOff"', ':sound-on="!deafOff"', ':status="chosenStatus"', ':music="musicAvailable"',
      '@profile="toggleSelfPopout($event)"', '@mic="onToggleMute"', '@sound="onToggleDeafen"',
      '@settings="openSettings(\'account\')"', '@music="musicModal = true"']) expect(t).toContain(p)
  })

  it('has no user panel on a phone', () => {
    expect(count(template, '<div class="user-panel" v-if="!isMobile">')).toBe(2)
    expect(count(template, 'class="user-panel"')).toBe(2)
  })
})

describe('the servers loaded for their names', () => {
  it('waits for the list of servers, and stops at sign-out', () => {
    expect(app).toContain('const roomServers = () => serversLoaded.value ? servers.value.map(s => s.id) : null')
    // With no room drawn it is loading for as long as anything is on its way, also past the patience.
    expect(app).toContain("const voiceLoading = computed(() => retryingServers.value || names.waiting(roomServers())\n  || (!voiceRows.value.length && names.answer(roomServers()) === 'loading'))")
    expect(app).toContain("const roomsFailed = computed(() => !voiceRows.value.length && serversLoaded.value && names.answer(roomServers()) === 'failed')")
    expect(app).toContain('const retryRooms = () => names.retry(servers.value.map(s => s.id))')
    // The connection coming back asks again, by the hook that catches up unread.
    expect(between('const connectCatchUp = createConnectCatchUp(', '\n})')).toContain('if (voiceUp.value) retryRooms()')
    for (const p of [':rooms-failed="roomsFailed"', ':rooms-retrying="names.retrying()"', '@retry-rooms="retryRooms"']) expect(app).toContain(p)
    expect(app).toContain('\nonBeforeUnmount(() => names.stop())\n')
  })

  it('loads members too where somebody is in a room and the tab is up, so faces have names', () => {
    const made = between('const names = createRoomNames(', '\n})')
    expect(made).toContain('loadServerDetail(sid)')
    expect(made).toContain('loadServerMembers(sid)')
  })

  it('loads for the badge only servers that hold a room without a name', () => {
    expect(app).toContain('r.channelName === null')
  })
})

describe('joining from Voice', () => {
  it('goes the way the music library goes, by one function', () => {
    const room = between('const joinRoom = async ', '\n}')
    expect(room).toContain('await whileStageComes(async () => {\n        await openServer(srv)\n        if (unmounted || !stillWanted()) return\n        // Looked up again: deleted or locked during the wait means no join.\n        const now = joinable(find(), failedOpen === serverId)\n        if (now) joinVoiceChannel(now)\n      })')
    expect(between('const joinFromMusic = ', '\n}')).toContain('await joinRoom(serverId, channelId)')
    expect(between('const joinFromVoice = ', '\n}')).toContain('void joinRoom(room.serverId, channelId)')
  })

  it('returns to the call as the call bar does, pushing where there is no call screen', () => {
    const back = between('const returnFromVoice = ', '\n}')
    expect(back).toContain('if (noPushToTalkKey.value) { showPhoneCall(); return }')
    expect(back).toContain('returnToCall()\n  mobileNav.openConversation()')
  })

  it('lands on the tab the call was joined from when its screen goes, not on the text channel under it', () => {
    // Only with the call’s stage up: a channel opened meanwhile stays.
    expect(between('const backToVoice = ', '\n}')).toContain("if (isMobile.value && mobileNav.tab.value !== 'servers' && view.value === 'server' && viewedVoiceId.value) mobileNav.backToList()")
    expect(between('const onCallMinimize = ', '\n}')).toContain('backToVoice()\n  viewedVoiceId.value = null')
    // Not while another room is on its way: the old call is left first.
    expect(between('watch(callSurfaceUp, (up, was) =>', '\n})')).toContain('if (!up && !stageComing.value) backToVoice()')
  })
})

describe('a join that waits for its server', () => {
  const room = () => between('const joinRoom = async ', '\n}')
  const starts = (fn: string) => between(fn, '\n}').split('\n')[1]!.trim()

  it('takes a second tap on its room for nothing, and says which room it is', () => {
    expect(room()).toContain('if (joins.isWaiting(channelId)) return\n  const stillWanted = claimCall()\n  const done = joins.begin(channelId, stillWanted)')
    expect(room()).toContain('finally { done() }')
    expect(tag('PhoneVoiceTab')).toContain(':joining-id="joins.roomId.value"')
    expect(tag('PhoneRoomSheet')).toContain(':joining="sheetId !== null && sheetId === joins.roomId.value"')
  })

  it('looks the room up again, and knows a server that did not open', () => {
    const open = between('const openServer = async ', '\nconst ')
    expect(open).toContain('failedOpen = null')
    expect(open.indexOf('failedOpen = srv.id')).toBeGreaterThan(open.indexOf('catch (e)'))
    expect(open.indexOf('failedOpen = srv.id')).toBeLessThan(open.indexOf("showToast('Could not open that server')"))
  })

  it('stops saying so when another call takes over or the call is left', () => {
    expect(app).toContain('watch([() => voice.connectingConvId, () => voice.activeConvId], () => joins.check())')
  })

  it('is ended where a tap or a notification opens something', () => {
    for (const fn of ['const openDM = async ', 'const openGroup = async ', 'const openFriends = () ', 'const openDiscover = async ',
      'const pickServer = ', 'const backToCall = ', 'const backFromBar = '])
      expect(starts(fn), fn).toContain('joins.drop()')
    expect(between('const selectChannel = async ', '\n}')).toContain('showToast(NO_ACCESS); return }\n  joins.drop()')
    expect(between('const joinVoiceChannel = ', '\n}')).toContain('showToast(NO_ACCESS); return }\n  joins.drop()')
    expect(between('const openFromApp = async ', '\n}')).toContain('joins.drop()')
    expect(between('const openConversationRef = async ', '\n}')).toContain('if (unmounted) return false\n  joins.drop()')
    expect(between('const returnFromVoice = ', '\n}')).toContain('joins.drop()')
    expect(between('const showTab = ', '\n}')).toContain('if (t !== mobileNav.tab.value) joins.drop()')
    expect(count(template, 'pickServer(srv)')).toBe(3)
    expect(template).not.toContain('openServer(srv)')
    expect(count(template, '@return-to-call="backToCall"')).toBe(2)
    expect(template).toContain('@open="backFromBar"')
  })

  it('is ended before an invite takes its own claim, not after', () => {
    const invite = between('const handleServerJoined = async (', '\n}')
    expect(invite.indexOf('joins.drop()')).toBeGreaterThan(-1)
    expect(invite.indexOf('joins.drop()')).toBeLessThan(invite.indexOf('claimCall()'))
    // Not in onServerCreated: the invite runs it inside its own wait.
    expect(between('const onServerCreated = async ', '\n}')).not.toContain('joins.drop()')
    expect(tag('CreateServerModal')).toContain('@created="joins.drop(); onServerCreated($event)"')
  })

  it('is what an invite into a voice room is too, so that opening something ends it', () => {
    const invite = between('const handleServerJoined = async (', '\n}')
    expect(invite).toContain('const stillWanted = claimCall()\n  const done = joins.begin(channel.id, stillWanted)')
    expect(invite).toContain('  }).finally(done)')
  })

  it('is ended where a server’s notices are opened by hand or from a notification', () => {
    expect(starts('const openChat = ')).toContain('joins.drop()')
    expect(starts('const openHomeUnread = ')).toContain('joins.drop()')
    expect(starts('const joinFromDiscover = async ')).toContain('joins.drop()')
    expect(between('  go: async (p) => {', 'openFriends()')).toContain('joins.drop()')
    expect(between('const stopNotices = ', "mobileNav.openConversation('chats')")).toContain('joins.drop()\n      openNotices(fromServer)')
    expect(count(template, '="joins.drop(); openNotices(c.thread.serverId)"')).toBe(3)
    expect(count(template, '="openNotices(')).toBe(0)
  })

  it('is not ended when the server itself says to show its notices', () => {
    expect(between('const openNotices = (sid: string): void => {', '\n}')).not.toContain('joins.')
  })

  it('has no drop of its own in what the wait itself runs', () => {
    for (const [from, to] of [['const openServer = async ', '\nconst '], ['const followTab = ', '\n}'], ['const returnToCall = ', '\n}'], ['const showPhoneCall = ', '\n}'], ['const whileStageComes', '\n}'], ['const onServerCreated = async ', '\n}']])
      expect(between(from!, to!), from).not.toContain('joins.drop()')
  })
})

describe('the sheet of a room', () => {
  it('is mounted once, for the whole app', () => {
    const t = tag('PhoneRoomSheet')
    expect(t).not.toContain('v-if')
    for (const p of [':room="sheetRoom"', ':live="sheetId === liveRoomId"', '@close="sheetId = null"',
      '@join="joinFromVoice"', '@return="sheetId = null; returnFromVoice()"', '@person="openRoomPerson"']) expect(t).toContain(p)
  })

  it('forgets a room that is gone, and closes when something else comes up', () => {
    expect(app).toContain('watch(sheetRoom, room => { if (!room) sheetId.value = null })')
    expect(app).toContain('watch([() => mobileNav.tab.value, () => mobileNav.onConversation.value, isMobile], () => { sheetId.value = null })')
  })

  it('opens a person’s profile from something that stays on the screen', () => {
    const open = between('const openRoomPerson = ', '\n}')
    expect(open).toContain("querySelector<HTMLElement>('.tabs-dock')")
    expect(open).toContain("placement: 'above'")
    expect(open).toContain('serverId: room.serverId')
  })
})

describe('Join with an invite', () => {
  it('is offered with no servers and on an empty Voice, and hands the code to the invite card', () => {
    expect(template).toContain('<PhoneNoServers @create="showCreateServer = true" @explore="openDiscover" @join="showJoinInvite = true"')
    expect(tag('JoinInviteModal')).toContain('v-if="showJoinInvite"')
    expect(tag('JoinInviteModal')).toContain('@code="openInviteCode"')
    expect(between('const openInviteCode = ', '\n}')).toContain('showJoinInvite.value = false\n  joinPromptCode.value = code')
  })
})

describe('the channel rows of a phone', () => {
  it('are filled only while the channel is up', () => {
    expect(template).toContain('active: activeChannelId===ch.id && !voiceStageOpen && (!isMobile || mobileNav.onConversation.value),')
  })
})
