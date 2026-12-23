/// <reference types="node" />
/**
 * ContextMenu's flyout and the phone's drilled-in list follow the live items.
 *
 * They used to copy the submenu's items once, when opened, so a tick written
 * from inside the flyout never showed in it and a second click on the same row
 * repeated the write instead of undoing it. Now they remember WHICH row owns
 * them and derive the rows from it on every render.
 *
 * Components cannot be mounted in the node environment, so this reads source.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const src = readFileSync(resolve(__dirname, '../ContextMenu.vue'), 'utf8')
const script = src.slice(0, src.indexOf('<template>'))
const userMenu = readFileSync(resolve(__dirname, '../../../composables/contextMenus/userMenu.ts'), 'utf8')

describe('ContextMenu submenus read live', () => {
  it('does not keep a copy of the submenu items in the flyout or the drill state', () => {
    expect(script).toMatch(/const sub = ref<\{ index: number; x: number; y: number \} \| null>/)
    expect(script).toMatch(/const drill = ref<\{ label: string; index: number \} \| null>/)
    expect(script).not.toMatch(/sub\.value = \{[^}]*\bitems\b/)
    expect(script).not.toMatch(/drill\.value = \{[^}]*\bitems\b/)
  })

  it('derives the flyout rows from the owning row, through resolveSubmenu', () => {
    expect(script).toMatch(/const subItems = computed<MenuItem\[\]>\(\(\) => submenuAt\(sub\.value\?\.index \?\? -1\)\)/)
    expect(script).toMatch(/const submenuAt = \(index: number\): MenuItem\[\] => \{[\s\S]*?items\.value\[index\][\s\S]*?resolveSubmenu\(/)
  })

  it('the phone list is derived the same way', () => {
    expect(script).toMatch(/const rows = computed<MenuItem\[\]>\(\(\) => drill\.value \? submenuAt\(drill\.value\.index\) : items\.value\)/)
  })

  it('keyboard navigation, Enter and the active-row highlight all use the live flyout rows', () => {
    expect(script).toMatch(/const subGroups = computed\(\(\) => menuGroups\(subItems\.value\)\)/)
    expect(script).toMatch(/navigableIndices\(subItems\.value\)/)
    expect(script).toMatch(/const it = subItems\.value\[subActive\.value\]/)
    expect(script).toMatch(/rowAt\(subEl\.value, subItems\.value, i\)/)
    expect(script).not.toMatch(/sub\.value\?\.items|sub\.value\.items/)
  })

  it('closes the flyout if its owner stops having a submenu', () => {
    expect(script).toMatch(/watch\(subItems, \(rows\) => \{ if \(sub\.value && !rows\.length\) closeSub\(\) \}\)/)
  })
})

describe('the member-list Roles row', () => {
  it('passes the submenu as a function, so ticks follow the store while the flyout is open', () => {
    expect(userMenu).toMatch(/\{ label: 'Roles', icon: Shield, submenu: h\.roles \}/)
    expect(userMenu).not.toMatch(/submenu: h\.roles\(\)/)
  })
})
