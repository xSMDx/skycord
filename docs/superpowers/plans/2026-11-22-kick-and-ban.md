# Kick and Ban Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working Kick button, and bans that stop someone coming back, copying Discord.

**Architecture:** A `ServerBan` collection plus three routes; one `removeFromServer` helper that
kick, leave and ban share (now also ending the person's voice call); join paths refuse banned
accounts. Client: two menu rows, two dialogs, a Bans page in Server Settings, and the removed
person's client dropping the server.

**Tech Stack:** Express + Mongoose (MongoDB 4.4), socket.io, Vue 3 `<script setup>`, Vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-11-22-kick-and-ban-design.md`

## Global Constraints

- Database: additive only. New collection and new optional fields only; never rename, retype or rewrite existing data.
- UI: 44px minimum touch targets; existing CSS tokens only; honour reduced motion; Discord look and copy as in the spec.
- Copy, exact: menu rows `Kick ${name}` / `Ban ${name}`; titles `Kick ${name} from ${serverName}` / `Ban ${name}`; join refusal `You are banned from this server`; empty Bans page `No bans`; missing reason `No reason given`.
- Ban reason: trimmed, max 512 characters, empty becomes `null`.
- `deleteMessageSeconds` allowed values only: `0, 3600, 21600, 43200, 86400, 259200, 604800`; anything else is 400.
- `src/composables/permissionMeta.ts`: remove `soon: true` from `BanMembers` only.
- Conflict anchors (other branches edit the same files in parallel; keep to these spots):
  - `server/routes/servers.ts`: new routes go directly after `router.delete('/:sid/members/:uid',    removeMember)`.
  - `src/composables/useApi.ts`: functions go next to `removeServerMember`; exports go on ONE new line directly after the line `deleteServerApi, leaveServerApi,` in the final `return {}`.
  - `src/views/ChatApp.vue`: change only the `onServerMemberLeft` handler line for own-removal; add new handlers next to the existing kick/ban wiring you create, not near `onVoiceDisconnected` or `onMemberRoles`.
- Mapping reports with file:line anchors (base 451f49f): `H:\projects\skycord-channels-2026-11-22\reports\M1-client-surfaces.md`, `M2-server-surfaces.md`.

## Review Focus

1. A banned person still in a voice channel of that server: the ban must end the call, not only the membership (Task 1 test).
2. A ban landing between an invite join's ban check and its write: the join must be undone (Task 3 test, by creating the ban inside a stub of the post-write re-check or by calling the re-check helper directly).
3. A reason of only spaces, or with a lone surrogate half: stored as `null` / refused the way other text fields are (`server/utils/wellFormed`) (Task 2 test).
4. The removed person's own client while it is viewing that server: it must leave the server view, not keep showing stale channels (Task 6 test on the handler logic).
5. A moderator who loses Ban Members while the Bans page is open: the next request is 403 and the page says so instead of failing silently (Task 7).

---

### Task 1: `ServerBan` model and the shared `removeFromServer` helper

**Files:**
- Create: `server/models/ServerBan.ts`
- Modify: `server/controllers/serversController.ts` (`removeMember`, ~lines 527-615)
- Test: `server/__tests__/serverBans.test.ts` (new; kick-in-voice cases live here too)

**Interfaces:**
- Produces: `ServerBan` model `{ server: ObjectId; user: ObjectId; reason: string | null; bannedBy: ObjectId | null; createdAt; updatedAt }`, unique index `{ server: 1, user: 1 }`.
- Produces: `export const removeFromServer = async (server: any, targetId: string): Promise<boolean>` in serversController.ts. Returns true when a member was actually removed. Does the atomic `$pull`, `server:memberLeft` emit, `chan:` socket eviction, and live-voice removal (see spec).

- [ ] **Step 1: Write failing tests** in `serverBans.test.ts`: `kick drops the kicked member from a live voice call in that server` (seed call state through a real socket `call:join { conversationId, kind: 'channel' }`, never by writing `activeCalls` directly: open PR #28 rewrites seat tracking inside `chatSocket.ts` but keeps `voiceRoomOfUser(userId)` and `dropFromCall(room, userId): boolean` as they are; mock the LiveKit RoomServiceClient the way `server/__tests__/voiceModeration.test.ts` does; expect `voiceRoomOfUser(victim)` to be null afterwards and a `voice:disconnected` emit), and `kick leaves a voice call in ANOTHER server alone`.
- [ ] **Step 2: Run** `npx vitest run server/__tests__/serverBans.test.ts` (CI env vars from the shared brief). Expected: FAIL.
- [ ] **Step 3: Implement** the model and `removeFromServer`; make `removeMember` call it for both kick and leave. Keep the existing comments that explain the single atomic `$pull`.
- [ ] **Step 4: Run** the new file and the existing kick/leave tests (`grep -l "members/" server/__tests__` for them). Expected: PASS.
- [ ] **Step 5: Commit** with pathspecs.

### Task 2: Ban, unban and list routes

**Files:**
- Create: `server/controllers/bansController.ts`
- Modify: `server/routes/servers.ts` (anchor above), `src/composables/permissionMeta.ts` (`BanMembers` loses `soon`)
- Test: `server/__tests__/serverBans.test.ts`

**Interfaces:**
- Consumes: `removeFromServer`, `ServerBan`, `loadServer`, `loadAccess`, `canActOnMember`, `requirePerm`.
- Produces: `PUT /servers/:sid/bans/:uid` → 200 `{ ban: WireBan }`; `DELETE /servers/:sid/bans/:uid` → 200 `{ ok: true }`; `GET /servers/:sid/bans` → 200 `{ bans: WireBan[] }` where `WireBan = { user: { id, username, displayName, avatar, avatarCrop }, reason: string | null, createdAt: string }`.

- [ ] **Step 1: Write failing tests:** `owner bans a member: membership and side-cars gone, ban stored`; `moderator with BanMembers above the target can ban`; `equal rank is refused 403`; `nobody can ban the owner, administrator included 403`; `banning yourself is 400`; `without BanMembers is 403`; `banning a non-member records the ban`; `second ban keeps the first record`; `reason is trimmed, empty becomes null, 513 chars is 400`; `deleteMessageSeconds 5 is 400`; `GET bans needs BanMembers and lists newest first with user fields`; `DELETE unbans and is idempotent`.
- [ ] **Step 2: Run** the file. Expected: FAIL (404s).
- [ ] **Step 3: Implement** the controller and routes. The quoted `'BanMembers'` in the controller is what `permissionMeta.test.ts` reads as enforcement; remove the flag in the same commit.
- [ ] **Step 4: Run** `npx vitest run server/__tests__/serverBans.test.ts src/composables/__tests__/permissionMeta.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Banned accounts cannot join

**Files:**
- Modify: `server/controllers/invitesController.ts` (`joinViaInvite` ~171-236, `previewInvite` ~122-150), `server/controllers/serversController.ts` (`joinPublicServer` ~202-256)
- Test: `server/__tests__/serverBans.test.ts`

**Interfaces:**
- Produces: `export const isBanned = (serverId: string | ObjectId, userId: string) => Promise<boolean>` (in `bansController.ts` or a small util); `previewInvite` response gains `banned: boolean`.

- [ ] **Step 1: Write failing tests:** `banned user joining by invite gets 403 "You are banned from this server" and is not added`; `banned user joining a public server gets 403`; `a full server still answers 409 full for a non-banned user`; `unbanned user can join again by invite`; `invite preview says banned: true for a banned viewer and false otherwise`; `a ban created right after the pre-check undoes the join` (call the exported post-write re-check path directly, or create the ban between two awaited steps with a stub; keep it deterministic).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the pre-check (before the atomic update) and the post-write re-check that calls `removeFromServer` and answers 403.
- [ ] **Step 4: Run** the file plus existing invite and Discover tests (`grep -l "invites\|/join" server/__tests__`). Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Delete message history on ban

**Files:**
- Modify: `server/controllers/bansController.ts`
- Test: `server/__tests__/serverBans.test.ts`

**Interfaces:**
- Produces: `deleteRecentChannelMessages(server, userId: string, seconds: number): Promise<number>` (returns how many were deleted).

- [ ] **Step 1: Write failing tests:** `ban with 3600 deletes the target's channel messages from the last hour in this server only` (seed messages: one 30 min old in this server's channel, one 2 h old, one 30 min old in another server's channel, one DM; only the first goes); `each deleted message is announced as message:deleted to its chan: room`; `0 deletes nothing`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Query `Message` with `kind: 'channel'`, `conversationId` in this server's channel ids, `authorId`, `createdAt >= now - seconds`. Release attachments exactly as the existing socket `message:delete` path does (read it in `server/sockets/chatSocket.ts` ~1206-1253 and mirror it; if it releases nothing, neither does this).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: API calls and the two menu rows

**Files:**
- Modify: `src/composables/useApi.ts` (anchors above), `src/composables/contextMenus/userMenu.ts`, `src/composables/contextMenus/voiceOccupantMenu.ts`, `src/views/ChatApp.vue` (member-list `@contextmenu` call sites ~6253/6269 pass a context; `voiceModerationFor` ~3234 gains `canKick`/`canBan`)
- Test: the existing menu-builder tests under `src/composables/contextMenus/__tests__/` (extend them; create one per builder if absent)

**Interfaces:**
- Produces: `banServerMember(sid: string, uid: string, body: { reason?: string; deleteMessageSeconds?: number }) => Promise<{ ban: WireBan }>`; `unbanServerMember(sid, uid) => Promise<{ ok: true }>`; `getServerBansApi(sid) => Promise<{ bans: WireBan[] }>`; `export interface WireBan` next to the other `Wire*` types.
- Produces: `userMenu` context gains `moderation?: { canKick: boolean; canBan: boolean }` and handlers gain `kick?(u)`, `ban?(u)`; `voiceOccupantMenu` gains the same two rows behind `canKick`/`canBan`.

- [ ] **Step 1: Write failing tests:** `userMenu shows red Kick ${name} and Ban ${name} after a separator when allowed`; `hides them when not allowed or when moderation is absent`; `never shows them on yourself`; the same three for `voiceOccupantMenu`.
- [ ] **Step 2: Run** `npx vitest run src/composables/contextMenus`. Expected: FAIL.
- [ ] **Step 3: Implement.** Gates use `canActOnMemberUI(myAccessIn(sid), member, 'KickMembers' | 'BanMembers')`; no rows while either is unloaded. Fix the member-list call so it passes `isSelf` (today you get Message/Call on yourself).
- [ ] **Step 4: Run** the menu tests and `npx vue-tsc --noEmit -p tsconfig.json`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 6: Kick and Ban dialogs, and the removed person's client

**Files:**
- Create: `src/components/modals/KickMemberModal.vue`, `src/components/modals/BanMemberModal.vue`
- Modify: `src/views/ChatApp.vue`
- Test: a pure helper test, e.g. `src/composables/__tests__/selfRemoval.test.ts`

**Interfaces:**
- Produces: `KickMemberModal` props `{ name: string; serverName: string; busy?: boolean }`, emits `confirm()`, `close()`. `BanMemberModal` props `{ name: string; busy?: boolean }`, emits `confirm(payload: { reason: string; deleteMessageSeconds: number })`, `close()`.
- Produces: `export const onSelfRemoved = (p: { serverId: string; userId: string }, ctx: { myId: string; viewingServerId: string | null; callServerId: string | null }) => { removeServer: boolean; openFriends: boolean; leaveVoice: boolean }` (pure decision helper the handler uses).

- [ ] **Step 1: Write failing tests** for `onSelfRemoved`: someone else removed → all false; me removed while viewing it and in its call → all true; me removed while elsewhere → only `removeServer`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the helper, the two dialogs (ModalBase; red primary; copy exactly as the spec; select with the seven options in order; textarea `maxlength=512` with a counter), and the ChatApp wiring: menu row → dialog → API → toast `${name} was kicked` / `${name} was banned` on success, the server's message on failure. The `onServerMemberLeft` handler applies `onSelfRemoved`.
- [ ] **Step 4: Run** the test, the menu tests and `npx vue-tsc --noEmit -p tsconfig.json`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: The Bans page

**Files:**
- Create: `src/components/settings/server/BansPage.vue`
- Modify: `src/components/modals/ServerSettingsModal.vue` (NAV ~45-64, `visibleNav` ~74, page chain ~177-194)
- Test: `src/components/modals/__tests__/serverSettingsNav.test.ts` (new; test the nav filter as a pure function you extract, e.g. `visibleNavFor(nav, { isOwner, can })`)

**Interfaces:**
- Consumes: `getServerBansApi`, `unbanServerMember`, `canInServer(sid, perm)` from `useServers`.
- Produces: NAV entries `{ id; label; ready; perm?: PermissionName }`; Bans is `{ id: 'bans', label: 'Bans', ready: true, perm: 'BanMembers' }`.

- [ ] **Step 1: Write failing tests:** `Bans is visible to the owner`; `visible with BanMembers`; `hidden without it`; `unready entries stay hidden`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the filter and the page: search (by name or username, case-insensitive), rows (avatar, displayName, username, 44px), row click → small ModalBase dialog with the reason or `No reason given`, **Revoke Ban** (red) and Cancel; standard empty state `No bans`; a 403 shows `You no longer have permission to view bans.` Phone: follows the modal's existing `mobileDetail` layout. Two traps unit tests cannot see, so the lead's headless check covers them and the code must handle them: `ServerSettingsModal` is its own `Teleport` overlay with its own window Escape listener, so the Revoke dialog must stack ABOVE that overlay (use `ModalBase`'s `z` prop against `.sv-overlay`'s z-index), and Escape while the dialog is open must close only the dialog, not all of Server Settings.
- [ ] **Step 4: Run** the test and `npx vue-tsc --noEmit -p tsconfig.json`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 8: The invite card for a banned person

**Files:**
- Modify: the component that renders the invite preview and its Join button (find it from `getServerInvite` / `joinServerInvite` callers in `src/`)
- Test: extend that component's existing pure-logic test if it has one; otherwise test the decision as a tiny pure function.

- [ ] **Step 1: Write the failing test:** a preview with `banned: true` yields the label `You are banned from this server` and no join action.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The 403 from a join attempt shows the same text.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 9: Whole-branch verification

- [ ] Run `npx vue-tsc --noEmit -p tsconfig.json` and `npx tsc --noEmit -p tsconfig.server.json`. Expected: no errors.
- [ ] Run every server test file you touched or that mentions `members/`, `invites`, `join`, `voiceModeration`, plus `src/composables/__tests__/permissionMeta.test.ts` and `src/composables/contextMenus`. Expected: PASS (known flaky/failing files per the shared brief excepted).
- [ ] Report: commits, test counts, anything unverified.
