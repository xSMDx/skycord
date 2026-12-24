import { describe, it, expect, vi } from 'vitest'
import { voiceOccupantMenu, type VoiceOccupantHandlers } from '../voiceOccupantMenu'
import { isSeparator, isAction, hasSubmenu, type MenuItem } from '../../useContextMenu'

const who = { id: 'u2', displayName: 'Robin', avatar: '' }
const rows = (i: MenuItem[]) =>
  i.map(x => (isSeparator(x) ? '—' : isAction(x) ? x.label : '(other)'))

const handlers = (): VoiceOccupantHandlers => ({
  openProfile: vi.fn(), openDM: vi.fn(), startCall: vi.fn(), inviteToServer: vi.fn(), copy: vi.fn(),
  setUserVolume: vi.fn(), setStreamVolume: vi.fn(), toggleUserMute: vi.fn(), toggleUserVideo: vi.fn(),
  joinStream: vi.fn(), leaveStream: vi.fn(),
  toggleMute: vi.fn(), toggleDeafen: vi.fn(), openVoiceSettings: vi.fn(),
  setServerMute: vi.fn(), setServerDeafen: vi.fn(), disconnectFromVoice: vi.fn(), move: vi.fn(),
})
const state = {
  channelId: 'vc1', volume: 100, muted: false, videoOff: false,
  canServerMute: true, canServerDeafen: true, canDisconnect: true, canMove: true,
  moveTargets: [{ id: 'vc0', name: 'Lobby' }, { id: 'vc1', name: 'Current' }, { id: 'vc2', name: 'Games' }],
}

describe('voiceOccupantMenu Move To', () => {
  it('Move To appears between Server Deafen and Disconnect when canMove', () => {
    const r = rows(voiceOccupantMenu(who, state, handlers()))
    const at = (l: string) => r.indexOf(l)
    expect(at('Move To')).toBe(at('Server Deafen') + 1)
    expect(at('Disconnect')).toBe(at('Move To') + 1)
  })
  it('lists moveTargets in order and leaves out the current channel', () => {
    const h = handlers()
    const move = voiceOccupantMenu(who, state, h).find(x => isAction(x) && x.label === 'Move To')!
    expect(hasSubmenu(move as any)).toBe(true)
    const sub = (move as any).submenu as MenuItem[]
    expect(rows(sub)).toEqual(['Lobby', 'Games'])
    void (sub[1] as any).onSelect()
    expect(h.move).toHaveBeenCalledWith(who, 'vc2')
  })
  it('hidden without canMove', () => {
    expect(rows(voiceOccupantMenu(who, { ...state, canMove: false }, handlers()))).not.toContain('Move To')
  })
  it('hidden when there is nowhere to move them', () => {
    const only = { ...state, moveTargets: [{ id: 'vc1', name: 'Current' }] }
    expect(rows(voiceOccupantMenu(who, only, handlers()))).not.toContain('Move To')
  })
})
