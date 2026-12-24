import { describe, it, expect } from 'vitest'
import { followMove } from '../voiceMoveFollow'

const p = { userId: 'me', fromChannelId: 'a', toChannelId: 'b' }

describe('followMove', () => {
  it('switches only when it is me and I am in the channel I was moved from', () => {
    expect(followMove(p, { myId: 'me', inChannelId: 'a' })).toEqual({ switchTo: 'b' })
    expect(followMove({ ...p, userId: 'other' }, { myId: 'me', inChannelId: 'a' })).toEqual({ switchTo: null })
    expect(followMove(p, { myId: 'me', inChannelId: 'c' })).toEqual({ switchTo: null })
    expect(followMove(p, { myId: 'me', inChannelId: null })).toEqual({ switchTo: null })
  })
  it('does nothing for a move to the same channel', () => {
    expect(followMove({ ...p, toChannelId: 'a' }, { myId: 'me', inChannelId: 'a' })).toEqual({ switchTo: null })
  })
})
