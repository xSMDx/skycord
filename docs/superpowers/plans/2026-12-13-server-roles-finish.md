# Server Roles Finish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish Skycord's role system. Roles can be reordered by drag, set from a member's menu, seen on the profile card and on a Server Settings → Members page, and pinged with `@role`. Deleting a role asks first. Items not built get honest "Soon" labels.

**Architecture:**
- **Server:** one new endpoint (`PUT /servers/:sid/roles/order`) under the existing per-server lock, and a role-mention resolution step at channel send. That step stores role ids on the message and expands them to holders in `Message.mentions`.
- **Client:** small pure modules carry every decision, each with unit tests: `roleOrder.ts`, `memberRolesMenu.ts`, `membersPage.ts` and `roleMentions.ts`. The Vue surfaces call them, and `.vue` files get source tests.

**Tech Stack:** Vue 3 + TypeScript, Express + Socket.IO + Mongoose 8 on MongoDB 4.4 standalone, vitest. Motion uses `src/motion` (`springAnimate`, `PALETTE`, `flipDeltas`).

**Spec:** `docs/superpowers/specs/2026-12-12-server-roles-finish-design.md` (approved 2026-12-13: approach A, reorder glides).

## Global Constraints

- **Server tests:** `source <scratchpad>/testenv.sh && npx vitest run server/__tests__/<file>`. They need the CI env vars and `VOICE_SERVERS_FILE` pointing to a nonexistent file. `VITEST=1` turns rate limits off.
- **Client tests:** `npx vitest run src/...`. The environment is `node`, so `.vue` files are tested by reading their source text.
- **Permission bits:** add none. Bit 31 belongs to music-bot.
- **Client gating:** only `canManageRoleUI` / `canActOnMemberUI` (permissionMeta) and `canEditRole` / `canCreateRole` (roleEditing) decide what to offer.
- **Position writers** run inside `withServerLock(serverId, …)` and read inside it.
- **Copy:** use the spec's exact strings where it gives them. Soon badges use the existing `.rl-soon` style.
- **Motion:** reorder neighbours glide on `PALETTE.tile` (260/28) via FLIP. Chip enter uses `tile` with scale .9→1 and fade. Chip exit squeezes out: scale .92 + fade over 160ms, then neighbours on `tile`. Member-row hover uses `useSharedHighlight` (500/40). Everything goes through `springAnimate` / `tweenAnimate`, so reduced motion snaps.
- **Commits:** on `server-roles` only, each ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A reorder sent from a stale list**, because someone created or deleted a role meanwhile. Expect a 409, a toast, and the list refetched and restored with no half-applied order. Owner: Task 2 (server 409) and Task 3 (client rollback).
2. **A role ping in a message edited afterwards.** Removing `<@&Mods>` drops the Mods holders. Adding `<@&Mods>` in an edit pings nobody new. Owner: Task 8.
3. **`<@&Name>` must not be read as a person mention** by the server's name resolver, the renderer or `mentionsMe`. Owner: Task 8 (server regex) and Task 9 (client render).
4. **Two quick ticks in the Roles ▸ submenu** must leave both roles on the member. Each tick builds the set from the store at click time. Owner: Task 5.
5. **A server you left** must not keep its roles cached or show them on the next open. Owner: Task 1.

---

### Task 1: Groundwork — roles loaded per server, forgotten on leave

**Files:**
- Modify: `src/composables/useServers.ts` (`removeServer`, ~line 334)
- Modify: `src/views/ChatApp.vue` (`enterServer` members block ~3948, `onServerCreated` ~3965)
- Test: `src/composables/__tests__/useServers.test.ts`, `src/composables/__tests__/roleEvents.test.ts` (source assertions)

**Interfaces:**
- Consumes: `useServerRoles()` → `{ rolesByServer, loadServerRoles(sid), forgetServerRoles(sid) }` (exists).
- Produces: roles are present in `rolesByServer[sid]` for the active server.

