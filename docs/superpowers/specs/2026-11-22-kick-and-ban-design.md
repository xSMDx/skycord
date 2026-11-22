# Kick and ban — design

Date: 2026-11-22 · Branch: `moderation-kick-ban` · Go-ahead: the owner, 2026-11-22 ("go ahead … ask if you hit a wall")

## Why

Kick Members can already be granted, and the server enforces it, but nothing in the app calls
it. Ban Members is a "Soon" switch: there is no ban, so anyone removed can walk straight back in
with any invite. Skycord copies Discord's moderation on purpose (PRODUCT.md: muscle memory is
binding), so both should look and work the way Discord's do.

## What people see (Discord is the reference)

Checked in the owner's Discord desktop app on 2026-11-22. Its test server has one member, so the
Kick and Ban dialogs could not be opened there; their shape follows Discord's standard dialogs.

1. **Menu rows.** Right-click (long-press on a phone) another member in the member list or in a
   voice channel. Below the existing rows: a separator, then **Kick ‹name›** and
   **Ban ‹name›**, both red. They show only when you may act on that person
   (`canActOnMemberUI` with KickMembers / BanMembers): never on yourself, never on the owner,
   never on someone of equal or higher rank. Hidden while your access or their member row is
   not loaded, like the voice moderation rows.
2. **Kick dialog.** Title "Kick ‹name› from ‹server›". Body "They will be able to rejoin again
   with a new invite." Buttons Cancel and **Kick** (red). No reason field yet: Discord keeps the
   kick reason only in its audit log, which Skycord does not have, and a field whose text goes
   nowhere would mislead. It arrives with the audit log.
3. **Ban dialog.** Title "Ban ‹name›". Body "They won't be able to rejoin unless the ban is
   lifted." Fields: **Delete message history** (Don't delete any · Previous hour · Previous 6
   hours · Previous 12 hours · Previous 24 hours · Previous 3 days · Previous 7 days; default
   Don't delete any) and **Reason for ban** (optional, up to 512 characters, shown on the Bans
   page). Buttons Cancel and **Ban** (red).
4. **The removed person.** The server leaves their server list at once; if they were looking at
   it they land on Friends; if they were in one of its voice channels, the call ends. No notice
   (Discord shows none).
5. **Coming back.** A banned person who opens an invite sees "You are banned from this server"
   in place of the Join button, and a join is refused if attempted anyway (Discover joins too).
   Kicked people can rejoin as before.
6. **Bans page.** Server Settings → Moderation → **Bans**, shown only to the owner and holders of
   Ban Members. A search box over a list (avatar, name, username) of everyone banned, newest
   first. Clicking one opens a dialog with the ban reason (or "No reason given"), **Revoke Ban**
   (red) and Cancel. Revoking lets them rejoin with an invite; it does not add them back. Empty
   state: the app's standard empty-state look, "No bans".
7. **Permission switch.** Ban Members loses its "Soon" badge and works.

## How it works

### Approaches considered

- Bans as a side-car array on `Server`, like `memberRoles`: rejected. The server document is read
  in dozens of places and bans only grow; every read would carry the whole list. Bans also
  outlive membership, which the existing side-cars deliberately do not.
- **A separate `ServerBan` collection (chosen):** one document per (server, user) with a unique
  index, read only when someone joins or a moderator opens the list.
- Banning by IP as well, as Discord once did: rejected. Skycord keeps no IP history by design,
  and IP bans hit everyone behind a shared network.

### Data (additive only)

New model `server/models/ServerBan.ts`: `server` (ObjectId, required), `user` (ObjectId,
required), `reason` (string or null, max 512), `bannedBy` (ObjectId), timestamps. Unique index
`{ server: 1, user: 1 }`. No existing field changes.

### Server

- `removeFromServer(server, targetId)` in `serversController.ts`, extracted from `removeMember`:
  the existing single atomic `$pull` of `members`, `memberRoles` and `memberVoice`, the existing
  `server:memberLeft` emit and `chan:` socket eviction, and, new, removal from the server's live
  voice call when they are in one (the `disconnectMember` steps: `voiceRoomOfUser` → the channel
  belongs to this server → `evictFromVoice` → `dropFromCall` → emit `voice:disconnected`). Kick,
  leave and ban all go through it.
- `PUT /servers/:sid/bans/:uid` (writeLimit). Body `{ reason?: string, deleteMessageSeconds?:
  0 | 3600 | 21600 | 43200 | 86400 | 259200 | 604800 }`. Refuses yourself (400), the owner (403)
  and anyone `canActOnMember(…, 'BanMembers')` refuses (403). Works on non-members too (someone
  who already left). Records the ban (a second ban keeps the first record), removes them if they
  are a member, then deletes their channel messages in this server from the chosen window and
  announces each with the existing `message:deleted` event to that channel's room.
- `DELETE /servers/:sid/bans/:uid`: Ban Members (the owner always). Idempotent.
- `GET /servers/:sid/bans`: Ban Members. `{ bans: [{ user: { id, username, displayName, avatar,
  avatarCrop }, reason, createdAt }] }`, newest first.
- Joins refuse a banned account with 403 "You are banned from this server". `joinViaInvite` and
  `joinPublicServer` check before their atomic update (so a ban is never reported as "server is
  full") and re-check after a successful write, undoing the join if a ban landed in between.
  `previewInvite` adds `banned: true` for a banned viewer.

### Client

- `useApi.ts`: `banServerMember(sid, uid, body)`, `unbanServerMember(sid, uid)`,
  `getServerBansApi(sid)`.
- `userMenu.ts` and `voiceOccupantMenu.ts`: the two rows, behind gates computed in ChatApp from
  `myAccessIn(sid)` and the member row.
- New `KickMemberModal.vue` and `BanMemberModal.vue` on `ModalBase`. The shared `ConfirmModal`
  has no field slot and ChatApp's confirm state is a closed shape; two small dialogs are clearer
  than bending it.
- ChatApp's `server:memberLeft` handler: when it is you, `removeServer`, go to Friends if you were
  there, leave voice if your call was in that server.
- `ServerSettingsModal.vue`: NAV entries gain an optional permission; Bans becomes ready and is
  shown to the owner and Ban Members holders. New `components/settings/server/BansPage.vue`.

## Out of scope

Timeout (not on the roadmap), the audit log (a later item, which adds the kick reason), banning
from a message author's name (message authors have no user menu yet), bulk bans, IP bans.

## Tests

Server: `server/__tests__/serverBans.test.ts`, plus kick-in-voice coverage. Client: the menu
builders and the Server Settings nav gate. `permissionMeta.test.ts` keeps failing both ways. A
headless browser check walks kick, ban, a refused rejoin and a revoke.
