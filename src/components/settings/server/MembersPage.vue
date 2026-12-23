<script setup lang="ts">
/**
 * Server Settings → Members.
 *
 * Everyone in the server with the roles they hold: the owner first, then by
 * highest role, then by name. Searchable by display name or username, and
 * filterable to one role's holders.
 *
 * Someone who may change a member's roles (the owner, or Manage Roles and a
 * rank above that member) gets a × on each chip they may take away and a +
 * that opens the same Roles tick list as the member's right-click menu. Anyone
 * else reads the page, and is told why. Presentation only, like every mirror
 * in permissionMeta: setMemberRoles on the server runs the real check.
 *
 * No endpoint of its own. Members and roles come from the shared stores, which
 * the member:roles and role:* socket events keep live, and a write goes through
 * the same serialised optimistic path as the menu (memberRoleWrites.ts).
 *
 * Someone who may kick or ban a member gets a button for each at the end of
 * that member's row. The page only asks: ChatApp owns the dialogs, the same
 * ones the member's right-click menu opens.
 */
import { ref, computed, nextTick, onMounted, watch } from 'vue'
import { Crown, Gavel, Plus, Search, UserX } from 'lucide-vue-next'
import type { WireRole } from '@/composables/useApi'
import AppSelect from '@/components/ui/AppSelect.vue'
import { useServers, type ServerMember } from '@/composables/useServers'
import { useServerRoles } from '@/composables/serverRoles'
import { useAuth } from '@/composables/useAuth'
import { canActOnMemberUI, canManageRoleUI } from '@/composables/permissionMeta'
import { memberRolesItems, nextRoleSet, canEditMemberRoles } from '@/composables/contextMenus/memberRolesMenu'
import { setMemberRolesOptimistic } from '@/composables/memberRoleWrites'
import { openMenu, type MenuAnchor } from '@/composables/useContextMenu'
import { sortMembers, filterMembers } from '@/composables/membersPage'
import { PALETTE, springAnimate, tweenAnimate, useSharedHighlight } from '@/motion'
import { avatarFor } from '@/composables/useAvatar'
import Avatar from '@/components/ui/Avatar.vue'
import RoleChip from '@/components/roles/RoleChip.vue'
import '@/styles/settingsShared.css'

const props = defineProps<{ serverId: string; isOwner: boolean }>()
const emit = defineEmits<{ toast: [msg: string]; kick: [m: ServerMember]; ban: [m: ServerMember] }>()

const { membersByServer, loadServerMembers, myAccessIn, canInServer } = useServers()
const { rolesByServer, loadServerRoles } = useServerRoles()
const { user } = useAuth()

const members = computed<ServerMember[]>(() => membersByServer.value[props.serverId] ?? [])
const membersLoaded = computed(() => !!membersByServer.value[props.serverId])
const rolesLoaded = computed(() => !!rolesByServer.value[props.serverId])
/** Every role but @everyone, highest first: the store keeps them in rank order. */
const roleList = computed(() => (rolesByServer.value[props.serverId] ?? []).filter(r => !r.isEveryone))
const loadFailed = ref(false)

/** A member as the store holds them NOW: a click acts on this, never on the render. */
const liveMember = (sid: string, uid: string) => membersByServer.value[sid]?.find(x => x.id === uid)
const nameOf = (m: ServerMember) => m.displayName || m.username

// ── What the viewer may do ────────────────────────────────────────────────
const me = computed(() => myAccessIn(props.serverId))
/** The owner counts: canInServer answers yes for them on every permission. */
const hasManageRoles = computed(() => canInServer(props.serverId, 'ManageRoles'))
const canEdit = (m: ServerMember) => canEditMemberRoles(me.value, m)
const canManage = (r: WireRole) => canManageRoleUI(me.value, r.position)
/** Never yourself (leaving is its own flow), never the owner or an equal: canActOnMember's rule. */
const canRemove = (m: ServerMember, how: 'KickMembers' | 'BanMembers') =>
  !!me.value && m.id !== user.value?.id
  && canActOnMemberUI(me.value, { isOwner: m.isOwner, highestPosition: m.highestPosition }, how)
/**
 * Whether the page is anything but read-only for this viewer. Manage Roles
 * alone is not enough: a moderator who outranks nobody here could change
 * nothing, and a page of rows with no controls and no reason reads as broken.
 */