- [ ] **Step 1: Failing tests**
  - `useServers.test.ts`: `it('removeServer forgets that server’s roles')`. Seed `useServerRoles().rolesByServer.value.s1 = [everyone]`, call `s.removeServer('s1')`, expect `rolesByServer.value.s1` toBeUndefined.
  - `roleEvents.test.ts`: `it('opening a server loads its roles')`. Read the ChatApp source and expect `loadServerRoles(srv.id)` near `loadServerMembers(srv.id)`, and `loadServerRoles(serverId)` in `onServerCreated`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - `removeServer` calls `useServerRoles().forgetServerRoles(sid)`.
  - ChatApp loads roles beside members, using the same guard (`!rolesByServer.value[id]`) and the same quiet `catch`.
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): load a server's roles on open, forget them on leave`.

### Task 2: Reorder endpoint

**Files:**
- Modify: `server/controllers/rolesController.ts` (add `reorderRoles`), `server/routes/servers.ts` (add `router.put('/:sid/roles/order', writeLimit, reorderRoles)` before the `:rid` routes)
- Test: `server/__tests__/roles.test.ts` (new `describe('reordering roles')`)

**Interfaces:**
- Consumes: `withServerLock`, `actorContext`, `announcePositions(server, movedIds)`, `refuse` (rolesController).
- Produces: `PUT /servers/:sid/roles/order`, body `{ order: string[] }` (highest first, no @everyone), returning `{ roles: WireRole[] }` (every role, highest first).

- [ ] **Step 1: Failing tests** (helper `order(u, sid, ids)`):
  - `'lets the owner put roles in any order, renumbered n…1 above @everyone'`: three roles reversed give 200; positions are `[3,2,1]` in the new order and @everyone stays 0.
  - `'refuses a list that is out of date'`: one id missing gives 409, and an unknown id gives 409.
  - `'refuses a duplicate'`: 400.
  - `'needs Manage Roles'`: a plain member gets 403.
  - `'lets a moderator reorder only below their own role'`: mod at Mods(3) with Boss(4) above. Swapping two roles below Mods gives 200. Moving one below to above Mods gives 403. Swapping Boss and Mods gives 403. Stored positions are unchanged after each 403.
  - `'mends duplicate ranks'`: two roles stored at position 2; an owner reorder leaves positions unique.
  - `'tells every member'`: a socket receives `roles:reordered` with `positions` matching the response.
