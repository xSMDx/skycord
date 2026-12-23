/// <reference types="node" />
/**
 * Server Settings → Members: the page lists everyone with their role chips,
 * lets someone who may edit add and remove roles, and says why when they may
 * not.
 *
 * MembersPage cannot be mounted in the node environment, so this reads its
 * source. The rules themselves (who may edit whom, the next role set, the
 * optimistic write) are tested where they live; this holds the page to using
 * them, and to the approved motion.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'fs'
import { resolve } from 'path'

const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
const src = read(resolve(__dirname, '../MembersPage.vue'))
const modal = read(resolve(__dirname, '../../../modals/ServerSettingsModal.vue'))
const nav = read(resolve(__dirname, '../../../modals/serverSettingsNav.ts'))

const template = src.slice(src.indexOf('<template>'), src.lastIndexOf('</template>'))
const script = src.slice(0, src.indexOf('<template>'))
const style = src.slice(src.indexOf('<style'))

/**
 * The whole opening tag that contains `marker`. Fails if the marker is missing.
 * A `>` inside a quoted attribute (an arrow function in a handler) does not
 * end the tag.
 */
const tagWith = (marker: string, text = template) => {
  const at = text.indexOf(marker)
  expect(at, `no "${marker}" in the template`).toBeGreaterThan(-1)
  const start = text.lastIndexOf('<', at)
  let quoted = false
  for (let i = start; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted
    else if (text[i] === '>' && !quoted) return text.slice(start, i + 1)
  }
  return text.slice(start)
}
/** The body of `const name = …` up to the next top-level const. */
const fn = (name: string) => {
  const at = script.indexOf(`const ${name} =`)
  expect(at, `no const ${name} in the script`).toBeGreaterThan(-1)
  const next = script.indexOf('\nconst ', at + 1)
  return script.slice(at, next === -1 ? undefined : next)
}

describe('MembersPage exists', () => {
  it('has a template, a script and a style block, so the checks below cannot pass vacuously', () => {
    expect(script).toMatch(/<script setup lang="ts">/)
    expect(template.length).toBeGreaterThan(200)
    expect(style).toMatch(/<style scoped>/)
  })
})

