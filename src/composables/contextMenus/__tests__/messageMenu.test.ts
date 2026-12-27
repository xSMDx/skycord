import { describe, it, expect, vi } from 'vitest'
import { buildMessageMenu, type MessageMenuState } from '../messageMenu'
import { channelAbilities } from '../../channelAbilities'
import type { PermissionName } from '../../permissionMeta'

const handlers = () => ({
  addReaction: vi.fn(), reply: vi.fn(), replyChain: vi.fn(), edit: vi.fn(),
  copyText: vi.fn(), pin: vi.fn(), copyId: vi.fn(), remove: vi.fn(), removePreviews: vi.fn(),
})
const labels = (s: Partial<MessageMenuState>) =>
  buildMessageMenu(
    { isOwn: false, hasReplyChain: false, pinned: false, previews: 0, can: channelAbilities(null), ...s }, handlers(),
  ).flatMap(i => ('label' in i ? [i.label] : []))
const holding = (...names: PermissionName[]) => channelAbilities(p => names.includes(p))

describe('buildMessageMenu', () => {
  it('offers somebody else’s message in a direct message no delete', () => {
    expect(labels({})).toEqual(['Add Reaction', 'Reply', 'Copy Text', 'Pin Message', 'Copy Message ID'])
  })

  it('always lets you delete your own, and edit it where you may still send', () => {
    expect(labels({ isOwn: true })).toContain('Edit Message')
    const muted = labels({ isOwn: true, can: holding() })
    expect(muted).toContain('Delete Message')
    expect(muted).not.toContain('Edit Message')
  })

  it('leaves only copying to somebody who may do nothing in the channel', () => {
    expect(labels({ can: holding() })).toEqual(['Copy Text', 'Copy Message ID'])
  })

  it('gives a moderator pin and delete on anybody’s message', () => {
    expect(labels({ can: holding('ManageMessages') }))
      .toEqual(['Copy Text', 'Pin Message', 'Copy Message ID', 'Delete Message'])
  })

  it('keeps the reply chain, which only reads, and names an unpin', () => {
    const l = labels({ can: holding('ManageMessages'), hasReplyChain: true, pinned: true })
    expect(l).toContain('View Reply Chain')
    expect(l).toContain('Unpin Message')
  })

  it('never ends on a separator', () => {
    const items = buildMessageMenu(
      { isOwn: false, hasReplyChain: false, pinned: false, previews: 0, can: holding() }, handlers())
    expect('sep' in items[items.length - 1]).toBe(false)
    expect('sep' in items[0]).toBe(false)
  })

  it('offers to remove a preview just before the delete, and counts them', () => {
    expect(labels({ isOwn: true, previews: 1 }).slice(-2)).toEqual(['Remove preview', 'Delete Message'])
    expect(labels({ isOwn: true, previews: 3 }).slice(-2)).toEqual(['Remove previews', 'Delete Message'])
    expect(labels({ isOwn: true })).not.toContain('Remove preview')
  })

  it('offers that only to the author or somebody who may manage messages', () => {
    expect(labels({ previews: 1 })).not.toContain('Remove preview')
    expect(labels({ previews: 1, can: holding('ManageMessages') })).toContain('Remove preview')
  })
})
