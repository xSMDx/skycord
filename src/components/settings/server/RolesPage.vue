<script setup lang="ts">
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
/**
 * Server Settings → Roles.
 *
 * Backed by /servers/:sid/roles. Every edit is a debounced PATCH, and a
 * refusal is surfaced as a toast rather than swallowed — a silent failure here
 * is someone believing a role is locked down when the server disagreed.
 *
 * The permission list, its grouping and the default @everyone set come from
 * permissionMeta.ts, which a test holds to server/permissions.ts bit for bit.
 * The client never invents a permission or guesses a bit.
 *
 * The one rule worth stating out loud, because it is the surprising one:
 * Administrator grants every permission and still does not reach the owner.
 * That is enforced in resolve()/canActOnMember() on the server; here it is
 * said in the copy and shown in the hierarchy, so nobody has to discover it.
 */
import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { Plus, Search, Trash2, ShieldAlert, Crown, X, UserPlus, GripVertical } from 'lucide-vue-next'
import {
  PERMISSION_META, PERMISSION_UI_GROUPS, ROLE_COLORS, PERMISSION_BIT,
  namesToBits, parseWireBits, canActOnMemberUI, canManageRoleUI,
  type PermissionName,
} from '@/composables/permissionMeta'
import { useApi } from '@/composables/useApi'
import { useServerRoles } from '@/composables/serverRoles'
import { movableIds, moveBefore, moveBy, keepsTop } from '@/composables/roleOrder'
import { PALETTE, flipDeltas, springAnimate } from '@/motion'
import { createRoleSaver, type RoleBody, type RoleField } from '@/composables/roleSaver'
import {
  mergeRemoteRoles, revertFields, canEditRole, canTogglePermission, canCreateRole,
  type EditableRole as Role,
} from '@/composables/roleEditing'
import { useServers, type ServerMember } from '@/composables/useServers'
import Avatar from '@/components/ui/Avatar.vue'
import ConfirmModal from '@/components/modals/ConfirmModal.vue'
import { avatarFor } from '@/composables/useAvatar'
import '@/styles/settingsShared.css'

const props = defineProps<{ serverId: string; isOwner: boolean }>()
const emit = defineEmits<{ toast: [msg: string] }>()
const { createRoleApi, updateRoleApi, deleteRoleApi, reorderRolesApi, setMemberRolesApi } = useApi()
/*
 * The roles come from the shared store, kept live by the role:* socket events,
 * so another moderator's rename, recolour or delete lands here as it happens.
 * The page edits a COPY (`roles` below); the store is what the server last
 * confirmed, which is what a refused edit is put back to.
 */
const { rolesByServer, loadServerRoles, applyRole, removeRole, setOrder } = useServerRoles()
/*
 * Members come from the shared store rather than a fetch of this page's own.
 * One copy means the `member:roles` socket event keeps this tab live for free,
 * and an assignment made here reaches every other surface that reads a rank —
 * the voice moderation rows among them.
 */
const { membersByServer, loadServerMembers, myAccessIn, applyMemberRoles } = useServers()

const loading = ref(true)
const roles = ref<Role[]>([])

const selectedId = ref('')
const selected = computed(() => roles.value.find(r => r.id === selectedId.value) ?? roles.value[0])

/** Highest first, @everyone pinned last — the list IS the hierarchy, and
 *  mergeRemoteRoles keeps it in that order. */
const ordered = computed(() => roles.value)

// ── What the viewer may do ────────────────────────────────────────────────
/*
 * Server Settings opens for every member, so this page is read by people who
 * may change nothing on it. Controls they cannot use are hidden (Create,
 * Delete) or locked (fields and switches), and the page says why, rather than
 * offering every one and toasting the server's refusal afterwards.
 *
 * Presentation only, like every mirror in permissionMeta: the server runs the
 * real check on every request.
 */
const me = computed(() => myAccessIn(props.serverId))
const hasManageRoles = computed(() => !!me.value && (me.value.isOwner
  || (parseWireBits(me.value.permissions) & PERMISSION_BIT.ManageRoles) === PERMISSION_BIT.ManageRoles))
const canCreate = computed(() => canCreateRole(me.value))
const canEditSelected = computed(() => !!selected.value && canEditRole(me.value, selected.value))

// ── Saving ────────────────────────────────────────────────────────────────
/*
 * Every edit is a debounced PATCH, merged per role (roleSaver.ts): a rename
 * typed straight after a permission toggle carries both. A refusal puts the
 * refused fields back to what the server last confirmed, and says so — a
 * silent failure here is someone believing a role is locked down when the
 * server disagreed.
 */
const saver = createRoleSaver({
  delay: 400,
  send: (rid, body) => updateRoleApi(props.serverId, rid, body),
  onSaved: role => applyRole(props.serverId, role),
  onError: (rid, body, e: any) => {
    const confirmed = rolesByServer.value[props.serverId]?.find(r => r.id === rid)
    const local = roles.value.find(r => r.id === rid)
    if (confirmed && local) revertFields(local, confirmed, Object.keys(body) as RoleField[], saver.unsettled(rid))
    emit('toast', e?.message || 'That change did not save')
  },
})
// Closing the page must not lose an edit still waiting out the debounce.
onBeforeUnmount(() => saver.flushAll())

const save = (r: Role, body: RoleBody) => {
  if (!canEditRole(me.value, r)) return
  saver.save(r.id, body)
}

/*
 * Server truth in, without undoing what is being typed: fields this page has
 * not finished saving keep the page's value.
 */
