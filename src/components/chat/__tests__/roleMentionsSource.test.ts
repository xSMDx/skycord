import { describe, it, expect } from 'vitest'
import input from '../MessageInput.vue?raw'
import item from '../MessageItem.vue?raw'
import list from '../MessageList.vue?raw'
import chatApp from '@/views/ChatApp.vue?raw'
import { PERMISSION_META } from '@/composables/permissionMeta'

describe('@role mentions: composer', () => {
  it('takes a roles prop of name and colour', () => {
    expect(input).toMatch(/roles\?:\s*\{ name: string; color: string \| null \}\[\]/)
  })

  it('lists roles after the members, with the subtitle copy and a colour', () => {
    expect(input).toContain("key: `role:${r.name}`")
    expect(input).toContain("title: `@${r.name}`")
    expect(input).toContain('Notify everyone with this role')
    expect(input.indexOf('props.roles')).toBeGreaterThan(input.indexOf('props.members'))
  })

  it('heads the list "Members and roles" when a role row is shown', () => {
    expect(input).toMatch(/acItems\.value\.some\(i => i\.key\.startsWith\('role:'\)\)\s*\?\s*'Members and roles'/)
  })
  it('inserts <@&Name> with a trailing space', () => {
    expect(input).toContain("key.startsWith('role:')")
    expect(input).toContain('replaceToken(`<@&${key.slice(\'role:\'.length)}> `)')
  })
})

describe('@role mentions: messages', () => {
  it('MessageItem hands renderMessage a role resolver, for channel messages only', () => {
    expect(item).toMatch(/renderMessage\(displayContent, \{ role: roleResolver \}\)/)
    expect(item).toMatch(/props\.msg\.kind !== 'channel'/)
    expect(item).toContain('rolesByServer')
    expect(item).toContain('roleByName')
  })

  it('MessageItem reads the module-level role store, not a useServerRoles() closure per row', () => {
    expect(item).toMatch(/import \{[^}]*\brolesByServer\b[^}]*\} from '@\/composables\/serverRoles'/)
    expect(item).not.toContain('useServerRoles')
  })

  it('MessageItem is told its server by MessageList, which ChatApp tells', () => {
    expect(item).toMatch(/serverId\?:\s*string \| null/)
    expect(list).toMatch(/serverId\?:\s*string \| null/)
    expect(list).toMatch(/:serverId="serverId"/)
    expect(chatApp).toMatch(/<MessageList[\s\S]*?:serverId="view==='server' \? activeServerId : null"/)
  })
})

describe('@role mentions: ChatApp', () => {
  it('passes mentionIds on the live channel event', () => {
    expect(chatApp).toContain('mentionIds: Array.isArray(payload.mentionIds) ? payload.mentionIds : undefined')
  })

  it('offers roles only in a server channel, through the Mention @everyone helper', () => {
    expect(chatApp).toMatch(/:roles="composerRoles"/)
    expect(chatApp).toMatch(/view\.value === 'server'/)
    expect(chatApp).toContain("canInServer(activeServerId.value, 'MentionEveryone')")
    expect(chatApp).toContain('pingableRoles(')
  })
})

describe('@role mentions: permission copy', () => {
  it('Mention @everyone says it covers any role', () => {
    expect(PERMISSION_META.MentionEveryone.desc).toContain('and any role, even one that does not allow mentions')
  })
})
