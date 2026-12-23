import { describe, it, expect } from 'vitest'
import chatApp from '../ChatApp.vue?raw'
import noticeView from '@/components/chat/ServerNoticeView.vue?raw'
import kickModal from '@/components/modals/KickMemberModal.vue?raw'
import banModal from '@/components/modals/BanMemberModal.vue?raw'
import bansPage from '@/components/settings/server/BansPage.vue?raw'
import serverSettings from '@/components/modals/ServerSettingsModal.vue?raw'
import modalBase from '@/components/modals/ModalBase.vue?raw'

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
    expect(on).toMatch(/removalTold\.add[\s\S]*if \(!receiveNotice\(n\)\) return[\s\S]*unhideConv\(noticeConvId\(n\.serverId\)\)[\s\S]*consider\(\{/)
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
  it('moves you only when that server was on screen: not out of a DM you were writing in', () => {
    expect(left).toContain("viewingServerId: view.value === 'server' ? activeServerId.value : null")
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
    // Read on your phone, or followed by an unban: still off your list.
    expect(sync).toContain('const doubtful = noticeThreads.value.filter(t => servers.value.some(s => s.id === t.serverId))')
    expect(sync).toMatch(/const asked = noticeAccount\(\)[\s\S]*await api\.getServerNotices\(\)\)\.notices, asked\)\) return/)
    expect(app).toMatch(/watch\(socketConnected, on => \{ if \(on\) void syncNotices\(\)/)
  })
})

describe('its place in the app', () => {
  it('is counted wherever a DM is: the rail, the phone\'s back arrow and the tray', () => {
    expect(between('const homeUnreadView', '\n\n')).toBeTruthy()
    expect(between('const otherUnread', '\n})')).toContain('noticeThreads.value')
    expect(between('setUnread(unreadCount(', '.length))')).toContain('noticeThreads.value')
  })
  it('is on the rail even when you had muted that server, whose own id is the mute key', () => {
    expect(app).toContain("{ kind: 'server' as const, id: c.id,")
  })
  it('is dismissed by closing it, so the next connect does not bring it back', () => {
    expect(app).toMatch(/label: 'Close', icon: X, onSelect: \(\) => \{ readNotices\(c\.thread\.serverId\); hideConv\(c\.id\) \}/)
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
  it('rest on Cancel, by the attribute ModalBase reads: its content does not exist yet when the dialog mounts', () => {
    for (const m of [kickModal, banModal]) {
      expect(m).toMatch(/<button autofocus class="(km|bm)-cancel"/)
      expect(m).not.toContain('onMounted')
    }
  })
  it('keep the keyboard while the request runs and after it fails, so Escape closes them and not Settings', () => {
    expect(kickModal).toContain('useBusyFocus(() => props.busy, confirmBtn)')
    expect(banModal).toContain('useBusyFocus(() => props.busy, confirmBtn)')
    expect(bansPage).toContain('useBusyFocus(() => revoking.value, revokeBtn)')
    for (const [m, c] of [[kickModal, 'confirmBtn'], [banModal, 'confirmBtn'], [bansPage, 'revokeBtn']] as const) expect(m).toContain(`<button ref="${c}"`)
  })
  it('give the keyboard back to Server Settings when the row that opened them is gone', () => {
    expect(serverSettings).toMatch(/class="sv"[^>]*role="dialog" aria-modal="true" aria-label="Server settings" tabindex="-1"/)
    expect(modalBase).toContain('under[under.length - 1]?.focus()')
  })
  it('scroll as one on a short screen, so the buttons can always be reached', () => {
    for (const [m, c] of [[kickModal, 'km-modal'], [banModal, 'bm-modal'], [bansPage, 'bn-dlg']] as const) {
      expect(m).toContain(`.${c} { min-height: 0; overflow-y: auto;`)
    }
  })
  it('stay open with what was typed when it did not work, and never linger unseen', () => {
    const run = between('const runMod', '\n}\n')
    expect(run).toMatch(/if \(modDismissed \|\| modAction\.value !== a\) \{[\s\S]*else modError\.value = said/)
    for (const m of [kickModal, banModal]) expect(m).toMatch(/v-if="error" class="(km|bm)-error" role="alert"/)
  })
  it('a ban stays open when the person leaves first; a kick has nothing left to do', () => {
    expect(between("socketOn('onServerMemberLeft'", '\n  })')).toContain("(m.kind === 'kick' && m.id === p.userId)")
  })
  it('hold the push-to-talk and shortcut keys off while one is open', () => {
    expect(app).toMatch(/!!confirmState\.value \|\| !!modAction\.value \|\| !!showUserProfile\.value/)
  })
  it('the Bans page gives every picture a size: without one an Avatar fills its row', () => {
    for (const tag of bansPage.match(/<Avatar[^>]*>/g) ?? []) expect(tag).toContain(':size=')
    expect(bansPage).toContain('<Avatar')
  })
})