watch(() => rolesByServer.value[props.serverId], remote => {
  if (!remote) return
  // Someone else moved a role: the rows glide to their new places.
  const rects = rowRects()
  // Deleted elsewhere: an edit still queued for it has nowhere to go.
  const still = new Set(remote.map(r => r.id))
  for (const r of roles.value) if (!still.has(r.id)) saver.forget(r.id)
  const merged = mergeRemoteRoles(roles.value, remote, saver.unsettled)
  // A reorder is in flight: fields follow the server but the order stays the
  // one on screen, or the rows would snap back and jump again at the answer.
  roles.value = ordering.value ? keepOrder(merged, roles.value) : merged
  if (!roles.value.some(r => r.id === selectedId.value)) selectedId.value = roles.value[0]?.id ?? ''
  void glide(rects)
}, { immediate: true, flush: 'pre' })

onMounted(async () => {
  try {
    // Fetched fresh on every open: the store is only live for as long as its
    // events have been arriving, and this is the screen that edits roles.
    await loadServerRoles(props.serverId)
  } catch (e: any) {
    emit('toast', e?.message || 'Could not load roles')
  } finally {
    loading.value = false
  }
  // Separate from the roles fetch so a member-list failure cannot blank the
  // page: Display and Permissions do not need it. Skipped when the store
  // already holds the list, which it usually does — the server panel loads it.
  if (!membersByServer.value[props.serverId]) {
    try { await loadServerMembers(props.serverId) }
    catch (e: any) { emit('toast', e?.message || 'Could not load members') }
  }
})

const createRole = async () => {
  try {
    const { role } = await createRoleApi(props.serverId, { name: 'new role' })
    applyRole(props.serverId, role)
    selectedId.value = role.id
    tab.value = 'display'
  } catch (e: any) {
    emit('toast', e?.message || 'Could not create that role')
  }
}

/** The role the Delete button asked about; the dialog is open while it is set. */
const confirmDelete = ref<Role | null>(null)
const deleting = ref(false)

const deleteRole = async (r: Role) => {
  if (r.base || deleting.value) return
  deleting.value = true
  try {
    await deleteRoleApi(props.serverId, r.id)
    saver.forget(r.id)
    removeRole(props.serverId, r.id)
  } catch (e: any) {
    emit('toast', e?.message || 'Could not delete that role')
  } finally {
    deleting.value = false
    confirmDelete.value = null
  }
}

const rename = (r: Role, name: string) => { r.name = name; save(r, { name }) }
const recolor = (r: Role, color: string | null) => { r.color = color; save(r, { color }) }
const setFlag = (r: Role, key: 'hoist' | 'mentionable', v: boolean) => {
  r[key] = v; save(r, { [key]: v })
}

// ── Reordering ────────────────────────────────────────────────────────────
/*
 * Position is authority, so a reorder is sent to the server and the screen is
 * only trusted once it answers: the rows move at once (optimistic), the PUT
 * confirms with the full list, and a refusal puts the previous order back.
 *
 * Drag uses the browser's own drag and drop, as the channel sidebar does; Alt+↑
 * and Alt+↓ on a focused row are the keyboard way. The rows glide to their new
 * places (FLIP on transform only, never height or top), for your own move, a
 * refused one put back, and one made by another moderator.
 */
const movable = computed(() => movableIds(me.value, roles.value))
/** Every role but @everyone, highest first: the list the endpoint takes. */
const orderIds = computed(() => roles.value.filter(r => !r.base).map(r => r.id))
const listEl = ref<HTMLElement | null>(null)

/** Where each role row is on screen right now, by role id. */
const rowRects = (): Map<string, DOMRect> => {
  const rects = new Map<string, DOMRect>()
  listEl.value?.querySelectorAll<HTMLElement>('.rl-role[data-id]').forEach(el => {
    rects.set(el.dataset.id!, el.getBoundingClientRect())
  })
  return rects
}

/** After the DOM updated, slide every row that moved from where it was (`before`). */
const glide = async (before: Map<string, DOMRect>) => {
  await nextTick()
  listEl.value?.querySelectorAll<HTMLElement>('.rl-role[data-id]').forEach(el => {
    const was = before.get(el.dataset.id!)
    if (!was) return
    const [{ dy }] = flipDeltas([was], [el.getBoundingClientRect()])
    if (Math.abs(dy) < 0.5) return
    const a = springAnimate(el, [{ transform: `translate(0, ${dy}px)` }, { transform: 'none' }], PALETTE.tile)
    a.finished.then(() => a.cancel(), () => {})
  })
}

/** Show a new order, with the rows gliding there. */
const reflow = (next: Role[]) => {
  const before = rowRects()
  roles.value = next
  return glide(before)
}

const ordering = ref(false)
/** `list` in the order `like` has it; roles `like` lacks go before @everyone. */
const keepOrder = (list: Role[], like: Role[]): Role[] => {
  const at = new Map(like.map((r, i) => [r.id, i]))
  const rank = (r: Role) => (r.base ? Infinity : at.get(r.id) ?? like.length)
  return [...list].sort((a, b) => rank(a) - rank(b))
}
const commitOrder = async (ids: string[]) => {
  const cur = orderIds.value
  // One write at a time: the server refuses an order built on a stale list.
  if (ordering.value || ids.join() === cur.join() || !keepsTop(cur, ids, movable.value)) return
  ordering.value = true
  const byId = new Map(roles.value.map(r => [r.id, r]))
  void reflow([...ids.map(id => byId.get(id)!), ...roles.value.filter(r => r.base)])
  try {
    const { roles: confirmed } = await reorderRolesApi(props.serverId, ids)
    setOrder(props.serverId, confirmed)
  } catch (e: any) {
    // Back to what the store holds NOW, not to a snapshot from before the move:
    // a remote reorder may have landed while this one was in flight.
    ordering.value = false
    const confirmed = rolesByServer.value[props.serverId]
    if (confirmed) void reflow(mergeRemoteRoles(roles.value, confirmed, saver.unsettled))
    if (e?.status === 409) {
      void loadServerRoles(props.serverId).catch(() => {})
      emit('toast', 'Someone changed the roles — refreshed')
    } else {
      emit('toast', e?.message || 'Could not reorder the roles')
    }
  } finally {
    ordering.value = false
  }
}