const canEditAny = computed(() => members.value.some(m => canEdit(m)))

// ── The list ──────────────────────────────────────────────────────────────
const query = ref('')
/** A role id, or '' for All roles. */
const roleFilter = ref('')
const roleOptions = computed(() => [
  { value: '', label: 'All roles' },
  ...roleList.value.map(r => ({ value: r.id, label: r.name })),
])
const filterRole = computed(() => roleList.value.find(r => r.id === roleFilter.value) ?? null)
// A role deleted while it is the filter would leave the page filtering on nothing.
watch(roleList, list => {
  if (roleFilter.value && !list.some(r => r.id === roleFilter.value)) roleFilter.value = ''
})

/** A member's roles as chips, highest first. Ids the role list no longer has are skipped. */
const chipsOf = (m: ServerMember) => roleList.value.filter(r => m.roles.includes(r.id))
/** Rank from the live role list once it is here, so a reorder already counts. */
const rankOf = (m: ServerMember) => (rolesLoaded.value ? chipsOf(m)[0]?.position ?? -1 : m.highestPosition)

const rows = computed(() =>
  sortMembers(filterMembers(members.value, query.value, roleFilter.value || null), rankOf)
    .map(m => ({ m, chips: chipsOf(m) })))

// ── Writing ───────────────────────────────────────────────────────────────
const write = (sid: string, uid: string, next: string[]) =>
  setMemberRolesOptimistic(sid, uid, next)
    .catch((e: any) => emit('toast', e?.message || 'That change did not save'))

const listEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
// Kicking someone takes away the row whose button was pressed. The keyboard
// goes on from the search box instead of falling out of Settings.
watch(rows, async () => {
  if (!listEl.value?.contains(document.activeElement)) return
  await nextTick()
  if (document.activeElement === document.body) searchEl.value?.focus({ preventScroll: true })
}, { flush: 'pre' })
const rowEl = (uid: string) => listEl.value?.querySelector<HTMLElement>(`.mb-row[data-id="${uid}"]`) ?? null

const removeRole = (uid: string, roleId: string) => {
  const sid = props.serverId
  const cur = liveMember(sid, uid)
  if (!cur) return
  // The × being pressed is about to leave; keyboard focus goes to the row's +
  // rather than falling to the page.
  const hadFocus = !!rowEl(uid)?.contains(document.activeElement)
  void write(sid, uid, nextRoleSet(cur.roles, roleId, false))
  if (hadFocus) void nextTick(() => rowEl(uid)?.querySelector<HTMLElement>('.mb-add')?.focus())
}

/**
 * The + opens the Roles tick list, hanging off the button itself (a pointer
 * position would put it wherever on the 22px button the click landed, and a
 * keyboard press has none). A builder, so each tick shows while it stays open;
 * each tick builds the next set from the member's roles at click time, so two
 * quick ticks keep both.
 */
const openRoles = (e: MouseEvent, m: ServerMember) => {
  const sid = props.serverId
  const uid = m.id
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const anchor: MenuAnchor = {
    clientX: box.left,
    clientY: box.bottom,
    preventDefault: () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  }
  openMenu(anchor, () => memberRolesItems({
    roles:  rolesByServer.value[sid] ?? [],
    held:   liveMember(sid, uid)?.roles ?? [],
    viewer: myAccessIn(sid),
    onToggle: (roleId, on) => {
      const cur = liveMember(sid, uid)
      if (cur) void write(sid, uid, nextRoleSet(cur.roles, roleId, on))
    },
  }))
}

// ── Motion ────────────────────────────────────────────────────────────────
/*
 * Owner-approved rows (server-roles-finish design, motion spec):
 *  - a chip given comes into focus from a soft blur as it grows to size, on
 *    the tile spring 260/28, while its neighbours slide over on the same spring;
 *  - a chip taken leaves the row at once and squeezes into a blur (scale .92,
 *    160ms ease-in) while its neighbours close the gap;
 *  - one highlight glides to the hovered row on 500/40 (useSharedHighlight).
 * The recipe is AttachmentTray's (C-03). Chips wrap and a new one can land
 * mid-row, so neighbours slide on both axes, measured before the update.
 * Everything goes through springAnimate/tweenAnimate, which obey the app's
 * Motion setting, the OS preference and Light performance (no blur).
 */
