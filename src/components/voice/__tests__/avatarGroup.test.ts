import { describe, it, expect } from 'vitest'
import { faceLabel, visibleFaces, AVATAR_GROUP_MAX } from '../avatarGroup'

const o = (name: string, s: Partial<{ muted: boolean; deafened: boolean; sharing: boolean }> = {}) =>
  ({ id: name, name, muted: false, deafened: false, sharing: false, ...s })

describe('faceLabel', () => {
  it('is the name alone for someone just listening', () => {
    expect(faceLabel(o('mira'))).toBe('mira')
  })
  it('says deafened rather than muted, since deafened implies muted', () => {
    expect(faceLabel(o('tobi', { muted: true, deafened: true }))).toBe('tobi · Deafened')
    expect(faceLabel(o('tobi', { muted: true }))).toBe('tobi · Muted')
  })
  it('adds screen sharing after the audio state', () => {
    expect(faceLabel(o('ash', { muted: true, sharing: true }))).toBe('ash · Muted · Sharing their screen')
  })
})

describe('visibleFaces', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(n => o(n))
  it('shows everyone up to the cap', () => {
    expect(visibleFaces(list.slice(0, AVATAR_GROUP_MAX), AVATAR_GROUP_MAX)).toEqual({ shown: list.slice(0, AVATAR_GROUP_MAX), more: 0 })
  })
  it('folds the rest into a count, keeping one slot for it', () => {
    const r = visibleFaces(list, 5)
    expect(r.shown.map(x => x.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(r.more).toBe(3)
  })
})
