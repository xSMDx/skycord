/**
 * The menu on a message. A row the server would refuse is left out rather than
 * offered and then refused; the server still checks every one of them.
 */
import { Smile, CornerUpLeft, GitBranch, Pencil, Copy, Pin, Trash2, ImageOff } from 'lucide-vue-next'
import type { MenuItem } from '../useContextMenu'
import type { ChannelAbilities } from '../channelAbilities'

export interface MessageMenuState {
  isOwn: boolean
  hasReplyChain: boolean
  pinned: boolean
  /** How many link previews the message carries. */
  previews: number
  can: ChannelAbilities
}

export interface MessageMenuHandlers {
  addReaction: () => void
  reply: () => void
  replyChain: () => void
  edit: () => void
  copyText: () => void
  pin: () => void
  copyId: () => void
  remove: () => void
  removePreviews: () => void
}

export const buildMessageMenu = (s: MessageMenuState, h: MessageMenuHandlers): MenuItem[] => {
  const act: MenuItem[] = [
    ...(s.can.react ? [{ label: 'Add Reaction', icon: Smile, onSelect: h.addReaction }] : []),
    ...(s.can.send ? [{ label: 'Reply', icon: CornerUpLeft, onSelect: h.reply }] : []),
    ...(s.hasReplyChain ? [{ label: 'View Reply Chain', icon: GitBranch, onSelect: h.replyChain }] : []),
    ...(s.isOwn && s.can.send ? [{ label: 'Edit Message', icon: Pencil, onSelect: h.edit }] : []),
  ]
  const read: MenuItem[] = [
    { label: 'Copy Text', icon: Copy, onSelect: h.copyText },
    ...(s.can.pin ? [{ label: s.pinned ? 'Unpin Message' : 'Pin Message', icon: Pin, onSelect: h.pin }] : []),
    { label: 'Copy Message ID', icon: Copy, onSelect: h.copyId },
  ]
  const remove: MenuItem[] = s.isOwn || s.can.deleteOthers
    ? [
        { sep: true },
        ...(s.previews
          ? [{ label: s.previews > 1 ? 'Remove previews' : 'Remove preview', icon: ImageOff, onSelect: h.removePreviews }]
          : []),
        { label: 'Delete Message', icon: Trash2, danger: true, onSelect: h.remove },
      ]
    : []
  return [...act, ...(act.length ? [{ sep: true } as MenuItem] : []), ...read, ...remove]
}