const hl = useSharedHighlight(listEl, '.mb-row')

/** Off until the first data is in: a page opening is not a run of roles being given. */
let live = false
const leaving = new WeakSet<Element>()
const sliding = new WeakMap<Element, Animation>()

type Spot = { x: number; y: number }
/** Where each chip (and the +) sits inside its own row's chip box, as drawn now. */
const chipSpots = (): Map<Element, Spot> => {
  const out = new Map<Element, Spot>()
  listEl.value?.querySelectorAll<HTMLElement>('.mb-chips').forEach(box => {
    const b = box.getBoundingClientRect()
    for (const c of box.children) {
      if (leaving.has(c)) continue
      const r = c.getBoundingClientRect()
      out.set(c, { x: r.left - b.left, y: r.top - b.top })
    }
  })
  return out
}

/** After the DOM updated: every chip that moved slides from where it was drawn. */
const slideChips = (before: Map<Element, Spot>) => {
  // A slide still running would be measured as part of where the chip now is.
  for (const el of before.keys()) { sliding.get(el)?.cancel(); sliding.delete(el) }
  chipSpots().forEach((now, el) => {
    const was = before.get(el)
    if (!was) return // arriving: onChipEnter has it
    const dx = was.x - now.x
    const dy = was.y - now.y
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    // `translate`, not `transform`: it composes with a chip's own enter scale.
    const a = springAnimate(el, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], PALETTE.tile)
    sliding.set(el, a)
    a.finished.then(() => { a.cancel(); if (sliding.get(el) === a) sliding.delete(el) }, () => {})
  })
}

const onChipEnter = (el: Element, done: () => void) => {
  if (!live) return done()
  const a = springAnimate(el, [
    { transform: 'scale(.9)', opacity: 0, filter: 'blur(4px)' },
    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
  ], PALETTE.tile)
  a.finished.then(() => { a.cancel(); done() }, done)
}