- [ ] **Step 2: Run, expect FAIL** (404 on the route).
- [ ] **Step 3: Implement `reorderRoles(req, res, next)`.**
  - Inside the lock, read the fresh server, the actor and `Role.find({server, isEveryone:{$ne:true}}).sort({position:-1})`.
  - Validate in this order: an array, else 400; a duplicate, else 400; unknown or missing ids, else 409 with message `'That list is out of date — reopen the server and try again'`.
  - Non-owner: needs Manage Roles, else 403. Let `k` be the number of current roles with `position >= actor.highestPosition`; `order.slice(0,k)` must equal `current.slice(0,k)` ids, else 403 `'You can only move roles below your own'`.
  - Assign `position = n - i`, write only the changed rows with `bulkWrite`, and collect the moved ids.
  - After the lock: if anything moved, `announcePositions` (try/catch log), then respond with the roles.
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): PUT /roles/order — reorder below your own rank`.

### Task 3: Reorder on the Roles page (drag, Alt+arrows, glide)

**Files:**
- Create: `src/composables/roleOrder.ts`, `src/composables/__tests__/roleOrder.test.ts`
- Modify: `src/composables/useApi.ts` (add `reorderRolesApi(sid: string, order: string[]) => put<{ roles: WireRole[] }>(`/servers/${sid}/roles/order`, { order })`, exported)
- Modify: `src/composables/serverRoles.ts` (add `setOrder(sid: string, roles: WireRole[])`, which replaces the list sorted `byRank`)
- Modify: `src/components/settings/server/RolesPage.vue`
- Test: `src/components/settings/server/__tests__/rolesPageSource.test.ts`

**Interfaces:**
- Produces, from `roleOrder.ts`:
  - `movableIds(me: Viewer, roles: EditableRole[]): Set<string>`. These are the non-base roles for which `canEditRole(me, r)` holds.
  - `moveBefore(ids: string[], id: string, beforeId: string | null): string[]`. `null` means last.
  - `moveBy(ids: string[], id: string, delta: -1 | 1, movable: Set<string>): string[] | null`. It returns null when the step would cross an immovable role or the ends.
  - `keepsTop(before: string[], after: string[], movable: Set<string>): boolean`. Every immovable id keeps its index.

- [ ] **Step 1: Failing unit tests** (`roleOrder.test.ts`):
  - `movableIds`: the owner gets every non-base role, and a mod at 2 gets only roles below 2.
  - `moveBefore`: moving to the top, to the middle, and to the end (null).
  - `moveBy`: up and down within the movable band; null at the band's edge and at the list ends.
  - `keepsTop`: true for a swap of two movable ids, false when a movable id lands above an immovable one.
- [ ] **Step 2: Failing source tests** (`rolesPageSource.test.ts`):
  - Role rows bind `:draggable="movable.has(r.id)"` with `@dragstart`, `@dragover.prevent` and `@drop`.
  - A drop line has class `rl-drop-line`.
  - `@keydown.alt.up` / `@keydown.alt.down` call `nudge(`.
  - The page calls `reorderRolesApi(` and `setOrder(`.
  - On failure it restores the previous order and toasts.
  - The glide uses `flipDeltas(` and `springAnimate(` with `PALETTE.tile`.
- [ ] **Step 3: Run, expect FAIL.**
- [ ] **Step 4: Implement `roleOrder.ts`, then RolesPage.**
  - `const movable = computed(() => movableIds(me.value, roles.value))`.
  - `commitOrder(ids)`:
    1. Snapshot the row rects (`.rl-role[data-id]`).
    2. Reorder `roles.value` locally.
    3. `nextTick`, then FLIP each row whose delta is non-zero. Animate `transform: translate(0, dy) → none` on `PALETTE.tile`.
    4. `await reorderRolesApi`, then `setOrder`. On error, restore the previous order with the same FLIP, then `emit('toast', e.message)`. On 409, also call `loadServerRoles`.
  - Run the same FLIP when `rolesByServer` positions change from a remote event, by snapshotting in the existing watch (pre flush) and animating after it.
- [ ] **Step 5: Run both test files, expect PASS.** Commit `feat(roles): drag or Alt+arrow to reorder roles; rows glide`.

### Task 4: Confirm before delete (7) and Soon labels (2)

**Files:**
- Modify: `src/components/settings/server/RolesPage.vue`
- Test: `rolesPageSource.test.ts`

- [ ] **Step 1: Failing source tests.**
  - The Delete button sets `confirmDelete = selected` rather than calling `deleteRole` directly.
  - The template has `<ConfirmModal v-if="confirmDelete" danger` with `title` `` `Delete “${confirmDelete.name}”?` `` and `confirm-label="Delete role"`.
  - `@confirm` calls `deleteRole(`.
  - The body text includes `"They lose what it grants, and this can't be undone."`.
  - The count reads `${n} people have this role.` and is omitted when the members store isn't loaded (`membersLoaded`). For `n === 1` it reads `1 person has this role.`
  - The hoist switch carries `disabled` plus `<span class="rl-soon">Soon</span>`.
  - The colour help text equals `Shown on this role's chips and @mentions. Coloured names in the member list are coming soon.`
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Import `ConfirmModal` from `@/components/modals/ConfirmModal.vue`, add a `confirmDelete` ref, and keep `setFlag` for `mentionable` only.
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): confirm before deleting a role; Soon on member-list grouping`.

### Task 5: Roles ▸ in the member menu

**Files:**
- Create: `src/composables/contextMenus/memberRolesMenu.ts`, `src/composables/contextMenus/__tests__/memberRolesMenu.test.ts`
- Modify: `src/composables/contextMenus/userMenu.ts` (optional `roles?: () => MenuItem[]` in `UserMenuHandlers`; `ctx.roles?: boolean`)
- Modify: `src/views/ChatApp.vue` (`openUserMenu` from the members panel and from a channel message author; builder form)
- Test: also add `src/composables/contextMenus/__tests__/userMenu.test.ts`

**Interfaces:**
- Produces:
  - `memberRolesItems(args: { roles: WireRole[]; held: string[]; viewer: Viewer; onToggle: (roleId: string, on: boolean) => void }): MenuItem[]`.
    - It returns one item per non-@everyone role in rank order: `{ label: name, check: held.includes(id), disabled: !canManageRoleUI(...), keepOpen: true, onSelect }`. The item's `icon` is a colour-dot component, or none.
  - `canEditMemberRoles(viewer: Viewer & { id: string }, member: { id: string; isOwner: boolean; highestPosition: number }): boolean`.
    - It is false for the owner's row and for yourself unless you are the owner. Otherwise it returns `viewer.isOwner || (has ManageRoles && canActOnMemberUI(...))`.
  - `nextRoleSet(current: string[], roleId: string, on: boolean): string[]`.
- `userMenu` adds `{ label: 'Roles', icon: Shield, submenu: h.roles() }` before the Copy User ID separator, only when `ctx.roles && h.roles`.

- [ ] **Step 1: Failing tests.**
  - `memberRolesMenu.test.ts`:
    - rank order;
    - @everyone excluded;
    - `check` reflects `held`;
    - a role at or above a mod's rank is `disabled`;
    - `keepOpen` is true;
    - `nextRoleSet` adds and removes without duplicates;
    - `canEditMemberRoles` is false on the owner row, false for a mod on someone of equal rank, and true for the owner on anyone else.
  - `userMenu.test.ts`: Roles appears only with `ctx.roles` and a handler.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the modules.** In ChatApp:
  - `memberRolesHandler(sid, member)` returns the builder `() => memberRolesItems({ roles: rolesByServer[sid], held: liveMember().roles, viewer: me, onToggle })`.
  - `onToggle` reads the member's **current** roles from `membersByServer` at click time and computes `nextRoleSet`.
  - It applies `applyMemberRoles(sid, uid, next, rankOf(next))` optimistically, then calls `setMemberRolesApi`. On error it restores the old set and toasts.
  - Open with `openMenu(e, () => userMenu(u, { ...userMenuHandlers, roles }, { ...ctx, roles: canEditMemberRoles(...) }))`.
- [ ] **Step 4: Run, expect PASS.** Run `src/composables/contextMenus` fully. Commit `feat(roles): Roles submenu on a member`.

### Task 6: Role chips on the profile card

**Files:**
- Create: `src/components/roles/RoleChip.vue`. Props `{ name: string; color: string | null; removable?: boolean }`, emits `remove`. The dot binds `background-color` only.
- Modify: `src/components/profile/ProfilePopout.vue` (prop `serverId?: string | null`; footer row "Roles")
- Modify: `src/views/ChatApp.vue` (`openProfilePopout` gains `serverId` from the members panel and from a channel message author; the `<ProfilePopout>` binding passes `:server-id`)
- Test: `src/components/profile/__tests__/profileRolesSource.test.ts`

- [ ] **Step 1: Failing source tests.**
  - ProfilePopout declares `serverId`.
  - It computes roles from `useServerRoles().rolesByServer` and `membersByServer` for `userId`, top first, excluding @everyone.
  - It renders `<RoleChip v-for` inside `v-if="serverId && memberRoles.length"`.
  - It calls `place()` after the roles change.
  - ChatApp passes `:server-id="profilePopout.serverId"`.
  - RoleChip uses `backgroundColor` and never `background:`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): role chips on the profile card`.

### Task 7: Server Settings → Members (5), Transfer ownership Soon (6)

**Files:**
- Create: `src/composables/membersPage.ts`, `src/composables/__tests__/membersPage.test.ts`
- Create: `src/components/settings/server/MembersPage.vue`, `src/components/settings/server/__tests__/membersPageSource.test.ts`
- Modify: `src/components/modals/ServerSettingsModal.vue` (`members` → `ready: true`; render `<MembersPage>` with `server-id`, `is-owner`, `@toast`)

**Interfaces:**
- Consumes: `memberRolesItems`, `nextRoleSet` and `canEditMemberRoles` (Task 5), `RoleChip` (Task 6).
- Produces:
  - `sortMembers(list: ServerMember[], rankOf: (m) => number): ServerMember[]`. Order: owner first, then highest rank, then display name (case-insensitive).
  - `filterMembers(list, query: string, roleId: string | null): ServerMember[]`. The query matches display name or username, case-insensitively. The role filter keeps holders of that role.

- [ ] **Step 1: Failing tests.**
  - `membersPage.test.ts`: the sort order, the query match on either name, the role filter, and an empty query returning everyone.
  - `membersPageSource.test.ts`:
    - the header reads `Members — {{ … }}`;
    - there is a search input and a role `<select>`;
    - chips are `RoleChip` with `:removable="canEdit(m) && canManage(r)"`;
    - **+** calls `openMenu(` with a builder;
    - the read-only note shows when `!canEditAny`;
    - the owner sees `Transfer ownership` `disabled` with `rl-soon`;
    - rows use `useSharedHighlight(`;
    - chip enter and exit use `springAnimate(`/`tweenAnimate(` (TransitionGroup hooks);
    - `onMounted` loads members and roles when they are missing.
  - ServerSettingsModal source: `{ id: 'members', label: 'Members', ready: true }`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Writes go through the same optimistic `applyMemberRoles` + `setMemberRolesApi` path as Task 5. Extract that path to `src/composables/memberRoleWrites.ts`, `setMemberRolesOptimistic(sid, uid, next): Promise<void>`, and use it from both.
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): Server Settings → Members`.

### Task 8: @role mentions — server

**Files:**
- Modify: `server/utils/searchFields.ts`:
  - `MENTION_RE` becomes `/<@(?!&)([^>\n]+)>/g`;
  - add `ROLE_MENTION_RE = /<@&([^>\n]+)>/g`;
  - add `roleMentionNames(content: string): string[]`.
- Create: `server/utils/roleMentions.ts`:
  - `resolveRoleMentions(serverId, names: string[], canPingAll: boolean): Promise<Types.ObjectId[]>`. It matches names case-insensitively (collation strength 2), excludes @everyone, and keeps `mentionable || canPingAll`.
  - `holdersOf(serverId, roleIds): Promise<string[]>`.
- Modify: `server/models/Message.ts`:
  - field `mentionRoles: [ObjectId]`, default `[]`;
  - in the `pre('validate')` hook, for `kind === 'channel'` with `mentionRoles.length`, resolve the server from the Channel.
    - New message: `mentions ∪= holders(mentionRoles) \ {authorId}`.
    - Edit: narrow `mentionRoles` to roles whose names still appear, then `mentions = nameMentions ∪ (holders(kept) ∩ previousMentions)`.
- Modify: `server/controllers/channelsController.ts` send path: compute `mentionRoles` before `Message.create`, and add `mentionIds: msg.mentions.map(String)` to the payload.
- Test: `server/__tests__/searchFields.test.ts` (or the existing unit file for searchFields), `server/__tests__/roleMentions.test.ts`

- [ ] **Step 1: Failing tests.**
  - `mentionNames('<@&Mods> <@Bea>')` is `['Bea']`, and `roleMentionNames(...)` is `['Mods']`.
  - Send `hi <@&Mods>` as a member when Mods is mentionable: stored `mentionRoles` is `[Mods]`, `mentions` holds the Mods holders and not the author, and `mentionIds` is in the 201 body.
  - A non-mentionable role sent by a member without MentionEveryone gives `mentionRoles` `[]` and no holders, and the text is unchanged.
  - The same send by the owner (who holds everything) pings.
  - `<@&everyone>` resolves to nothing.
  - An edit that removes `<@&Mods>` drops the holders.
  - An edit that adds `<@&Mods>` to a message that had none adds nobody.
  - A member who got Mods after the send is not added by a later edit.
  - The missed endpoint (the missedController route, `?since=`) counts the role ping for a holder in a channel set to Only @mentions.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** searchFields, roleMentions, the channel message tests and the missed tests. **Expect PASS.** Commit `feat(roles): @role mentions on the server`.

### Task 9: @role mentions — client

**Files:**
- Create: `src/composables/roleMentions.ts`, `src/composables/__tests__/roleMentions.test.ts`:
  - `pingableRoles(roles: WireRole[], canPingAll: boolean): WireRole[]`, in rank order without @everyone;
  - `roleByName(roles: WireRole[], name: string): WireRole | null`, case-insensitive.
- Modify: `src/utils/richText.ts`: `renderMessage(raw: string, opts?: { role?: (name: string) => { color: string | null } | null })`.
  - `<@&Name>` is handled before `<@…>`. A known role becomes `<span class="mention mention-role" style="color:#rrggbb">@Name</span>`, with the colour taken only from a `/^#[0-9a-f]{6}$/i` value. An unknown role becomes the plain text `@Name`.
  - `stripMarkers` gives `@Name`.
- Modify: `src/components/chat/MessageItem.vue`. It passes the resolver built from `rolesByServer[activeServerId]` when `msg.kind === 'channel'`.
- Modify: `src/components/chat/MessageInput.vue`:
  - new prop `roles?: { name: string; color: string | null }[]`;
  - after the members in the `@` suggestions, items `{ key: 'role:'+name, title: '@'+name, subtitle: 'Notify everyone with this role' }`;
  - picking one inserts `<@&Name> `.
- Modify: `src/composables/notifyRules.ts`: the channel `Incoming` gains `mentionIds?: string[]`, and `classify` adds `|| !!e.mentionIds?.includes(s.me.id)`.
- Modify: `src/views/ChatApp.vue`:
  - pass `mentionIds: payload.mentionIds` into `event()`;
  - pass `:roles` to MessageInput as `pingableRoles(rolesByServer[sid], hasMentionEveryone)` when `view==='server'`.
- Modify: `src/composables/permissionMeta.ts`: the MentionEveryone `desc` gains "…and any role, even one that does not allow mentions".
- Test: also `src/utils/__tests__/richText.test.ts` (or the existing richText test), `notifyRules` tests, and source tests for MessageInput and MessageItem.

- [ ] **Step 1: Failing tests.**
  - The renderer:
    - `renderMessage('<@&Mods>', { role: () => ({ color: '#2ecc71' }) })` contains `mention-role` and `color:#2ecc71`;
    - an unknown role gives `@Mods` with no span;
    - `url(x)` as a colour is dropped;
    - `<@Bea>` still renders as a person mention.
  - `classify` returns `'mention'` for a channel event whose `mentionIds` include me on an Only @mentions channel.
  - `pingableRoles`: non-mentionable roles hidden unless `canPingAll`.
  - Source tests: MessageInput suggests `role:` items with the subtitle copy, and MessageItem passes `role:` to `renderMessage`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.** Commit `feat(roles): @role mentions in the composer, messages and notifications`.

### Task 10: Verify

- [ ] **Run `npx vitest run src`.** Expect everything to pass.
- [ ] **Run the full `npx vitest run server`** with the CI env, in the background. Expect everything to pass.
- [ ] **Run `npm run typecheck`.** vue-tsc and server must pass. The music tsc's `@livekit/rtc-node` errors are known.
- [ ] **Headless check** in the app's pane: `roles-api` on :4310 and `roles-web` on :6210, with their own database. Check, as owner and as moderator:
  - drag and Alt+arrow reorder, rows glide;
  - the 403 band;
  - the delete confirm;
  - Roles ▸ ticks (two quick ones);
  - the profile chips;
  - the Members page add and remove;
  - the `@Mods` suggestion, pill and unread badge for a holder.
- [ ] **Run the applying-motion-taste pre-flight** against the spec's motion table.
- [ ] **Update `docs/ROADMAP.md`** (the roles lines) and commit `docs(roles): roadmap`.
