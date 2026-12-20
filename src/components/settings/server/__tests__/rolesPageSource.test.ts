/**
 * The Roles page offers only what the viewer may do, and never leaves a
 * refused edit on screen.
 *
 * Server Settings opens for every member. The page used to give all of them
 * Create, Delete, the name field, the colour swatches and every permission
 * switch, then toast the server's 403 while the screen kept the change. The
 * rules themselves are tested in roleEditing.test.ts; this holds the page to
 * using them.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const src = readFileSync(resolve(__dirname, '../RolesPage.vue'), 'utf8')
const template = src.slice(src.indexOf('<template>'))
const script = src.slice(0, src.indexOf('<template>'))

const tagWith = (marker: string) => {
  const at = template.indexOf(marker)
  expect(at, `no "${marker}" in the template`).toBeGreaterThan(-1)
  const start = template.lastIndexOf('<', at)
  return template.slice(start, template.indexOf('>', at) + 1)
}

describe('RolesPage gating', () => {
  it('shows Create role only to someone who may create one', () => {
    expect(tagWith('@click="createRole"')).toMatch(/v-if="canCreate"/)
    expect(script).toMatch(/canCreate\s*=\s*computed\(\(\)\s*=>\s*canCreateRole\(/)
  })

  it('shows Delete only on a role the viewer may edit', () => {
    expect(tagWith('@click="confirmDelete = selected"')).toMatch(/v-if="!selected\.base && canEditSelected"/)
  })

  it('locks the name field and colour swatches on a role the viewer may not edit', () => {
    expect(tagWith('id="rl-name"')).toMatch(/:disabled="!canEditSelected"/)
    expect(tagWith('@click="recolor(selected, null)"')).toMatch(/:disabled="!canEditSelected"/)
    expect(tagWith('@click="recolor(selected, c)"')).toMatch(/:disabled="!canEditSelected"/)
  })

  it('locks the mention switch on a role the viewer may not edit', () => {
    expect(tagWith(`setFlag(selected, 'mentionable'`)).toMatch(/:disabled="!canEditSelected"/)
  })

  it('locks each permission switch the viewer may not flip', () => {
    expect(tagWith('@update:model-value="toggle(p)"'))
      .toMatch(/:disabled="PERMISSION_META\[p\]\.soon \|\| PERMISSION_META\[p\]\.unenforced \|\| !canTogglePermission\(me, selected, p\)"/)
  })

  it('says why a role is read-only rather than leaving dead controls unexplained', () => {
    expect(template).toMatch(/v-if="!selected\.base && !canEditSelected"/)
  })
})

describe('RolesPage saving', () => {
  it('saves through the merging queue, not a per-role timer of its own', () => {
    expect(script).toMatch(/createRoleSaver\(/)
    expect(script).not.toMatch(/new Map<string, ReturnType<typeof setTimeout>>/)
  })

  it('puts a refused edit back to what the server confirmed', () => {
    expect(script).toMatch(/revertFields\(/)
  })

  it('draws the roles from the live store, so other people’s edits arrive', () => {
    expect(script).toMatch(/useServerRoles\(\)/)
    expect(script).toMatch(/mergeRemoteRoles\(/)
  })

  it('sends what is still queued when the page closes', () => {
    expect(script).toMatch(/onBeforeUnmount\(\(\)\s*=>\s*saver\.flushAll\(\)\)/)
  })
})

describe('a role deleted by someone else', () => {
  it('drops its queued edit, rather than sending it to a 404', () => {
    // Only a delete made on this page used to forget the role's pending
    // save; one arriving from another moderator still fired the timer, and
    // the 404 came back as a "Role not found" toast about nothing.
    const watchBody = src.slice(src.indexOf('watch(() => rolesByServer.value[props.serverId]'))
      .split('}, { immediate: true })')[0]
    expect(watchBody).toMatch(/saver\.forget\(/)
  })
})

describe('RolesPage delete confirmation', () => {
  it('opens a danger ConfirmModal instead of deleting straight away', () => {
    expect(template).not.toMatch(/@click="deleteRole\(/)
    expect(script).toMatch(/import ConfirmModal from '@\/components\/modals\/ConfirmModal\.vue'/)
    expect(script).toMatch(/const confirmDelete = ref<Role \| null>\(null\)/)
    const tag = tagWith('<ConfirmModal v-if="confirmDelete"')
    expect(tag).toMatch(/<ConfirmModal v-if="confirmDelete" danger/)
    expect(tag).toContain('`Delete “${confirmDelete.name}”?`')
    expect(tag).toContain('confirm-label="Delete role"')
    expect(tag).toMatch(/:busy="deleting"/)
    expect(tag).toMatch(/@confirm="deleteRole\(confirmDelete\)"/)
    expect(tag).toMatch(/@close="confirmDelete = null"/)
  })
  it('closes the modal when the request finishes, success or failure', () => {
    const body = script.slice(script.indexOf('const deleteRole'), script.indexOf('const rename'))
    expect(body).toMatch(/deleting\.value = true/)
    expect(body).toMatch(/finally\s*\{[\s\S]*deleting\.value = false[\s\S]*confirmDelete\.value = null/)
    expect(body).toContain("e?.message || 'Could not delete that role'")
  })
  it('says what happens, with the holder count only when members are loaded', () => {
    expect(script).toContain("They lose what it grants, and this can't be undone.")
    expect(script).toContain('`${n} people have this role.`')
    expect(script).toContain("'1 person has this role.'")
    expect(script).toMatch(/membersLoaded\.value/)
    const fn = script.slice(script.indexOf('const deleteMessage'))
    expect(fn.slice(0, 500)).toMatch(/membersLoaded\.value[\s\S]*countFor\(/)
  })
})

describe('RolesPage Soon labels', () => {
  it('shows member-list grouping as Soon and disabled, keeping the stored value', () => {
    const tag = tagWith('label="Show members separately"')
    expect(tag).toMatch(/\bdisabled\b/)
    expect(tag).not.toMatch(/setFlag/)
    expect(tag).toMatch(/:model-value="selected\.hoist"/)
    const field = template.slice(template.lastIndexOf('<div class="st-field">', template.indexOf('label="Show members separately"')))
    expect(field.slice(0, field.indexOf('</ToggleSwitch>') > -1 ? undefined : 900)).toContain('<span class="rl-soon">Soon</span>')
  })
  it('keeps the mention switch live', () => {
    expect(template).toMatch(/setFlag\(selected, 'mentionable'/)
  })
  it('states what the colour does today', () => {
    expect(template).toContain("Shown on this role's chips and @mentions. Coloured names in the member list are coming soon.")
    expect(template).not.toContain('Members show the colour of their highest role')
  })
})

describe('RolesPage reordering', () => {
  it('makes movable role rows draggable with dragstart, dragover and drop', () => {
    const row = tagWith('class="rl-role"')
    expect(row).toMatch(/:draggable="movable\.has\(r\.id\)"/)
    expect(row).toMatch(/@dragstart=/)
    expect(row).toMatch(/@dragover\.prevent=/)
    expect(row).toMatch(/@drop(\.prevent)?=/)
    expect(row).toMatch(/:data-id="r\.id"/)
  })
  it('draws a drop line', () => {
    expect(template).toMatch(/class="rl-drop-line"/)
  })
  it('nudges with Alt+arrow', () => {
    expect(template).toMatch(/@keydown\.alt\.up[^"]*="nudge\(/)
    expect(template).toMatch(/@keydown\.alt\.down[^"]*="nudge\(/)
  })
  it('saves through the order endpoint and stores the answer', () => {
    expect(script).toMatch(/reorderRolesApi\(/)
    expect(script).toMatch(/setOrder\(/)
  })
  const commit = () => script.slice(script.indexOf('const commitOrder'), script.indexOf('/** Alt+'))
  it('rolls back from the store, not from a snapshot taken before the move', () => {
    const c = commit()
    const catchBody = c.slice(c.indexOf('catch'))
    expect(catchBody).toContain('rolesByServer.value[props.serverId]')
    expect(catchBody).toContain('mergeRemoteRoles(')
    expect(c).not.toMatch(/const previous\b/)
  })
  it('says the fixed text on a 409 and refetches', () => {
    const c = commit()
    expect(c).toMatch(/status === 409[\s\S]*loadServerRoles\([\s\S]*'Someone changed the roles — refreshed'/)
    expect(c).toContain("e?.message || 'Could not reorder the roles'")
  })
  it('keeps the on-screen order while a reorder is in flight', () => {
    const from = script.indexOf('watch(() => rolesByServer')
    const w = script.slice(from, script.indexOf('{ immediate: true', from))
    expect(w).toContain('ordering.value ? keepOrder(merged, roles.value) : merged')
  })
  it('glides the other rows on the tile spring, transform only', () => {
    expect(script).toMatch(/flipDeltas\(/)
    expect(script).toMatch(/springAnimate\([\s\S]{0,200}PALETTE\.tile/)
    expect(script).not.toMatch(/glideHeight|glideWidth/)
  })
  it('declares everything the immediate watch uses before the watch runs', () => {
    // The watch fires during setup when the store already holds the roles; a
    // const declared below it is still in its temporal dead zone then.
    const watchAt = script.indexOf('{ immediate: true')
    expect(watchAt).toBeGreaterThan(-1)
    for (const name of ['listEl', 'rowRects', 'glide', 'ordering', 'keepOrder', 'commitOrder']) {
      const at = script.search(new RegExp(`const ${name}\\b`))
      expect(at, `no "const ${name}"`).toBeGreaterThan(-1)
      expect(at, `"${name}" is declared after the immediate watch`).toBeLessThan(watchAt)
    }
  })
  it('closes the delete confirm when its role is gone from the store', () => {
    expect(script).toMatch(/watch\(\(\) => rolesByServer\.value\[props\.serverId\], list => \{\s*const open = confirmDelete\.value\s*if \(open && !list\?\.some\(r => r\.id === open\.id\)\) confirmDelete\.value = null/)
  })
})
