/**
 * What the person may do in the conversation on screen, one answer per thing
 * the server checks. It greys out what would be refused; the server still
 * refuses it for itself.
 */
import type { PermissionName } from './permissionMeta'

export interface ChannelAbilities {
  /** Send, reply, and change your own messages. */
  send: boolean
  attach: boolean
  /** Start a new reaction. Joining one that is there is open to anyone. */
  react: boolean
  pin: boolean
  /** Delete other people's messages. Your own you can always delete. */
  deleteOthers: boolean
  slowmodeExempt: boolean
  readHistory: boolean
}

/** `can` is null in a direct message or a group, which have no roles. */
export const channelAbilities = (can: ((p: PermissionName) => boolean) | null): ChannelAbilities => {
  if (!can) {
    return {
      send: true, attach: true, react: true, pin: true,
      deleteOthers: false, slowmodeExempt: false, readHistory: true,
    }
  }
  const send = can('SendMessages'), moderate = can('ManageMessages')
  return {
    send,
    attach: send && can('AttachFiles'),
    react: can('AddReactions'),
    pin: moderate,
    deleteOthers: moderate,
    slowmodeExempt: moderate,
    readHistory: can('ReadMessageHistory'),
  }
}