describe('MembersPage layout', () => {
  it('heads the page "Members — N"', () => {
    expect(template).toMatch(/<h1[^>]*>Members[\s\S]*?— \{\{\s*members\.length\s*\}\}[\s\S]*?<\/h1>/)
  })

  it('has a search box and a role filter', () => {
    expect(tagWith('v-model="query"')).toMatch(/^<input\b/)
    expect(tagWith('v-model="roleFilter"')).toMatch(/^<AppSelect\b[\s\S]*:options="roleOptions"/)
    expect(script).toMatch(/\{ value: '', label: 'All roles' \}/)
    expect(script).toMatch(/roleList\.value\.map\(r => \(\{ value: r\.id, label: r\.name \}\)\)/)
  })

  it('filters and sorts through the tested helpers', () => {
    expect(script).toMatch(/from '@\/composables\/membersPage'/)
    expect(script).toMatch(/sortMembers\(\s*filterMembers\(/)
  })

  it('shows the owner crown and the @username on each row', () => {
    expect(tagWith('<Crown v-if="m.isOwner"')).toMatch(/aria-label="Server owner"/)
    expect(template).toMatch(/@\{\{\s*m\.username\s*\}\}/)
  })
})

describe('MembersPage editing', () => {
  it('draws chips with RoleChip, removable only where the viewer may edit that member and manage that role', () => {
    const chip = tagWith('<RoleChip')
    expect(chip).toMatch(/:removable="canEdit\(m\) && canManage\(r\)"/)
    expect(chip).toMatch(/@remove="removeRole\(m\.id, r\.id\)"/)
    expect(fn('canEdit')).toMatch(/canEditMemberRoles\(me\.value, m\)/)
    expect(fn('canManage')).toMatch(/canManageRoleUI\(me\.value, r\.position\)/)
  })

  it('shows + only to someone who may edit that member', () => {
    expect(tagWith('class="mb-add"')).toMatch(/@click="openRoles\(\$event, m\)"/)
    expect(template).toMatch(/<li v-if="canEdit\(m\) && roleList\.length" key="add"/)
  })

  it('opens the same Roles tick list as the member menu, as a live builder, anchored to the +', () => {
    const open = fn('openRoles')
    expect(open).toMatch(/getBoundingClientRect\(\)/)
    expect(open).toMatch(/openMenu\(anchor, \(\) => memberRolesItems\(/)
  })

  it('writes through the shared optimistic path, from the live roles at click time, and toasts a refusal', () => {
    expect(script).toMatch(/import \{ setMemberRolesOptimistic \} from '@\/composables\/memberRoleWrites'/)
    expect(fn('write')).toMatch(/setMemberRolesOptimistic\(sid, uid, next\)\s*\.catch\([\s\S]*emit\('toast'/)
    expect(fn('openRoles')).toMatch(/nextRoleSet\(cur\.roles, roleId, on\)/)
    expect(fn('removeRole')).toMatch(/nextRoleSet\(cur\.roles, roleId, false\)/)
    // The member is looked up in the store when the click lands, not taken from the render.
    expect(fn('removeRole')).toMatch(/const cur = liveMember\(/)
  })

  it('says why the page is read-only, in the Roles page note style', () => {
    expect(tagWith('v-if="!canEditAny"')).toMatch(/class="rl-tbd/)
    expect(fn('canEditAny')).toMatch(/members\.value\.some\(m => canEdit\(m\)\)/)
    // A scoped class from RolesPage does nothing here unless it is styled here too.
    expect(style).toMatch(/\.rl-tbd\s*\{/)
  })
})

describe('Transfer ownership', () => {
  it('is a disabled button with a Soon badge, for the owner only, in the page header', () => {
    expect(template).toMatch(
      /<header class="mb-head">[\s\S]*<button v-if="isOwner"[^>]*\bdisabled\b[^>]*>\s*Transfer ownership <span class="rl-soon">Soon<\/span>\s*<\/button>[\s\S]*<\/header>/)
    expect(style).toMatch(/\.rl-soon\s*\{/)
  })
})

describe('MembersPage data', () => {
  it('loads members and roles on mount only when the store lacks them', () => {
    const mount = script.slice(script.indexOf('onMounted('))
    expect(mount).toMatch(/if \(!rolesByServer\.value\[props\.serverId\]\)[\s\S]*?loadServerRoles\(props\.serverId\)/)
    expect(mount).toMatch(/if \(!membersByServer\.value\[props\.serverId\]\)[\s\S]*?loadServerMembers\(props\.serverId\)/)
  })
})

describe('MembersPage motion', () => {
  it('runs one shared hover highlight over the rows, not a tint per row', () => {
    expect(script).toMatch(/useSharedHighlight\(listEl, '\.mb-row'\)/)
    expect(tagWith('ref="listEl"')).toMatch(/class="mb-list"/)
    expect(style).not.toMatch(/\.mb-row:hover\s*\{/)
  })

  it('gives chips TransitionGroup hooks: spring in, squeeze out', () => {
    expect(tagWith('<TransitionGroup')).toMatch(/:css="false" @enter="onChipEnter" @leave="onChipLeave"/)
    const enter = fn('onChipEnter')
    expect(enter).toMatch(/springAnimate\(/)
    expect(enter).toMatch(/scale\(\.9\)[\s\S]*blur\(4px\)[\s\S]*PALETTE\.tile/)
    const leave = fn('onChipLeave')
    expect(leave).toMatch(/position: 'absolute'/)
    expect(leave).toMatch(/tweenAnimate\(/)
    expect(leave).toMatch(/scale\(\.92\)[\s\S]*blur\(4px\)[\s\S]*duration: 160/)
  })

  it('slides the neighbours on transform only, on the tile spring', () => {
    const slide = fn('slideChips')
    expect(slide).toMatch(/springAnimate\(el, \[\{ translate: [^\]]*\}, \{ translate: '0 0' \}\], PALETTE\.tile\)/)
    expect(slide).not.toMatch(/\b(width|height|left|top):/)
  })
})

describe('ServerSettingsModal → Members', () => {
  it('lists Members in the nav', () => {
    expect(nav).toMatch(/\{ id: 'members', label: 'Members', ready: true \}/)
  })

  it('mounts MembersPage for the members page, like RolesPage', () => {
    expect(modal).toMatch(/import MembersPage from '\.\.\/settings\/server\/MembersPage\.vue'/)
    const tag = tagWith('<MembersPage', modal)
    expect(tag).toMatch(/v-else-if="page === 'members'"/)
    expect(tag).toMatch(/key="members"/)
    expect(tag).toMatch(/:server-id="serverId"/)
    expect(tag).toMatch(/:is-owner="isOwner"/)
    expect(tag).toMatch(/@toast="m => emit\('toast', m\)"/)
  })

  it('imports the menu state so Escape can leave an open context menu alone', () => {
    // The mechanism (a capture-phase record, plus ChatApp's document handler
    // marking the press) is pinned in modals/__tests__/escapeLayersSource.test.ts;
    // a guard line alone passed in source and still failed in a browser.
    expect(modal).toMatch(/import \{ menu \} from '@\/composables\/useContextMenu'/)
    expect(modal).toMatch(/menuWasOpen = menu\.open/)
  })
})

describe('MembersPage: Kick and Ban on a row', () => {
  it('offers each only by its own permission, never for yourself, by the shared rank rule', () => {
    const rule = fn('canRemove')
    expect(rule).toMatch(/m\.id !== user\.value\?\.id/)
    expect(rule).toMatch(/canActOnMemberUI\(me\.value, \{ isOwner: m\.isOwner, highestPosition: m\.highestPosition \}, how\)/)
    expect(tagWith("emit('kick', m)")).toContain(`v-if="canRemove(m, 'KickMembers')"`)
    expect(tagWith("emit('ban', m)")).toContain(`v-if="canRemove(m, 'BanMembers')"`)
  })
  it('names the person on both, says what each is on hover, and presses like the other icons', () => {
    for (const [marker, word] of [["emit('kick', m)", 'Kick'], ["emit('ban', m)", 'Ban']] as const) {
      const tag = tagWith(marker)
      expect(tag).toContain(':aria-label="`' + word + ' ${nameOf(m)}`"')
      expect(tag).toContain(`v-tip="'${word}'"`)
      expect(tag).toContain('v-press="0.94"')
    }
  })
  it('gives a thumb 44px on a phone', () => {
    expect(style.slice(style.indexOf('@media (max-width: 768px)'))).toMatch(/\.mb-act \{ width: 44px; height: 44px; \}/)
  })
  it('hands both up through Server Settings, which owns no dialog of its own', () => {
    expect(modal).toContain(`@kick="m => emit('kick', m)"`)
    expect(modal).toContain(`@ban="m => emit('ban', m)"`)
  })
})
