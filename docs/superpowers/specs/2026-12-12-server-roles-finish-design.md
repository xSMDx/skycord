# Server roles — finishing the role system

Date: 2026-12-12 · Branch: `server-roles` (on v0.23.1, 47aba7d) · Status: **approved by the owner 2026-12-13** (approach A for @role mentions; reorder glides)

## Intent

The owner asked to "fix the server roling system and finish it". The fixes are done: four commits on this branch (71fffda, a81d216, 184f8ff, d6be11d), and every test passes.

"Finish" means the role system stops being a settings screen nobody can act on from anywhere else. You can:
- rank roles,
- give and take them where you meet a person,
- see a whole server's people and their roles in one place,
- ping a role.

Roles are authority here: a role's position decides who can manage whom. So the order, and who holds what, must be easy to see and to change, and changing them must stay safe.

## Scope (owner's pick, 2026-12-12)

Build:

| # | Item |
|---|---|
| 1 | Drag to reorder roles (Server Settings → Roles) |
| 3 | Roles on a member: right-click → **Roles ▸**, and role chips on the profile card |
| 4 | **@role mentions** |
| 5 | **Server Settings → Members** page |
| 7 | Confirm before deleting a role |

Labelled **Soon** rather than built:

| # | Item |
|---|---|
| 2 | Role colours and "show members separately" groups in the member list |
| 6 | Transfer ownership |

### Goals
- Every rule the server already enforces (rank, Manage Roles, owner) shows the same way on every new surface. Nobody is offered a control the server will refuse. The parity-tested mirrors `canManageRoleUI` and `canActOnMemberUI` are the only judges on the client.
- Every role switch on the Roles page either works or says Soon (the ROADMAP honesty rule).

### Non-goals
Each of these is its own paused branch or a later pick: kick and ban, nicknames, voice move, privacy, member-list colours and groups, transfer ownership, role icons, and Android background notifications for role pings.

### Anti-goals
These would make the work a failure even if it ran:
- a reorder that lets someone lift a role to or above their own;
- a role ping that notifies people the author was not allowed to ping;
- two surfaces disagreeing about what you may do.

## Constraints

- **Database:** MongoDB 4.4 standalone, so there are no transactions. Position writers already run under `withServerLock` (d6be11d). Reorder joins them.
- **Permission bits:** the music-bot branch takes **bit 31** (`ManageMusic`). This design adds **no** permission bit.
- **Server Settings layout:** music-bot plans **Server Settings → Music** and kick-ban adds **Bans**. This design turns on **Members** in the existing People group (`ready: true`). There is no layout clash beyond touching the same `NAV` list.
- **Context menu:** kick-ban and server-nick both extend `contextMenus/userMenu.ts` with optional handlers plus a `ctx` field. Item 3 follows the same shape (an optional `roles` handler, `ctx.roles`) so the merges stay mechanical.
- **Tests:** written first and must fail first. `.vue` files are covered by source tests, because there is no DOM test environment. Server tests use the CI env and a nonexistent `VOICE_SERVERS_FILE`.
- **Motion:** applying-motion-taste is invoked before UI work, with the spec table below.

## Approaches

### @role mentions (the one real choice)

**A — The message carries the people pinged. Picked by the owner.**
- The server checks each role named in the message: the role must allow anyone to mention it, or the author must hold Mention @everyone.
- The server stores the role ids on the message and adds the current holders' user ids to `Message.mentions`, the list that `@person` mentions already fill.
- The live payload carries `mentionIds`. An app knows "this mentions me" by finding its own id there.
- **Benefits:**
  - Unread mention badges (`missedController`, `mentions: me`) and the "mentions me" search work unchanged, already indexed.
  - Android can adopt it later with a few lines of code.
- **Costs:**
  - A role ping's payload grows by one id per holder, which is fine at Skycord's server sizes.
  - `mentions:Bea` search also finds role pings Bea received. My call: that is what an inbox should show.

**B — The message carries only role ids.** Every app has to know your roles in every server, including servers it has not opened and Android's background service, and the unread query needs a role lookup per server. It has more moving parts and more ways to miss a ping.

**C — A separate "you were pinged" event per holder.** It races the message event in the notification code, which means double sounds and badge flicker. Dropped.

### Reorder transport
The only sensible way is to copy `reorderController`: send the whole order, refuse if it is stale, and permute positions under the lock. A move-one-item endpoint means one thing on the screen it was sent from and another on the stored list. That is exactly what the channel reorder comment warns about.

## Design

### 0. Groundwork (shared by 3, 4 and 5)
- The client loads a server's roles when the server is opened: `loadServerRoles` beside `loadServerMembers` in `enterServer` and `onServerCreated`.
- It drops them on leave, remove or delete: `forgetServerRoles` beside the members cleanup. This closes socket audit item L4.
- Role events already keep the store live: `role:*`, `roles:reordered`, and `role:deleted` with its holders.

### 1. Reorder roles