/** Alt+↑ / Alt+↓ on a focused row. Focus stays on the row it moved. */
const nudge = async (r: Role, delta: -1 | 1) => {
  const ids = moveBy(orderIds.value, r.id, delta, movable.value)
  if (!ids) return
  void commitOrder(ids)
  await nextTick()
  listEl.value?.querySelector<HTMLElement>(`.rl-role[data-id="${r.id}"] .rl-role-btn`)?.focus()
}

const dragId = ref('')
/** The role the insertion line sits above; null = last; undefined = nowhere. */
const dropBefore = ref<string | null | undefined>(undefined)
/** The row that carries the line: @everyone's row stands for "last". */
const dropLineId = computed(() => {
  if (dropBefore.value === undefined) return ''
  return dropBefore.value ?? roles.value.find(r => r.base)?.id ?? ''
})

const onDragStart = (e: DragEvent, r: Role) => {
  if (!movable.value.has(r.id)) { e.preventDefault(); return }
  dragId.value = r.id
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id) }
}
const onDragOver = (e: DragEvent, r: Role) => {
  if (!dragId.value) return
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  let target: string | null | undefined
  if (r.base) target = null
  else if (!movable.value.has(r.id)) target = undefined
  else {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const ids = orderIds.value
    target = (e.clientY - box.top) < box.height / 2 ? r.id : ids[ids.indexOf(r.id) + 1] ?? null
  }
  // A drop that changes nothing gets no line, so the line never promises a move.
  const same = target !== undefined && moveBefore(orderIds.value, dragId.value, target).join() === orderIds.value.join()
  dropBefore.value = same ? undefined : target
}
const onDrop = () => {
  const id = dragId.value
  const target = dropBefore.value
  endDrag()
  if (id && target !== undefined) void commitOrder(moveBefore(orderIds.value, id, target))
}
const endDrag = () => { dragId.value = ''; dropBefore.value = undefined }

// ── Editor ────────────────────────────────────────────────────────────────
const tab = ref<'display' | 'perms' | 'members'>('display')
const search = ref('')

/** Groups with their permissions filtered by the search box; empty ones drop. */
const visibleGroups = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return PERMISSION_UI_GROUPS
  return PERMISSION_UI_GROUPS
    .map(g => ({
      label: g.label,
      perms: g.perms.filter(p =>
        PERMISSION_META[p].label.toLowerCase().includes(q) ||
        PERMISSION_META[p].desc.toLowerCase().includes(q)),
    }))
    .filter(g => g.perms.length)
})

const grantedCount = computed(() => selected.value?.perms.size ?? 0)

const toggle = (p: PermissionName) => {
  const r = selected.value
  if (!r || !canTogglePermission(me.value, r, p)) return
  r.perms.has(p) ? r.perms.delete(p) : r.perms.add(p)
  // Rebuilt so Vue sees a new Set; mutating one in place is not reactive.
  r.perms = new Set(r.perms)
  save(r, { permissions: namesToBits(r.perms) })
}

/**
 * Administrator is a shorthand for every other bit, so once it is on the rest
 * are academic — resolve() returns ALL_PERMISSIONS regardless. Showing them as
 * individually off would be a lie about what the role can do.
 */
const isAdmin = computed(() => !!selected.value?.perms.has('Administrator'))
const effectivelyOn = (p: PermissionName) =>
  isAdmin.value || !!selected.value?.perms.has(p)

// ── Members ───────────────────────────────────────────────────────────────
const members = computed<ServerMember[]>(() => membersByServer.value[props.serverId] ?? [])
const membersLoaded = computed(() => !!membersByServer.value[props.serverId])

/** Holders per role id, counted once rather than once per row. */
const holderCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const m of members.value) for (const id of m.roles) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
})
/** @everyone is held by every member by definition, so its count is the roster. */
const countFor = (r: Role) => (r.base ? members.value.length : holderCounts.value.get(r.id) ?? 0)

/** The delete dialog's body. The count is left out until the roster is loaded, so it is never a wrong 0. */
const deleteMessage = computed(() => {
  const tail = "They lose what it grants, and this can't be undone."
  const r = confirmDelete.value
  if (!r || !membersLoaded.value) return tail
  const n = countFor(r)
  return `${n === 1 ? '1 person has this role.' : `${n} people have this role.`} ${tail}`
})

const nameOf = (m: ServerMember) => m.displayName || m.username
const matches = (m: ServerMember, q: string) =>
  !q || nameOf(m).toLowerCase().includes(q) || m.username.toLowerCase().includes(q)
const byName = (a: ServerMember, b: ServerMember) => nameOf(a).localeCompare(nameOf(b))

const memberQuery = ref('')
const picking = ref(false)
const pickQuery = ref('')
// A picker left open across a role switch would offer the next role's
// candidates under a heading the person never read.
watch(selectedId, () => { picking.value = false; pickQuery.value = ''; memberQuery.value = '' })

