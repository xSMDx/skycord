import { describe, it, expect } from 'vitest'
import chatApp from '../ChatApp.vue?raw'
import noticeView from '@/components/chat/ServerNoticeView.vue?raw'
import kickModal from '@/components/modals/KickMemberModal.vue?raw'
import banModal from '@/components/modals/BanMemberModal.vue?raw'
import bansPage from '@/components/settings/server/BansPage.vue?raw'

/**
 * A server's own messages (kicked, banned, a ban lifted) and the dialogs that
 * cause them, read from source: ChatApp cannot be mounted under the node test
 * runner. The words, the grouping and the cues are tested where they live
 * (serverNotices.test.ts, notifyRules.test.ts); this pins the wiring.
 */
const app = chatApp.replace(/\r\n/g, '\n')
const between = (from: string, to: string) => {
  const i = app.indexOf(from)
  expect(i, from).toBeGreaterThan(-1)
  const j = app.indexOf(to, i + from.length)
  expect(j, to).toBeGreaterThan(-1)
  return app.slice(i, j)
}

describe('when a server tells you something', () => {
  const on = between("socketOn('onServerNotice'", '\n  })')
  it('takes it once, brings a closed conversation back, and lets the shared rules decide the rest', () => {
    expect(on).toMatch(/if \(!receiveNotice\(n\)\) return[\s\S]*unhideConv\(noticeConvId\(n\.serverId\)\)[\s\S]*consider\(\{/)
    expect(on).toContain("good: n.kind === 'unban'")
  })
  it('counts as read only when you are really looking at it', () => {
    expect(on).toMatch(/if \(appFocused\.value && view\.value === 'notices' && noticeServerId\.value === n\.serverId\) readNotices/)
    expect(between('const openNotices', '\n}')).toMatch(/if \(appFocused\.value\) readNotices\(sid\)/)
  })
})

describe('when the server is gone from your list', () => {
  const left = between("socketOn('onServerMemberLeft'", '\n  })')
  it('lands on the message instead of Friends, and lets its sound replace the call\'s', () => {
    expect(left).toContain('void (told ? leaveQuietly() : vLeave())')
    expect(left).toContain('if (told) openNotices(p.serverId); else openFriends()')
  })
  it('goes by the message that came just before it, not by any unread one: that may be about a kick you came back from', () => {
    expect(left).toContain('const told = removalTold.delete(p.serverId)')
    expect(between("socketOn('onServerNotice'", '\n  })')).toContain("if (n.kind !== 'unban') removalTold.add(n.serverId)")
    expect(between('const syncNotices', '\n}')).toContain('removalTold.clear()')
  })
  it('closes that server\'s settings', () => {
    expect(left).toContain('if (serverSettingsFor.value === p.serverId) serverSettingsFor.value = null')
  })
  it('does not also say you were disconnected from voice', () => {
    expect(between("socketOn('onVoiceDisconnected'", '\n  })')).toContain('if (!servers.value.some(s => s.id === p.serverId)) return')
  })
  it('catches up on a kick that came while the connection was down', () => {
    const sync = between('const syncNotices', '\n}')
    expect(sync).toContain('api.getMyServers()')
    expect(sync).toMatch(/if \(mine\.has\(t\.serverId\)\) continue/)
    expect(app).toMatch(/watch\(socketConnected, on => \{ if \(on\) void syncNotices\(\)/)
  })
})

describe('its place in the app', () => {
  it('is counted wherever a DM is: the rail, the phone\'s back arrow and the tray', () => {
    expect(between('const homeUnreadView', '\n\n')).toBeTruthy()
    expect(between('const otherUnread', '\n})')).toContain('noticeThreads.value')
    expect(between('setUnread(unreadCount(', '.length))')).toContain('noticeThreads.value')
  })
  it('is forgotten on sign-out', () => {
    expect(app).toMatch(/resetServers\(\)\n  resetNotices\(\)/)
  })
  it('opens from a notification by the notice\'s id', () => {
    expect(app).toMatch(/const fromServer = serverOfNotice\(a\.notice\.id\)/)
  })
  it('has no message box, and says why', () => {
    expect(noticeView).toContain("Automatic message. You can't reply.")
    expect(noticeView).not.toMatch(/<textarea|<input|contenteditable/)
  })
})

describe('the Kick and Ban dialogs', () => {
  it('sit above Server Settings, where the Members page opens them', () => {
    for (const m of [kickModal, banModal]) expect(m).toMatch(/<ModalBase width="440px" :z="1100"/)
  })
  it('say the person will be told, by whom and why, before anything is written', () => {
    for (const m of [kickModal, banModal]) {
      expect(m).toContain('They get a message from {{ serverName }} with your name and this reason.')
      expect(m).toContain(':maxlength="BAN_REASON_MAX"')
    }
  })
  it('hold the push-to-talk and shortcut keys off while one is open', () => {
    expect(app).toMatch(/!!confirmState\.value \|\| !!modAction\.value \|\| !!showUserProfile\.value/)
  })
  it('the Bans page gives every picture a size: without one an Avatar fills its row', () => {
    for (const tag of bansPage.match(/<Avatar[^>]*>/g) ?? []) expect(tag).toContain(':size=')
    expect(bansPage).toContain('<Avatar')
  })
})