**Server: `PUT /servers/:sid/roles/order`**, body `{ order: string[] }`, listing every role except @everyone, highest first.
- Gate: owner, or Manage Roles.
- Inside `withServerLock`, read the roles fresh and refuse when:
  - the order has a duplicate id: 400;
  - it has an unknown id or misses one: 409 ("out of date");
  - a non-owner changes the set or order of the roles at or above their own highest position: 403. Equivalently, the top *k* entries must be unchanged, where *k* is the number of roles at or above the actor. This also means nothing can be moved into that band.
- **Renumber `n … 1`** from the top, so @everyone stays at 0. That also mends duplicate ranks left by old data. Write only the rows whose position changed.
- Response: `{ roles }`. Then `announcePositions(server, movedIds)`, which already exists. It sends `roles:reordered`, and the holders of moved roles get `server:accessChanged`.

**Client: Roles page list**
- A row is draggable when the viewer can edit it (`canEditRole`). @everyone and the rows at or above the viewer have no grip.
- Dragging uses native drag and drop with the channel sidebar's drop line (`ch-drop-line` look), the same feel as channels.
- **Alt+↑ / Alt+↓** on a focused row moves it one step, for keyboard users.
- The move is optimistic: reorder locally, send the whole order, and put the old order back on failure. A 409 shows a toast ("Someone changed the roles — refreshed") followed by a refetch.
- Phones: native drag and drop does not work on touch, which is the same limit as the channel sidebar. The Alt keys cover hardware keyboards. Touch reorder is left out (a known limit).

### 3. Roles on a member