const onChipLeave = (el: Element, done: () => void) => {
  if (!live) return done()
  const chip = el as HTMLElement
  leaving.add(chip)
  // Out of the row now, pinned where it was, so the gap starts closing at once.
  const { offsetLeft, offsetTop, offsetWidth } = chip
  Object.assign(chip.style, {
    position: 'absolute', left: `${offsetLeft}px`, top: `${offsetTop}px`,
    width: `${offsetWidth}px`, pointerEvents: 'none',
  })
  tweenAnimate(chip, [
    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
    { transform: 'scale(.92)', opacity: 0, filter: 'blur(4px)' },
  ], { duration: 160, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}

/*
 * What the rows look like, in one string: who, in what order, with which
 * chips, and whether they get a +. When it changes, chips are measured BEFORE
 * the DOM updates (flush: 'pre') and slid after it. A search or a role filter
 * changing the list is typing, so the rows just change (no travel on keyboard
 * surfaces); either way the highlight is re-measured, or let go if its row left.
 */
const shape = computed(() => rows.value
  .map(({ m, chips }) => `${m.id}:${chips.map(r => `${r.id}/${r.name}`).join(',')}:${canEdit(m) ? '+' : ''}`)
  .join('|'))
watch([shape, query, roleFilter], (now, was) => {
  const typed = now[1] !== was[1] || now[2] !== was[2]
  const before = live && !typed ? chipSpots() : null
  void nextTick(() => {
    if (before) slideChips(before)
    hl.refresh()
  })
}, { flush: 'pre' })

onMounted(async () => {
  // Loaded only when missing: opening a server loads both, and the socket
  // events keep them live from then on.
  const loads: Promise<unknown>[] = []
  if (!rolesByServer.value[props.serverId]) {
    loads.push(loadServerRoles(props.serverId)
      .catch((e: any) => emit('toast', e?.message || 'Could not load roles')))
  }
  if (!membersByServer.value[props.serverId]) {
    loads.push(loadServerMembers(props.serverId)
      .catch((e: any) => { loadFailed.value = true; emit('toast', e?.message || 'Could not load members') }))
  }
  await Promise.all(loads)
  await nextTick()
  live = true
})
</script>

<template>
  <div class="mb">
    <header class="mb-head">
      <h1 class="st-page-title mb-title">Members<template v-if="membersLoaded"> — {{ members.length }}</template></h1>
      <!-- Not built yet, and only ever the owner's to do: shown to them alone,
           disabled, so it reads as coming rather than as missing. -->
      <button v-if="isOwner" type="button" class="st-btn st-btn--outline st-btn--sm mb-transfer" disabled>
        Transfer ownership <span class="rl-soon">Soon</span>
      </button>
    </header>
    <p class="st-page-sub">
      Everyone in this server and the roles they hold. The owner comes first,
      then everyone by their highest role.
    </p>

    <!-- Said once, above the list: rows with no controls and no reason read
         as broken, not as the hierarchy at work. Same note as the Roles page. -->
    <template v-if="membersLoaded">
      <p v-if="!canEditAny" class="rl-tbd">
        <template v-if="hasManageRoles">
          Everyone here holds a role at or above your own highest one, so you can
          see their roles but not change them.
        </template>
        <template v-else>
          Changing someone's roles needs Manage Roles. You can still see who holds
          which role.
        </template>
      </p>
      <div v-else-if="!isOwner" class="rl-tbd rl-rank">
        <Crown :size="15" :stroke-width="2.25" class="rl-rank-ic" />
        <span>
          You can change roles only for people whose highest role is below yours,
          and only give or take roles below it. Administrator does not change that,
          and nobody outranks the owner.
        </span>
      </div>
      <p v-if="canEditAny && rolesLoaded && !roleList.length" class="rl-tbd">
        This server has no roles yet. Create one under Roles, then give it to
        people here.
      </p>
    </template>

    <div class="mb-tools">
      <div class="rl-search mb-search">
        <Search :size="15" :stroke-width="2" class="rl-search-ic" />
        <input
          ref="searchEl" v-model="query" class="st-input rl-search-in"
          placeholder="Search members" aria-label="Search members by name or username"
        />
      </div>
      <AppSelect v-model="roleFilter" class="st-select mb-filter" :options="roleOptions" aria-label="Show members with a role" />
    </div>

    <p v-if="!membersLoaded" class="st-hint">
      {{ loadFailed ? 'Could not load the members.' : 'Loading members…' }}
    </p>
    <ul v-else-if="rows.length" ref="listEl" class="mb-list">
      <li v-for="{ m, chips } in rows" :key="m.id" class="mb-row" :data-id="m.id">
        <Avatar :src="avatarFor(m.username, m.avatar)" :crop="m.avatarCrop" :size="32" :alt="nameOf(m)" />
        <div class="mb-names">
          <span class="mb-name">
            <span class="mb-name-text">{{ nameOf(m) }}</span>
            <Crown v-if="m.isOwner" :size="13" :stroke-width="2.25" class="mb-crown" aria-label="Server owner" />
          </span>
          <span class="mb-user">@{{ m.username }}</span>
        </div>
        <TransitionGroup tag="ul" class="mb-chips" :aria-label="`Roles of ${nameOf(m)}`" :css="false" @enter="onChipEnter" @leave="onChipLeave">
          <li v-for="r in chips" :key="r.id" class="mb-chip">
            <RoleChip :name="r.name" :color="r.color" :removable="canEdit(m) && canManage(r)" @remove="removeRole(m.id, r.id)" />
          </li>
          <li v-if="canEdit(m) && roleList.length" key="add" class="mb-chip">
            <button
              v-press="0.94" v-tip="'Add a role'"
              type="button" class="mb-add" :aria-label="`Add a role to ${nameOf(m)}`"
              @click="openRoles($event, m)"
            >
              <Plus :size="14" :stroke-width="2.25" />
            </button>
          </li>
        </TransitionGroup>
        <div v-if="canRemove(m, 'KickMembers') || canRemove(m, 'BanMembers')" class="mb-acts">
          <button
            v-if="canRemove(m, 'KickMembers')" v-press="0.94" v-tip="'Kick'"
            type="button" class="mb-act" :aria-label="`Kick ${nameOf(m)}`" @click="emit('kick', m)"
          >
            <UserX :size="16" :stroke-width="2" />
          </button>
          <button
            v-if="canRemove(m, 'BanMembers')" v-press="0.94" v-tip="'Ban'"
            type="button" class="mb-act" :aria-label="`Ban ${nameOf(m)}`" @click="emit('ban', m)"
          >
            <Gavel :size="16" :stroke-width="2" />
          </button>
        </div>
      </li>
    </ul>
    <p v-else class="st-hint">
      <template v-if="query.trim() && filterRole">Nobody with {{ filterRole.name }} matches “{{ query.trim() }}”.</template>
      <template v-else-if="query.trim()">Nobody matches “{{ query.trim() }}”.</template>
      <template v-else-if="filterRole">Nobody holds {{ filterRole.name }} yet.</template>
      <template v-else>Nobody is here yet.</template>
    </p>
  </div>
</template>

<style scoped>
/* ── Header ── */
.mb-head { display: flex; align-items: center; gap: 16px; margin-bottom: 6px; }
.mb-title { flex: 1; min-width: 0; margin-bottom: 0; }
.mb-transfer { flex: none; }
.mb-transfer .rl-soon { margin-left: 0; }

/* ── The Roles page's note, badge and search, restyled here because its
      styles are scoped to that page. Keep the two in step. ── */
.rl-tbd {
  display: flex; align-items: flex-start; gap: 10px;
  background: var(--bg-panel); border-radius: var(--edge-lg);
  padding: 12px 14px; margin-bottom: 16px;
  font-size: 13px; line-height: 1.5; color: var(--text-2); max-width: 78ch;
}
.rl-rank { color: var(--text-1); }
.rl-rank-ic { color: var(--text-3); flex: none; margin-top: 1px; }
.rl-soon {
  display: inline-block; margin-left: 8px; vertical-align: 1px;
  font-size: 10px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  padding: 2px 6px; border-radius: var(--edge-sm);
  background: var(--hover-strong); color: var(--text-3);
}
.rl-search { position: relative; max-width: 420px; }
.rl-search-ic { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--text-faint); }
.rl-search-in { padding-left: 34px; }

/* ── Tools ── */
.mb-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 14px; }
.mb-search { flex: 1 1 240px; }
.mb-filter { flex: none; }

