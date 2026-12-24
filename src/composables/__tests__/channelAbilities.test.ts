import { describe, it, expect } from 'vitest'
import { channelAbilities } from '../channelAbilities'
import type { PermissionName } from '../permissionMeta'

const holding = (...names: PermissionName[]) => (p: PermissionName) => names.includes(p)

describe('channelAbilities', () => {
  it('leaves a direct message or a group open, with nobody to moderate it', () => {
    expect(channelAbilities(null)).toEqual({
      send: true, attach: true, react: true, pin: true,
      deleteOthers: false, slowmodeExempt: false, readHistory: true,
    })
  })

  it('takes each thing from the permission the server checks for it', () => {
    expect(channelAbilities(holding())).toEqual({
      send: false, attach: false, react: false, pin: false,
      deleteOthers: false, slowmodeExempt: false, readHistory: false,
    })
    expect(channelAbilities(holding('ManageMessages'))).toMatchObject({
      pin: true, deleteOthers: true, slowmodeExempt: true, send: false,
    })
    expect(channelAbilities(holding('SendMessages', 'AddReactions', 'ReadMessageHistory'))).toMatchObject({
      send: true, react: true, readHistory: true, attach: false, pin: false,
    })
  })

  it('attaches only where it may also send', () => {
    expect(channelAbilities(holding('AttachFiles')).attach).toBe(false)
    expect(channelAbilities(holding('AttachFiles', 'SendMessages')).attach).toBe(true)
  })
})
