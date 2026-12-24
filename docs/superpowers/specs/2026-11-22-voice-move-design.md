# Move a member between voice channels — design

Date: 2026-11-22 · Go-ahead: the owner, 2026-11-22 · Built 2026-12-24 on the channel access rules
(`2026-12-23-channel-access-design.md`)

## Why

Move Members today means "disconnect" only, and its description says moving is not built.
Moderators on Discord drag people between voice channels all the time; Skycord copies that
muscle memory (PRODUCT.md).

## What people see (Discord is the reference)

1. **Move To.** Right-click (long-press on a phone) someone in a voice channel. Between
   Server Deafen and Disconnect: **Move To ▸**, a submenu listing the server's other voice
   channels in sidebar order (the current one left out). Picking one moves them. Shown only when
   you may act on them with Move Members (`canActOnMemberUI`), and never on yourself.
2. **Drag and drop (desktop).** Drag a person from one voice channel onto another voice channel
   in the sidebar to move them. Only people you may move are draggable. Phones use Move To.
3. **The moved person.** Their call switches to the new channel by itself, and a toast says
   "You were moved to ‹channel›". Everyone else sees them leave one channel and appear in the
   other.
4. **The mover.** Toast "Moved ‹name› to ‹channel›", or the server's reason when it refuses.
5. **Rules, as Discord.** The mover must be able to see and connect to the destination
   (Discord's developer docs, Modify Guild Member: the requester needs Move Members and
   permission to connect; nothing is required of the person moved beyond being in voice). The
   person moved only has to be able to SEE the destination, so a moderator can drag someone
   into a channel they cannot join on their own, Discord's "waiting room" pattern. Seeing is
   kept because their client has to know the channel to show them in it. Moving into a full
   channel is allowed, and anyone holding Move Members may join a full channel themselves.
6. **Permission text.** Move Members: "Move members between voice channels, or disconnect them.
   They can also join a full voice channel and move others into one."

## How it works

### Approaches considered

- LiveKit's `RoomServiceClient.moveParticipant`: rejected. Two voice channels of one server can
  live on different media servers (`resolveVoiceServer.ts` resolves per channel), where a
  LiveKit-level move is impossible, and the client does not handle LiveKit's `Moved` event.
  Two paths for one action would also be two sets of bugs.
- **The server tells the moved person's client to switch, with an eviction backstop (chosen).**
  The client re-joins through the normal token path, so every existing check (Speak, Video,
  server mute and deafen in the grant) applies at the destination. If the client does not
  switch within 8 seconds (an old client, a frozen tab), the server evicts it from the old
  room, which is exactly what Disconnect already allows the mover to do.

### Server

- `POST /servers/:sid/members/:uid/voice/move` (writeLimit), body `{ channelId }`, in
  `voiceModerationController.ts` next to `disconnectMember`:
  - target must be a member (404), not yourself (400 "Click the channel to move yourself"),
    and `canActOnMember(…, 'MoveMembers')` (403 "You cannot move that member");
  - Move Members must also survive the channel rules of the source and of the destination (403, the
    same message): a channel can take it away from a role. A channel rule alone grants nothing, and
    Disconnect and server mute stay server-wide;
  - target must be in a voice channel of this server (409 "They are not in a voice channel");
  - destination must be a voice channel of this server (404) other than their current one
    (400 "They are already in that channel");
  - the mover must also see the channel the person is in (409 as above, so a private channel is
    not revealed);
  - the mover needs View Channels and Connect in the destination, the target View Channels,
    resolved through category and channel overwrites like the token mint (403 "You can't join
    that channel" / "They can't see that channel"; a destination the mover cannot see answers
    404, like one that does not exist);
  - then: record that they were **moved in** to that channel, emit
    `voice:moved { serverId, userId, fromChannelId, toChannelId }` to `user:<target>`, and wait
    8 seconds: if they have not left the old channel, remove them from it.
- **Moved in** (`server/utils/movedIn.ts`, in memory) replaces the one-use pass first planned: the
  access rules hold for as long as a call runs, so a pass spent at the door would have them
  removed at the next check. It lets them sit there without Connect for 30 seconds to arrive,
  then for as long as they are seated, and 60 seconds to come back after a dropped connection.
  Hanging up, switching channel, being removed or being disconnected ends it, even before they
  have arrived. It never gets anyone past View.
  - Response `{ userId, fromChannelId, toChannelId }`.
- Token mint (`voiceController.ts`): somebody moved in skips the Connect refusal and the
  full-channel refusal; holding Move Members in that channel skips the full-channel refusal. View Channels, Speak, Video and server mute and deafen
  apply exactly as before.
- The record and the wait are per-process, like the call seats; this is noted where they live
  (one API process today).

### Client

- `useApi.ts`: `moveMemberVoiceApi(sid, uid, channelId)`.
- `voiceOccupantMenu.ts`: the Move To submenu, gated by a new `canMove` from
  `voiceModerationFor`, listing `groupedChannels` voice channels except the current one.
- ChatApp: `moveVoiceMember(sid, target, channelId)` → API → toasts; a `voice:moved` handler
  that, when it is you and you are in `fromChannelId`, switches the call to `toChannelId`
  by joining it, as an intentional leave so the auto-rejoin does not fire. What they are looking
  at stays put, unless it was the stage of the channel they were moved out of.
- Drag and drop: occupant rows get `draggable` when you may move them, with a data type of
  their own so the existing channel drag ignores them; voice channel rows accept that type.

## Out of scope

Moving yourself (clicking a channel already does that), moving several people at once,
Discord's "move everyone in this channel" (not asked for), seamless LiveKit-level moves.

## Tests

Server: `server/__tests__/voiceMove.test.ts` (rules, moving in, the 8-second wait, the
full-channel bypass) and `movedIn.test.ts`. Client: the Move To submenu and the drop decision as pure functions.
A headless check moves a second test user between two channels.