/** May the viewer hand this role out, or take it away, at all? */
const canManageSelected = computed(() =>
  !!selected.value && !selected.value.base && canManageRoleUI(me.value, selected.value.position))

/**
 * May the viewer change THAT member's roles? Mirrors setMemberRoles.
 *
 * The owner may edit anyone, themselves included. Anyone else needs Manage
 * Roles, must outrank the member, and never reaches the owner — which is
 * exactly canActOnMemberUI, already parity-tested against the server. The owner
 * editing their own roles is the one case it refuses and the server allows,
 * hence the `isOwner ||`.
 */
const canEditMember = (m: ServerMember) =>
  !!me.value && (me.value.isOwner || canActOnMemberUI(me.value, m, 'ManageRoles'))

const holders = computed(() => {
  const r = selected.value
  if (!r || r.base) return []
  const q = memberQuery.value.trim().toLowerCase()
  return members.value.filter(m => m.roles.includes(r.id) && matches(m, q)).sort(byName)
})

/** Picker rows shown at once. Past this it is a list to scroll, not a choice. */
const PICK_LIMIT = 50
const eligible = computed(() => {
  const r = selected.value
  if (!r || r.base || !canManageSelected.value) return []
  return members.value.filter(m => !m.roles.includes(r.id) && canEditMember(m))
})
const pickMatches = computed(() => {
  const q = pickQuery.value.trim().toLowerCase()
  return eligible.value.filter(m => matches(m, q)).sort(byName)
})
const candidates = computed(() => pickMatches.value.slice(0, PICK_LIMIT))
/** Matches cut by the cap — said out loud rather than silently dropped. */
const hiddenCandidates = computed(() => Math.max(0, pickMatches.value.length - PICK_LIMIT))

/** The rank a set of roles gives, from the positions this page already holds. */
const rankOf = (ids: string[]) => {
  const ps = ids
    .map(id => roles.value.find(r => r.id === id)?.position)
    .filter((p): p is number => p !== undefined)
  return ps.length ? Math.max(...ps) : -1
}

/** Member ids with a write in flight — a second click must not race the first. */
const busy = ref(new Set<string>())

/*
 * One write, optimistic.
 *
 * The row moves as the click lands and the server's answer corrects it — the
 * same bargain as every other edit on this page. The rollback restores what was
 * captured BEFORE, rather than re-deriving it from a store the optimistic write
 * has already changed.
 *
 * `next` is the member's FULL role list, because setMemberRoles replaces rather
 * than merges. It is built from their live roles, which the socket keeps
 * current, so two moderators colliding on one member have a one-round-trip
 * window rather than an unbounded one.
 */
const writeRoles = async (m: ServerMember, next: string[]) => {
  if (busy.value.has(m.id)) return
  const before = [...m.roles]
  const beforeRank = m.highestPosition
  busy.value = new Set(busy.value).add(m.id)
  applyMemberRoles(props.serverId, m.id, next, rankOf(next))
  try {
    const res = await setMemberRolesApi(props.serverId, m.id, next)
    applyMemberRoles(props.serverId, m.id, res.roles, res.highestPosition)
  } catch (e: any) {
    applyMemberRoles(props.serverId, m.id, before, beforeRank)
    emit('toast', e?.message || 'That change did not save')
  } finally {
    const s = new Set(busy.value); s.delete(m.id); busy.value = s
  }
}

const addToRole = (m: ServerMember) => {
  const r = selected.value
  if (r && !m.roles.includes(r.id)) void writeRoles(m, [...m.roles, r.id])
}
const removeFromRole = (m: ServerMember) => {
  const r = selected.value
  if (r) void writeRoles(m, m.roles.filter(id => id !== r.id))
}
</script>