/* ── Rows ── */
/* The hover fill is one surface (useSharedHighlight) that glides between
   rows; rows carry no tint of their own and sit above it. */
.mb-list {
  --hl-bg: var(--hover); --hl-radius: var(--edge-lg);
  list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: 2px;
}
.mb-row {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 12px;
  padding: 8px 10px; border-radius: var(--edge-lg);
}
.mb-names { display: flex; flex-direction: column; min-width: 0; flex: 0 1 220px; }
.mb-name { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; color: var(--text-strong); }
.mb-name-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mb-user { font-size: 12px; color: var(--text-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mb-crown { color: var(--warning); flex: none; }

/* relative: a chip being taken is pinned against this box while it shrinks. */
.mb-chips {
  position: relative; flex: 1 1 0; min-width: 0;
  list-style: none; margin: 0; padding: 0;
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
}
.mb-chip { display: flex; max-width: 100%; }
/* The same height as a chip, so the + reads as the next one in the row. */
.mb-add {
  display: grid; place-items: center; width: 22px; height: 22px; padding: 0;
  border: 0; border-radius: var(--edge-sm); cursor: pointer;
  background: var(--hover-strong); color: var(--text-2);
  transition: color var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .mb-add:hover { color: var(--text-strong); }
}

/* Kick and Ban: quiet until you reach for them, then the red they mean. */
.mb-acts { flex: none; display: flex; gap: 2px; margin-left: auto; }
.mb-act {
  display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
  border: 0; border-radius: var(--edge-md); cursor: pointer;
  background: none; color: var(--text-3); transition: color var(--dur-1) var(--ease-out);
}
.mb-act:focus-visible { color: var(--danger-text); }
@media (hover: hover) and (pointer: fine) {
  .mb-act:hover { color: var(--danger-text); }
}

/* Phone: the roles go under the name, lined up with it, and the + is a full
   44px target. */
@media (max-width: 768px) {
  .mb-row { flex-wrap: wrap; }
  .mb-names { flex: 1 1 0; }
  .mb-chips { order: 1; flex: 1 0 100%; padding-left: 44px; }
  .mb-add { width: 44px; height: 44px; }
  .mb-act { width: 44px; height: 44px; }
}
</style>