**Context menu.** `userMenu` gets an optional `roles` handler and a `ctx.roles`. It appears only in a server context and only if the viewer may act on that member: owner, or Manage Roles plus `canActOnMemberUI`. It never appears on the owner.
- **Roles ▸** is a submenu with one check row per role except @everyone, in rank order. Each row has the role's colour dot. Rows the viewer cannot manage (`canManageRoleUI` is false) show checked or unchecked but disabled.
- Ticking a row uses `keepOpen` and saves at once with `PUT members/:uid/roles`. The full set is built from the store at click time, so two quick ticks do not drop one.
- The write is optimistic through `applyMemberRoles`, and rolled back with a toast on failure.
- The submenu uses the builder form (`openMenu(e, () => items)`), so its ticks stay live while it is open. With 100 roles it scrolls (check the ContextMenu's max height).

**Profile card.** `ProfilePopout` gets an optional `serverId`, passed when it is opened from a server surface (member list, message author in a channel, voice occupant).
- With a `serverId` and at least one role, the card shows a **Roles** row: chips with a colour dot and the name, top role first, read-only.
- Without a `serverId` (DMs, friends) there is no row.
- The popout re-places itself after the row adds height.

### 4. @role mentions (approach A)

**Token: `<@&Name>`.** It is name-based like user mentions (`<@Name>`), so the composer text stays readable, and a role shared by two names pings both, the same known limit as people.

**Composer.** After the people, the `@` suggestions list the roles the author may ping: mentionable roles, or all roles if the author holds Mention @everyone. Each row has a colour dot and the subtitle "Notify everyone with this role". Picking one inserts `<@&Name> `.

**Server (channel send).**
- Resolve `<@&…>` names to this server's roles, excluding @everyone.
- Keep only the roles the author may ping. The text is left exactly as typed, the same principle as `mentionsEveryone`.
- Store them as `Message.mentionRoles: ObjectId[]`.
- The model's `pre('validate')` hook expands `mentionRoles` to current holders and adds them to `mentions` (deduplicated, author excluded).
- **On edit:** `mentionRoles` is narrowed to the roles still named, and never widened. An edit can remove a ping but not add one, so it cannot dodge the send-time check.
- The payload gains `mentionIds: string[]`, the resolved people and role holders. Only channel messages carry role mentions.

**Client.**
- `renderMessage` takes an optional role resolver. `<@&Name>` becomes a `.mention.mention-role` pill in that role's colour, if it has one, or plain `@Name` when no such role exists.
- `stripMarkers` and previews show `@Name`.
- `notifyRules.classify`: `forMe ||= e.mentionIds?.includes(me.id)`.
- The Roles page's **"Allow anyone to @mention this role"** switch is now real, so it carries no Soon badge.
- The copy for Mention @everyone gains "…and any role".

### 5. Server Settings → Members
- `NAV` `members` becomes `ready: true` and gets a new `MembersPage.vue` beside `RolesPage.vue`.
- **Data:** `membersByServer` and `rolesByServer`, loaded on mount if they are missing. No new endpoint.
- **Layout:**
  - Header "Members — N".
  - Search by display name or username.
  - A role filter: All roles, or any one role.
  - Rows with avatar, name, @username, an Owner crown, and the role chips.
  - Order: owner first, then highest rank, then name.
- **Editing**, for the owner or Manage Roles plus `canActOnMemberUI`:
  - Each chip the viewer can manage gets a ×.
  - A **+** opens the same Roles tick list as the context menu, anchored to the button.
  - Without permission the page is read-only and says why, with the same note style as the Roles page.
- **Soon:** for the owner only, a disabled **Transfer ownership** button with a Soon badge sits in the page header (item 6).
- There is room on each row for kick-ban's actions later. Its own branch adds them.

### 7. Confirm before deleting a role
Delete opens `ConfirmModal` (danger) with:
- title "Delete “Mods”?";
- body "3 people have this role. They lose what it grants, and this can't be undone." The count comes from the members store; if the store is not loaded, the body leaves the count out.
- confirm button "Delete role".

Focus starts on Cancel, which is ConfirmModal's danger default.

### Soon labels (items 2 and 6)
- **2:** the Roles page's **Show members separately** switch is disabled with a **Soon** badge, and keeps its stored value. The colour help text becomes "Shown on this role's chips and @mentions. Coloured names in the member list are coming soon."
- **6:** see Members above.

## Motion spec (applying-motion-taste)

| Element | Trigger | Motion (from → to) | Spring or tween (palette) | Blur | Reduced motion |
|---|---|---|---|---|---|
| Role row while dragging | drag | native drag ghost; drop line at the target | keep current (channel sidebar recipe) | — | unchanged (no motion) |
| Role rows after a drop, Alt+arrow or a remote reorder | reorder | the other rows slide to make room and settle (FLIP on transform) | 260/28 (`tile`, neighbour slide), owner's pick 2026-12-13 | — | instant |
| Roles ▸ submenu | open | context-menu recipe (scale .9→1 from the row, rows in) | approved menu recipe, shared highlight 500/40 | 4px in/out | fade only |
| Tick in the submenu | click | check mark appears | keep current (menu `check`) | — | — |
| Member chip added (Members page) | role given | scale .9→1 + fade; neighbours slide | 260/28 (`tile`) | 4px in | fade only |
| Member chip removed | role taken | squeeze out: scale .92 + fade, 160ms; neighbours close the gap | 160ms ease-in, then 260/28 | 4px out | instant |
| Members page rows | hover | one shared highlight glides to the hovered row | 500/40, fades in and out at 200ms | — | no glide, plain highlight |
| Members page | open | existing settings page swap (pageIn/pageOut) | keep current | yes (existing) | existing |
| Profile card role chips | card opens | arrive with the card, no motion of their own | — (card is 250/19) | — | — |
| Role mention pill | — | static, like a user mention | — | — | — |
| Composer role suggestions | typing @ | existing suggestions recipe | keep current | — | — |
| Delete-role confirm | open/close | existing ModalBase dialog | 150/25 settle (approved) | existing | existing |
| Soon badge | — | static | — | — | — |

**Taste vs project:** none of these rows animate height or width, so the noLayoutAnimation test has nothing to object to. The chip neighbour slide is a transform FLIP. Durations come from tokens, through the existing `tile` spring token and the `--dur-exit` family.

## Left to the builder
- Component boundaries inside `MembersPage.vue`. A role picker component shared between the **+** popover and the submenu is optional, because the submenu is data.
- The exact copy of toasts and empty states, within the voice of the existing pages.
- Whether to put role chips in a small `RoleChip.vue`. It is used by the profile card and the Members page, so probably yes.

## My calls (for the owner to check)
1. Role mention tokens are by name (`<@&Mods>`), like user mentions.
2. An edit can remove a role ping but never add one.
3. `mentions:` search includes role pings a person received.
4. Alt+↑/↓ is the keyboard reorder, and there is no touch reorder.
5. Members page order: owner, then rank, then name.
6. The Transfer ownership Soon button is visible to the owner only.
7. ~~Reordered rows jump into place~~. Overridden by the owner (2026-12-13): the rows **glide**, the others slide to make room on the 260/28 neighbour spring, and reduced motion makes it instant.

## Builder check (2026-12-12): answers, all my calls

1. **Edits never widen who was pinged.**
   - The hook stores holders once, when the message is sent. On an edit, `mentions` becomes the name mentions plus the holders of the roles still named, *intersected with the people already stored*.
   - Nobody new is reached by an edit, including someone who got the role after the send.
   - An edit that drops a role drops its holders, unless they are mentioned some other way.
   - An edit sends no notification, the same as today.
2. **Holders who can't see the channel are stored but never reached.**
   - This matches `@person` today.
   - Live delivery goes to the `chan:` room, which holds only people who can view the channel.
   - Unread counts read only `readableChannels`.
   - Search is scoped to channels the searcher can read.
   - No per-holder permission pass runs at send.
3. **`mentionIds` goes to the whole channel, with no cap.**
   - Who holds which role is already visible to every member (`GET /servers/:sid/members` returns roles), so this exposes nothing new.
   - Size is one id per holder, which is fine at Skycord's server sizes. If servers grow, the fix is to send the list only to the people pinged.