<template>
  <div class="rl">
    <h1 class="st-page-title">Roles</h1>
    <p class="st-page-sub">
      Roles group people and decide what they can do. Position is authority —
      a role can only be managed by someone holding a role above it.
    </p>

    <!--
      Said to non-owners specifically. The owner can manage every role; anyone
      else can only manage roles BELOW their own highest one, which is the part
      people are surprised by — including administrators, who hold every
      permission and still cannot touch the owner.
    -->
    <div v-if="!props.isOwner && hasManageRoles" class="rl-tbd rl-rank">
      <Crown :size="15" :stroke-width="2.25" class="rl-rank-ic" />
      <span>
        You are not the owner of this server, so you will only be able to manage
        roles below your own highest one. Administrator does not change that,
        and nobody outranks the owner.
      </span>
    </div>

    <div v-if="loading" class="st-hint">Loading roles…</div>

    <div class="rl-stage">
      <!-- ── The hierarchy ── -->
      <aside class="rl-list">
        <button v-if="canCreate" class="st-btn st-btn--primary rl-new" @click="createRole">
          <Plus :size="15" :stroke-width="2.25" /> Create role
        </button>

        <ul ref="listEl" class="rl-roles">
          <li
            v-for="r in ordered" :key="r.id"
            class="rl-role"
            :class="{ on: r.id === selectedId, base: r.base, dragging: dragId === r.id }"
            :data-id="r.id"
            :draggable="movable.has(r.id)"
            @dragstart="onDragStart($event, r)"
            @dragover.prevent="onDragOver($event, r)"
            @drop.prevent="onDrop"
            @dragend="endDrag"
          >
            <div v-if="dropLineId === r.id" class="rl-drop-line" aria-hidden="true" />
            <button
              class="rl-role-btn" @click="selectedId = r.id"
              @keydown.alt.up.prevent="nudge(r, -1)"
              @keydown.alt.down.prevent="nudge(r, 1)"
            >
              <GripVertical v-if="movable.has(r.id)" :size="14" :stroke-width="2" class="rl-grip" aria-hidden="true" />
              <span v-else class="rl-grip rl-grip-fixed" aria-hidden="true" />
              <span class="rl-dot" :style="{ background: r.color || 'var(--text-faint)' }" />
              <span class="rl-role-name" :style="{ color: r.color || undefined }">{{ r.name }}</span>
              <!-- A dash until the member list arrives: a 0 shown before then
                   would read as a fact rather than as "not loaded yet". -->
              <span class="rl-role-count">{{ membersLoaded ? countFor(r) : '—' }}</span>
            </button>
          </li>
        </ul>

        <p class="rl-listnote">
          Highest role first. Drag a role, or press Alt+Up or Alt+Down on it, to change its rank. @everyone stays at the bottom, under every other role.
        </p>
      </aside>

      <!-- ── The role ── -->
      <section v-if="selected" class="rl-editor">
        <header class="rl-head">
          <span class="rl-dot rl-dot-lg" :style="{ background: selected.color || 'var(--text-faint)' }" />
          <h2 class="rl-head-name">{{ selected.name }}</h2>
          <button
            v-if="!selected.base && canEditSelected"
            class="st-btn st-btn--danger st-btn--sm rl-del"
            @click="confirmDelete = selected"
          >
            <Trash2 :size="14" :stroke-width="2" /> Delete
          </button>
        </header>

        <!-- Said once, above every tab: a page of locked controls with no
             reason given reads as broken, not as the hierarchy at work. -->
        <p v-if="!selected.base && !canEditSelected" class="rl-tbd rl-mem-note">
          <template v-if="hasManageRoles">
            This role sits at or above your own highest role, so you can see what
            it allows and who holds it, but not change either.
          </template>
          <template v-else>
            Changing roles needs Manage Roles. You can still see what each role
            allows and who holds it.
          </template>
        </p>
        <p v-else-if="selected.base && !canEditSelected" class="rl-tbd rl-mem-note">
          Changing what everyone can do needs Manage Roles and a role of your own.
        </p>

        <nav class="rl-tabs" aria-label="Role sections">
          <button class="rl-tab" :class="{ on: tab === 'display' }" @click="tab = 'display'">Display</button>
          <button class="rl-tab" :class="{ on: tab === 'perms' }" @click="tab = 'perms'">
            Permissions <span class="rl-tabnum">{{ isAdmin ? 'all' : grantedCount }}</span>
          </button>
          <button class="rl-tab" :class="{ on: tab === 'members' }" @click="tab = 'members'">
            Members <span class="rl-tabnum">{{ membersLoaded ? countFor(selected) : '—' }}</span>
          </button>
        </nav>

        <!-- ── Display ── -->
        <div v-if="tab === 'display'" class="rl-pane">
          <template v-if="selected.base">
            <p class="st-hint">
              @everyone is the role every member has. It cannot be renamed,
              coloured or moved — it is the floor everything else sits on. Its
              permissions are still yours to set, under Permissions.
            </p>
          </template>

          <template v-else>
            <label class="st-label" for="rl-name">Role name</label>
            <input
              id="rl-name" class="st-input" maxlength="100"
              :value="selected.name" :disabled="!canEditSelected"
              @input="rename(selected, ($event.target as HTMLInputElement).value)"
            />

            <hr class="st-hr" />

            <span class="st-label">Role colour</span>
            <p class="st-hint">
              Shown on this role's chips and @mentions. Coloured names in the member list are coming soon.
            </p>
            <div class="rl-swatches" role="radiogroup" aria-label="Role colour">
              <button
                class="rl-swatch rl-swatch-none" :class="{ on: !selected.color }"
                role="radio" :aria-checked="!selected.color" aria-label="No colour"
                :disabled="!canEditSelected"
                @click="recolor(selected, null)"
              />
              <button
                v-for="c in ROLE_COLORS" :key="c"
                class="rl-swatch" :class="{ on: selected.color === c }"
                role="radio" :aria-checked="selected.color === c" :aria-label="`Colour ${c}`"
                :style="{ background: c }"
                :disabled="!canEditSelected"
                @click="recolor(selected, c)"
              />
            </div>

            <hr class="st-hr" />

            <div class="st-card">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Show members separately <span class="rl-soon">Soon</span></span>
                  <span class="st-field-value muted">
                    Members with this role get their own heading in the member
                    list, above everyone without it.
                  </span>
                </div>
                <ToggleSwitch :model-value="selected.hoist" label="Show members separately" disabled />
              </div>
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Allow anyone to @mention this role</span>
                  <span class="st-field-value muted">
                    Off, only people who can mention @everyone can ping it.
                  </span>
                </div>
                <ToggleSwitch :model-value="selected.mentionable" label="Allow anyone to mention this role" :disabled="!canEditSelected" @update:model-value="setFlag(selected, 'mentionable', !selected.mentionable)" />
              </div>
            </div>
          </template>
        </div>

        <!-- ── Permissions ── -->
        <div v-else-if="tab === 'perms'" class="rl-pane">
          <div class="rl-search">
            <Search :size="15" :stroke-width="2" class="rl-search-ic" />
            <input
              v-model="search" class="st-input rl-search-in"
              placeholder="Search permissions" aria-label="Search permissions"
            />
          </div>

          <!-- Stated where the consequence is, not only in the flag's own row. -->
          <div v-if="isAdmin" class="rl-admin">
            <ShieldAlert :size="16" :stroke-width="2" class="rl-admin-ic" />
            <div>
              <strong>This role has Administrator.</strong>
              Every permission below is granted whether its switch looks on or
              not, and channel-level overrides are bypassed.
              <span class="rl-admin-owner">
                <Crown :size="12" :stroke-width="2.25" />
                It still does not reach the server owner — an administrator
                cannot kick, ban or edit them.
              </span>
            </div>
          </div>

          <template v-for="g in visibleGroups" :key="g.label">
            <h3 class="st-section">{{ g.label }}</h3>
            <div class="st-card">
              <div v-for="p in g.perms" :key="p" class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label" :class="{ danger: PERMISSION_META[p].danger }">
                    {{ PERMISSION_META[p].label }}
                    <!-- The flag list is modelled on Discord's so the vocabulary
                         is familiar from day one, but a row can outrun the thing
                         it governs in two different ways. "Soon" means no feature
                         exists. "Not enforced" means the feature works and this
                         bit does not gate it — the worse of the two, because it
                         is the one that looks like it took effect. -->
                    <span v-if="PERMISSION_META[p].soon" class="rl-soon">Soon</span>
                    <span v-else-if="PERMISSION_META[p].unenforced" class="rl-soon rl-unenf">Not enforced</span>
                    <!-- Advisory works, so it is labelled but never disabled. -->
                    <span v-else-if="PERMISSION_META[p].advisory" class="rl-soon rl-advis">App-enforced</span>
                  </span>
                  <span class="st-field-value muted">{{ PERMISSION_META[p].desc }}</span>
                </div>
                <ToggleSwitch
                  :disabled="PERMISSION_META[p].soon || PERMISSION_META[p].unenforced || !canTogglePermission(me, selected, p)"
                  :model-value="effectivelyOn(p)"
                  :class="{ implied: isAdmin && p !== 'Administrator' }"
                  :label="PERMISSION_META[p].label"
                  @update:model-value="toggle(p)"
                />
              </div>
            </div>
          </template>

          <p v-if="!visibleGroups.length" class="st-hint">
            No permission matches “{{ search }}”.
          </p>
        </div>

        <!-- ── Members ── -->
        <div v-else class="rl-pane">
          <!-- @everyone: nothing to list and nothing to change. Kept rather than
               hidden, so the empty tab explains itself instead of looking broken. -->
          <p v-if="selected.base" class="rl-tbd rl-mem-note">
            Every member of the server holds @everyone automatically{{ membersLoaded
              ? ` — ${members.length} ${members.length === 1 ? 'person' : 'people'} right now` : '' }}.
            It cannot be given or taken away, which is what makes it the floor every
            other role sits on.
          </p>

          <template v-else>
            <div class="rl-mem-head">
              <div class="rl-search rl-mem-search">
                <Search :size="15" :stroke-width="2" class="rl-search-ic" />
                <input
                  v-model="memberQuery" class="st-input rl-search-in"
                  placeholder="Search members" :aria-label="`Search members with ${selected.name}`"
                />
              </div>
              <button
                v-if="canManageSelected"
                class="st-btn st-btn--primary st-btn--sm" type="button"
                :aria-expanded="picking" @click="picking = !picking"
              >
                <UserPlus :size="14" :stroke-width="2.25" /> Add members
              </button>
            </div>

            <!-- Inline, the same shape as the Private-channel access list: no
                 second modal stacked on the settings one. It stays open after an
                 add, since giving a role to several people is the common case. -->
            <div v-if="picking && canManageSelected" class="rl-picker">
              <div class="rl-search rl-pick-search">
                <Search :size="15" :stroke-width="2" class="rl-search-ic" />
                <input
                  v-model="pickQuery" class="st-input rl-search-in"
                  placeholder="Find someone to add" aria-label="Find a member to add to this role"
                />
              </div>
              <ul class="rl-cands">
                <li v-for="m in candidates" :key="m.id">
                  <button class="rl-cand" type="button" :disabled="busy.has(m.id)" @click="addToRole(m)">
                    <Avatar :src="avatarFor(m.username, m.avatar)" :crop="m.avatarCrop" :size="24" :alt="nameOf(m)" />
                    <span class="rl-cand-name">{{ nameOf(m) }}</span>
                    <span class="rl-cand-user">{{ m.username }}</span>
                    <Plus :size="14" :stroke-width="2.25" class="rl-cand-add" />
                  </button>
                </li>
                <li v-if="!candidates.length" class="empty rl-empty">
                  <template v-if="pickQuery.trim()">Nobody matches “{{ pickQuery.trim() }}”.</template>
                  <template v-else>
                    Nobody left to add. Members whose highest role is at or above
                    yours are not listed — their roles are not yours to change.
                  </template>
                </li>
                <li v-if="hiddenCandidates" class="empty rl-empty">
                  {{ hiddenCandidates }} more — keep typing to narrow it down.
                </li>
              </ul>
            </div>

            <div v-if="!membersLoaded" class="st-hint">Loading members…</div>
            <ul v-else-if="holders.length" class="rl-members">
              <li v-for="m in holders" :key="m.id" class="rl-member">
                <Avatar :src="avatarFor(m.username, m.avatar)" :crop="m.avatarCrop" :size="32" :alt="nameOf(m)" />
                <div class="rl-member-names">
                  <span class="rl-member-name">
                    <span class="rl-member-name-text">{{ nameOf(m) }}</span>
                    <Crown v-if="m.isOwner" :size="13" :stroke-width="2.25" class="rl-member-crown" aria-label="Server owner" />
                  </span>
                  <span class="rl-member-user">{{ m.username }}</span>
                </div>
                <button
                  v-if="canManageSelected && canEditMember(m)"
                  class="rl-member-x" type="button"
                  :disabled="busy.has(m.id)"
                  :title="`Remove from ${selected.name}`"
                  :aria-label="`Remove ${nameOf(m)} from ${selected.name}`"
                  @click="removeFromRole(m)"
                >
                  <X :size="15" :stroke-width="2.25" />
                </button>
              </li>
            </ul>
            <p v-else class="st-hint">
              <template v-if="memberQuery.trim()">Nobody with this role matches “{{ memberQuery.trim() }}”.</template>
              <template v-else>
                Nobody holds {{ selected.name }} yet.<template v-if="canManageSelected"> Use Add members to give it to someone.</template>
              </template>
            </p>
          </template>
        </div>
      </section>
    </div>

    <ConfirmModal v-if="confirmDelete" danger
      :title="`Delete “${confirmDelete.name}”?`"
      :message="deleteMessage"
      confirm-label="Delete role"
      :busy="deleting"
      @confirm="deleteRole(confirmDelete)"
      @close="confirmDelete = null"
    />
  </div>
