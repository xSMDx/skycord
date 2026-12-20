/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'fs'
import { resolve } from 'path'

/*
 * The profile card lists the person's roles when it is opened inside a server.
 * Components can't be mounted in node, so these read the sources.
 */
const read = (...p: string[]) => readFileSync(resolve(__dirname, '..', '..', '..', ...p), 'utf8')
const popout = () => read('components/profile/ProfilePopout.vue')
const chip   = () => read('components/roles/RoleChip.vue')
const chat   = () => read('views/ChatApp.vue')

describe('ProfilePopout roles row', () => {
  it('declares an optional serverId prop', () => {
    expect(popout()).toMatch(/serverId\?:\s*string \| null/)
  })
  it('reads roles from the shared stores, top first, without @everyone', () => {
    const s = popout()
    expect(s).toContain('useServerRoles()')
    expect(s).toContain('rolesByServer')
    expect(s).toContain('membersByServer')
    expect(s).toMatch(/\.sort\(byRank\)/)
    expect(s).toMatch(/isEveryone/)
    expect(s).toMatch(/\.id === props\.userId/)
  })
  it('renders chips only with a serverId and at least one role', () => {
    const s = popout()
    expect(s).toMatch(/v-if="serverId && memberRoles\.length"/)
    expect(s).toMatch(/<RoleChip\s+v-for="r in memberRoles"/)
  })
  it('re-places the card after the roles change', () => {
    const s = popout()
    expect(s).toMatch(/watch\(\(\) => memberRoles\.value\.length, \(\) => \{ void place\(\) \}\)/)
  })
})

describe('ChatApp wiring', () => {
  it('passes the server id to the popout', () => {
    expect(chat()).toContain(':server-id="profilePopout.serverId"')
  })
  it('openProfilePopout takes and stores serverId', () => {
    const s = chat()
    expect(s).toMatch(/serverId\?: string \| null\s*\n\} \| null>\(null\)|serverId\?: string \| null/)
    expect(s).toMatch(/placement, serverId \}/)
  })
  it('server member rows and voice occupants pass it; group DM and self do not', () => {
    const s = chat()
    const lines = s.split('\n')
    const members = lines.filter(l => l.includes('openProfilePopout($event, m.id, m, \'left\''))
    expect(members).toHaveLength(3)
    expect(members.filter(l => l.includes('activeServerId'))).toHaveLength(2)
    const voice = lines.filter(l => l.includes('openProfilePopout(e, o.id'))
    expect(voice).toHaveLength(2)
    voice.forEach(l => expect(l).toContain('activeServerId'))
    const self = lines.find(l => l.includes('openProfilePopout(e, authUser.value?.id'))!
    expect(self).not.toContain('activeServerId')
  })
})

describe('RoleChip', () => {
  it('exists with a remove emit and a labelled button', () => {
    expect(existsSync(resolve(__dirname, '..', '..', 'roles', 'RoleChip.vue'))).toBe(true)
    const s = chip()
    expect(s).toMatch(/defineEmits<\{\s*remove: \[\]/)
    expect(s).toContain('<button')
    expect(s).toMatch(/aria-label="`Remove \$\{name\}`"|:aria-label="`Remove \$\{name\}`"/)
  })
  it('colours the dot with backgroundColor only, never the shorthand', () => {
    const s = chip()
    expect(s).toContain('backgroundColor')
    expect(s).not.toMatch(/background\s*:/)
    expect(s).not.toMatch(/['"]background['"]/)
  })
  it('only accepts a six digit hex colour', () => {
    expect(chip()).toContain('/^#[0-9a-f]{6}$/i')
  })
})
