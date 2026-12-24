# Channel access, voice moves and permission-aware controls

Date: 2026-12-23 · Go-ahead: the owner, 2026-12-23 ("use your picks")

## Why

The owner: "now moving users around, role, and text and voice privacy like who can see and
access, and the rest of the options depended on roles".

Roles, per-channel and per-category overwrites and private channels already exist
(`2026-09-02-channel-permissions-design.md`, `2026-12-12-server-roles-finish-design.md`).
What is left:

1. Access rules hold for as long as something is happening, not only when it starts.
2. Moderators can move people between voice channels.
3. The app shows only what the person may do.

Open: the owner has not said what they tried with roles or privacy that did not work.

## Three slices, three pull requests

1. **Access rules** (this document, below).
2. **Voice move:** the design of 2026-11-22 (`2026-11-22-voice-move-design.md`, added with that
   slice), with the "moved in" rule below.
3. **The app:** composer, reactions, pin and delete follow the channel's permissions; locked and
   private channels are marked; a Private switch when creating a channel; Manage Server can edit
   the server profile; people with Manage Messages skip slowmode.

Out of this round: server nicknames, the per-server "Allow DMs from members" switch.

## Slice 1: access rules

### Voice

- **May stay** in a voice channel: View Channels, and either Connect or having been moved there
  by a moderator (slice 2 sets that; until then nothing does). Losing View always removes.
- Whenever roles, a role's permissions, a channel's or category's overwrites, or a channel's
  category change, everyone in that server's voice channels is checked again. Whoever may not
  stay is told and removed. Whoever stays gets their current Speak and Video (with any server
  mute or deafen) applied to the live call.
- The roster check does the same for anybody whose live permission differs from what it should be
  (taken while they were still connecting, an older token, two changes landing out of order).
  Nothing is sent when it already matches, so a save that changes nothing for somebody never
  touches their call.
- Losing Speak silences the microphone only; screen-share audio belongs to Video. Losing Video
  stops the camera and screen share.
- Deleting a voice channel, or the server, removes the people in it.
- The media server does not forget a token when somebody is removed (revocation is a LiveKit
  Cloud feature), so the roster sweep also removes anybody it finds in a voice room who may not
  be there, and a token lasts 10 minutes instead of 6 hours. LiveKit refreshes the token of a
  connected client by itself; the app's rejoin asks for a new one.
- In the app, a microphone that was never opened stays shut when Speak is granted; one silenced by
  a moderator comes back when that is lifted. (A choice made here.) A removal notice also calls
  off a join still in progress.
- A lookup that fails removes nobody. The music service's participant is never touched.
- Direct and group calls are unchanged.

### Messages

One rule for acting on a message, over the socket and over HTTP: you must still be able to open
the conversation (server member with View Channels; group member; DM participant).

- React and pin keep their extra permissions (Add Reactions, Manage Messages).
- Deleting your own message needs the rule above. Deleting another's also needs Manage Messages.
- Editing needs it and, in a channel, Send Messages: a read-only channel takes no new words.
  (A choice made here; Discord lets an edit through.) The app takes a refused edit back and says
  so.

### Smaller

- An invite can only point at a voice channel its creator can see.
- Missed-message summaries leave out channels whose history the person may not read.

## Slice 3: the app

The app greys out what the server would refuse. It decides nothing: every endpoint checks again.

- `GET /servers/:sid` carries the caller's permissions per channel (`me.channels`) and which
  channels are private (`privateChannels`): kept from @everyone by the category's or the
  channel's own rules, whatever @everyone holds server-wide. A channel missing from the map gets the
  server-wide answer, which is right for one with no rules of its own; one created with rules
  asks everybody who has the app open to refetch.
- Without Send Messages a short note stands where the composer was, and reply and edit are not
  offered. Starting a reaction needs Add Reactions; joining one does not. Pin and deleting other
  people's messages need Manage Messages, which also skips slowmode. Without Read Message History
  the empty channel says so. Losing or gaining it reloads the channel on screen.
- A channel that locks while open is left, and the keyboard steps over locked channels. A reply
  from a notification goes only to the channel it named. Until a server's detail has loaded the
  composer stays, rather than showing a refusal.
- Move To and dragging offer only channels the mover may connect to and move into.
- A private channel carries a small lock. A channel shown only as locked is greyed out, says so
  when clicked, and is never the one the app lands on.
- `POST /servers/:sid/channels` takes `private`, which needs Manage Roles. The rules are written
  with the channel, so the name is never announced to somebody who cannot see it. @everyone loses
  View Channels (and Connect in a voice channel); a creator who would be shut out is let in by
  name, with no more than they hold in that category; inside a category that is
  already private nothing is added, so the roles it lets in keep the channel. The switch is not
  offered on a server too old to have this.

## Approaches considered

- **Check on every change, and again in the roster sweep (chosen).** One rule, applied where
  permissions change and where the media server is already asked who is in a room. Immediate for
  the normal case, and it catches a client that reconnects by itself.
- Check on change only: simpler, but a removed person could reconnect with the token they hold.
- LiveKit webhooks on join: immediate, but needs every self-hosted media server configured to
  call back, which the installer does not do.

## Not covered

The tests fake LiveKit: what a real media server does with an already published track, or with a
call that runs past a token's 10 minutes, has not been tried.