</template>

<style scoped>
.rl-stage { display: flex; gap: 32px; align-items: flex-start; }

/* ── The banner ── */
.rl-rank { color: var(--text-1); }
.rl-rank-ic { color: var(--text-3); flex: none; margin-top: 1px; }
.rl-tbd {
  display: flex; align-items: flex-start; gap: 10px;
  background: var(--bg-panel); border-radius: var(--edge-lg);
  padding: 12px 14px; margin-bottom: 24px;
  font-size: 13px; line-height: 1.5; color: var(--text-2); max-width: 78ch;
}

/* ── Hierarchy list ── */
.rl-list { width: 260px; flex: none; position: sticky; top: 0; }
.rl-new { width: 100%; margin-bottom: 12px; }
.rl-roles { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rl-role { border-radius: var(--edge-md); position: relative; }
.rl-role.dragging { opacity: .4; }
.rl-role[draggable="true"] .rl-role-btn { cursor: grab; }
.rl-grip { flex: none; color: var(--text-faint); }
/* The insertion point, like the channel list's: a line that marks the gap
   without adding one, and never sits between the pointer and the row. */
.rl-drop-line {
  position: absolute; left: 4px; right: 4px; top: -2px; height: 0;
  border-top: 2px solid var(--accent); border-radius: 2px; pointer-events: none;
}
.rl-role-btn {
  display: flex; align-items: center; gap: 9px;
  width: 100%; padding: 9px 10px; border-radius: var(--edge-md);
  background: none; border: none; cursor: pointer; font-family: inherit;
  font-size: 14.5px; color: var(--text-2); text-align: left;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
              transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .rl-role-btn:hover { background: var(--hover); color: var(--text-strong); }
}
.rl-role-btn:active { transform: scale(.99); }
/* Neutral fill + hairline ring, the same "you are here" the nav rails use. */
.rl-role.on .rl-role-btn {
  background: var(--active-bg);
  box-shadow: inset 0 0 0 1px var(--active-ring);
  color: var(--text-strong);
}
.rl-grip-fixed { width: 14px; flex: none; }   /* keeps @everyone's text aligned */
.rl-dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
.rl-dot-lg { width: 16px; height: 16px; }
.rl-role-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-role-count { font-size: 12px; color: var(--text-faint); font-variant-numeric: tabular-nums; }
.rl-listnote { font-size: 12px; color: var(--text-faint); line-height: 1.5; margin-top: 12px; }

/* ── Editor ── */
.rl-editor { flex: 1; min-width: 0; }
.rl-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
/* Not Chakra Petch: the role's own name, typed by whoever made it — identity,
   like .cd-title and .chat-title, not a heading the app wrote. */
.rl-head-name { font-family: var(--font-ui);
                font-size: 19px; font-weight: 700; color: var(--text-strong); margin: 0; flex: 1; min-width: 0;
                overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-del { flex: none; }

.rl-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--divider); margin-bottom: 20px; }
.rl-tab {
  display: flex; align-items: center; gap: 7px;
  padding: 9px 13px; background: none; border: none; cursor: pointer; font-family: inherit;
  font-size: 14.5px; font-weight: 500; color: var(--text-3);
  /* The underline is drawn on the tab, not on a sliding pill: the tab strip is
     three items and a moving indicator would be motion for its own sake. */
  border-bottom: 2px solid transparent; margin-bottom: -1px;
  transition: color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .rl-tab:hover { color: var(--text-1); }
}
.rl-tab.on { color: var(--text-strong); border-bottom-color: var(--text-strong); }
.rl-tabnum {
  font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: var(--edge-pill);
  background: var(--hover-strong); color: var(--text-2);
}

