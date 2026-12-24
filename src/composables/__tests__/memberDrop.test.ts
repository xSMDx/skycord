import { describe, it, expect } from 'vitest'
import { MEMBER_DRAG_TYPE, memberDropTarget, memberDragIsStale, canMoveInto } from '../memberDrop'

const from = { fromChannelId: 'a' }
const member = [MEMBER_DRAG_TYPE]

describe('canMoveInto', () => {
  const holding = (...held: string[]) => (perm: string) => held.includes(perm)
  it('takes Connect and Move Members there', () => {
    expect(canMoveInto({}, holding('Connect', 'MoveMembers'))).toBe(true)
    expect(canMoveInto({}, holding('Connect'))).toBe(false)
    expect(canMoveInto({}, holding('MoveMembers'))).toBe(false)
  })
  it('is never a locked channel', () => {
    expect(canMoveInto({ locked: true }, holding('Connect', 'MoveMembers'))).toBe(false)
  })
})

describe('memberDragIsStale', () => {
  const from = { fromChannelId: 'a' }
  // A dragged row can vanish mid-drag, and then no dragend ever arrives.
  it('is, when another kind of drag turns up while a person is still noted', () => {
    expect(memberDragIsStale(['text/plain'], from)).toBe(true)
  })
  it('is not during the drag of a person, or with nobody noted', () => {
    expect(memberDragIsStale([MEMBER_DRAG_TYPE], from)).toBe(false)
    expect(memberDragIsStale(['text/plain'], null)).toBe(false)
  })
})

describe('memberDropTarget', () => {
  it('a member drag onto another voice channel returns that channel', () => {
    expect(memberDropTarget(member, { channelId: 'b', type: 'voice' }, from)).toBe('b')
  })
  it('onto its own channel returns null', () => {
    expect(memberDropTarget(member, { channelId: 'a', type: 'voice' }, from)).toBeNull()
  })
  it('onto a text channel returns null', () => {
    expect(memberDropTarget(member, { channelId: 'b', type: 'text' }, from)).toBeNull()
  })
  it('a channel drag (no MEMBER_DRAG_TYPE) returns null', () => {
    expect(memberDropTarget(['text/plain'], { channelId: 'b', type: 'voice' }, from)).toBeNull()
    expect(memberDropTarget(['text/plain'], { channelId: 'b', type: 'voice' }, null)).toBeNull()
  })
  it('the type without a tracked drag returns null', () => {
    expect(memberDropTarget(member, { channelId: 'b', type: 'voice' }, null)).toBeNull()
  })
})
