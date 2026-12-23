import { describe, it, expect } from 'vitest'
import { onSelfRemoved, BAN_DELETE_OPTIONS } from '../selfRemoval'

const none = { removeServer: false, openFriends: false, leaveVoice: false }

describe('onSelfRemoved', () => {
  it('does nothing when someone else was removed', () => {
    expect(onSelfRemoved({ serverId: 's1', userId: 'other' },
      { myId: 'me', viewingServerId: 's1', callServerId: 's1' })).toEqual(none)
  })

  it('drops the server, goes to Friends and leaves voice when I was viewing it and in its call', () => {
    expect(onSelfRemoved({ serverId: 's1', userId: 'me' },
      { myId: 'me', viewingServerId: 's1', callServerId: 's1' }))
      .toEqual({ removeServer: true, openFriends: true, leaveVoice: true })
  })

  it('only drops the server when I was elsewhere', () => {
    expect(onSelfRemoved({ serverId: 's1', userId: 'me' },
      { myId: 'me', viewingServerId: 's2', callServerId: 's3' }))
      .toEqual({ ...none, removeServer: true })
  })

  it('leaves a call in that server even when I was looking at another view', () => {
    expect(onSelfRemoved({ serverId: 's1', userId: 'me' },
      { myId: 'me', viewingServerId: null, callServerId: 's1' }))
      .toEqual({ removeServer: true, openFriends: false, leaveVoice: true })
  })

  it('treats a signed-out client (no id) as nobody removed', () => {
    expect(onSelfRemoved({ serverId: 's1', userId: '' },
      { myId: '', viewingServerId: 's1', callServerId: null })).toEqual(none)
  })
})

describe('BAN_DELETE_OPTIONS', () => {
  it('lists the seven server-accepted windows in order, default first', () => {
    expect(BAN_DELETE_OPTIONS.map(o => o.seconds))
      .toEqual([0, 3600, 21600, 43200, 86400, 259200, 604800])
    expect(BAN_DELETE_OPTIONS[0].label).toBe("Don't delete any")
    expect(BAN_DELETE_OPTIONS[6].label).toBe('Previous 7 days')
  })
})