/* ── Colour swatches ── */
.rl-swatches { display: flex; flex-wrap: wrap; gap: 9px; }
.rl-swatch {
  width: 40px; height: 40px; border-radius: var(--edge-lg); border: none; cursor: pointer; padding: 0;
  box-shadow: inset 0 0 0 1px var(--border);
  transition: box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .rl-swatch:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--active-ring); }
}
.rl-swatch:active:not(:disabled) { transform: scale(.94); }
/* Locked: the chosen ring still shows which colour it is, nothing invites a click. */
.rl-swatch:disabled { cursor: not-allowed; opacity: .5; }
.rl-swatch.on:disabled { opacity: 1; }
/* Offset ring in a neutral colour — an accent ring vanishes against a swatch
   that happens to be near the accent's own hue. */
.rl-swatch.on { box-shadow: 0 0 0 2px var(--bg-raised), 0 0 0 4px var(--text-strong); }
.rl-swatch-none {
  background: var(--bg-input);
  /* A slash, so "no colour" reads as a choice rather than a missing swatch. */
  background-image: linear-gradient(135deg, transparent 44%, var(--danger) 44%, var(--danger) 56%, transparent 56%);
}

/* ── Permissions ── */
.rl-search { position: relative; margin-bottom: 18px; max-width: 420px; }
.rl-search-ic { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--text-faint); }
.rl-search-in { padding-left: 34px; }

