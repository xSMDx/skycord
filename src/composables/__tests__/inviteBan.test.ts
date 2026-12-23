import { describe, it, expect } from 'vitest'
import { BANNED_TEXT, inviteBanView, isBannedError } from '../inviteBan'

describe('inviteBanView', () => {
  it('a preview with banned: true yields the label and no join action', () => {
    expect(inviteBanView({ banned: true })).toEqual({ banned: true, label: 'You are banned from this server', canJoin: false })
    expect(BANNED_TEXT).toBe('You are banned from this server')
  })

  it('a preview with banned: false keeps the join action', () => {
    expect(inviteBanView({ banned: false })).toEqual({ banned: false, label: null, canJoin: true })
  })

  it('a preview from a server that predates bans (no field) keeps the join action', () => {
    expect(inviteBanView({})).toEqual({ banned: false, label: null, canJoin: true })
  })
})

describe('isBannedError', () => {
  it('recognises the 403 a refused join answers with', () => {
    expect(isBannedError({ status: 403, message: 'You are banned from this server' })).toBe(true)
  })

  it('does not treat other refusals as a ban', () => {
    expect(isBannedError({ status: 403, message: 'Forbidden' })).toBe(false)
    expect(isBannedError({ status: 409, message: 'You are banned from this server' })).toBe(false)
    expect(isBannedError(new Error('network'))).toBe(false)
    expect(isBannedError(null)).toBe(false)
  })
})
