import { describe, it, expect, vi } from 'vitest'
import { voiceOccupantMenu, type VoiceOccupantHandlers, type VoiceOccupantState } from '../voiceOccupantMenu'
import { isAction, isSeparator, type MenuItem } from '../../useContextMenu'

const u = { id: 'u2', displayName: 'Bob' }
const state = (over: Partial<VoiceOccupantState> = {}): VoiceOccupantState =>
  ({ channelId: 'c1', volume: 100, muted: false, videoOff: false, ...over })
const handlers = (): VoiceOccupantHandlers => ({
  openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), inviteToServer: vi.fn(),
  copy: vi.fn(), setUserVolume: vi.fn(), setStreamVolume: vi.fn(), toggleUserMute: vi.fn(),
  toggleUserVideo: vi.fn(), joinStream: vi.fn(), leaveStream: vi.fn(), toggleMute: vi.fn(),
  toggleDeafen: vi.fn(), openVoiceSettings: vi.fn(),
  kick: vi.fn(), ban: vi.fn(),
})
const rows = (i: MenuItem[]) => i.map(x => (isSeparator(x) ? '—' : isAction(x) ? x.label : '(other)'))
const find = (i: MenuItem[], label: string) => i.find(x => isAction(x) && x.label === label) as any

describe('voiceOccupantMenu kick and ban rows', () => {
  it('shows red Kick ${name} and Ban ${name} in the moderation block when allowed', () => {
    const h = handlers()
    const items = voiceOccupantMenu(u, state({ canKick: true, canBan: true }), h)
    expect(rows(items)).toEqual([
      'Profile', 'Message', 'Start a Call', '—', 'Kick Bob', 'Ban Bob',
      '—', 'Invite to Server', '—', 'Copy User ID', 'Copy Channel ID',
    ])
    expect(find(items, 'Kick Bob').danger).toBe(true)
    expect(find(items, 'Ban Bob').danger).toBe(true)
    find(items, 'Kick Bob').onSelect(); find(items, 'Ban Bob').onSelect()
    expect(h.kick).toHaveBeenCalledWith(u)
    expect(h.ban).toHaveBeenCalledWith(u)
  })

  it('sits below Disconnect, the last reversible-or-not voice row', () => {
    const h = { ...handlers(), disconnectFromVoice: vi.fn() }
    const r = rows(voiceOccupantMenu(u, state({ canDisconnect: true, canKick: true, canBan: true }), h))
    expect(r.indexOf('Disconnect')).toBeLessThan(r.indexOf('Kick Bob'))
    expect(r.indexOf('Kick Bob')).toBeLessThan(r.indexOf('Ban Bob'))
  })

  it('hides them when not allowed or when the state does not say', () => {
    const r1 = rows(voiceOccupantMenu(u, state({ canKick: false, canBan: false }), handlers()))
    const r2 = rows(voiceOccupantMenu(u, state(), handlers()))
    for (const r of [r1, r2]) {
      expect(r).not.toContain('Kick Bob')
      expect(r).not.toContain('Ban Bob')
    }
  })

  it('hides them when the handlers are missing', () => {
    const h = handlers(); delete h.kick; delete h.ban
    const r = rows(voiceOccupantMenu(u, state({ canKick: true, canBan: true }), h))
    expect(r).not.toContain('Kick Bob')
    expect(r).not.toContain('Ban Bob')
  })

  // The self row is a different builder (voiceSelfMenu) that has no moderation rows at all.
  it('never shows them on yourself: voiceSelfMenu has no kick or ban', async () => {
    const { voiceSelfMenu } = await import('../voiceOccupantMenu')
    const r = rows(voiceSelfMenu(u, { channelId: 'c1', selfMuted: false, selfDeafened: false }, handlers()))
    expect(r.join('|')).not.toMatch(/Kick|Ban/)
  })
})