/* ── Members ── */
.rl-mem-note { margin-bottom: 16px; }
.rl-mem-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
.rl-mem-search { flex: 1; margin-bottom: 0; }

.rl-picker { background: var(--bg-input); border-radius: var(--edge-lg); padding: 10px; margin-bottom: 16px; }
.rl-pick-search { max-width: none; margin-bottom: 8px; }
.rl-cands { list-style: none; margin: 0; padding: 0; max-height: 280px; overflow-y: auto; }
.rl-cand {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 6px 8px; border: 0; border-radius: var(--edge-md); background: none;
  color: var(--text-2); font: inherit; text-align: left; cursor: pointer;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.rl-cand:hover:not(:disabled) { background: var(--hover); color: var(--text-strong); }
.rl-cand:disabled { opacity: .5; cursor: default; }
.rl-cand-name { font-size: 14px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-cand-user { font-size: 12px; color: var(--text-faint); margin-right: auto; white-space: nowrap; }
/* The + only confirms what the row does once you are on it; permanently lit, a
   column of fifty identical glyphs is noise. */
.rl-cand-add { color: var(--text-faint); flex: none; opacity: 0; transition: opacity var(--dur-1) var(--ease-out); }
.rl-cand:hover .rl-cand-add, .rl-cand:focus-visible .rl-cand-add { opacity: 1; }
.rl-empty { padding: 8px; }

.rl-members { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rl-member {
  display: flex; align-items: center; gap: 12px;
  padding: 8px 10px; border-radius: var(--edge-lg);
  transition: background var(--dur-1) var(--ease-out);
}
.rl-member:hover { background: var(--hover); }
.rl-member-names { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.rl-member-name { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; color: var(--text-strong); }
.rl-member-name-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-member-user { font-size: 12px; color: var(--text-faint); }
.rl-member-crown { color: var(--warning); flex: none; }
.rl-member-x {
  display: grid; place-items: center; width: 28px; height: 28px; flex: none;
  border: 0; border-radius: var(--edge-md); background: none; color: var(--text-faint); cursor: pointer;
  opacity: 0;
  transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
              background var(--dur-1) var(--ease-out);
}
.rl-member:hover .rl-member-x, .rl-member-x:focus-visible { opacity: 1; }
.rl-member-x:hover:not(:disabled) { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 14%, transparent); }
.rl-member-x:disabled { cursor: default; opacity: .4; }
/* Hover does not exist on a touch screen, so a control revealed on hover is a
   control that cannot be found there. Always shown when there is no hover. */
@media (hover: none) {
  .rl-member-x, .rl-cand-add { opacity: 1; }
}
.rl-soon {
  display: inline-block; margin-left: 8px; vertical-align: 1px;
  font-size: 10px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  padding: 2px 6px; border-radius: var(--edge-sm);
  background: var(--hover-strong); color: var(--text-3);
}
/* Warmer than "Soon": this one is a live gap, not a roadmap note. */
.rl-unenf { background: rgba(var(--warning-rgb), .22); color: var(--warning-text); }
/* Cool, not warm — this one is a caveat on something that works, not a gap. */
.rl-advis { background: rgba(var(--accent-rgb), .2); color: var(--accent-text); }
.st-field-label.danger { color: var(--danger-text); }

.rl-admin {
  display: flex; align-items: flex-start; gap: 10px;
  background: rgba(var(--danger-rgb), .10); box-shadow: inset 0 0 0 1px rgba(var(--danger-rgb), .28);
  border-radius: var(--edge-lg); padding: 12px 14px; margin-bottom: 20px;
  font-size: 13px; line-height: 1.55; color: var(--text-1); max-width: 78ch;
}
.rl-admin-ic { color: var(--danger-text); flex: none; margin-top: 1px; }
.rl-admin-owner { display: flex; align-items: flex-start; gap: 6px; margin-top: 6px; color: var(--text-2); }
.rl-admin-owner svg { flex: none; margin-top: 3px; }
/* Administrator implies the rest, so those switches read as "on because of
   something else" rather than as choices you made. */
.tsw.implied { opacity: .55; }

@media (max-width: 1180px) {
  .rl-stage { flex-direction: column; gap: 24px; }
  .rl-list { width: 100%; position: static; }
}
/* Phone: everything pressable is 44px tall. (The swatches and the member remove
   buttons are the next smallest; the rows and tabs are what a thumb meets first.) */
@media (max-width: 768px) {
  .rl-stage { align-items: stretch; }
  .rl-role-btn { min-height: 44px; }
  .rl-tab { min-height: 44px; }
  .rl-swatch { width: 44px; height: 44px; }
  .rl-member-x { width: 44px; height: 44px; }
  .rl-cand { min-height: 44px; }
}
</style>
