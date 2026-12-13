# Call sounds, who's watching a stream, and hover previews: design

Date: 2026-12-13 · Branch: `voice-share-presence` (worktree `H:\projects\sykord-wt\voice-share-presence`, off main `eb354e1`) · Asked for by the owner on 2026-12-13; their picks were approved the same day ("Go with your picks").

## Why

The owner's words: "we need to add sounds to actions in the voice as well like some on started a share screen, some one joined the share screen screen for the person who is sharing some on sent a message. another thing on a share screen people in the chat should be able to see who is watching the share screen … and a preview for share screen on hold on the voice".

Skycord is voice-first. A call today is silent about what happens in it apart from people arriving and leaving:
- nobody hears a share start;
- a sharer cannot tell whether anyone is watching;
- a LIVE badge in the sidebar says nothing about what is on screen until you join.

Three parts, built and committed in this order so a later part cannot hold up an earlier one:

1. **Who is watching a stream:** faces on the stream tile, and the state behind them.
2. **Call sounds:** share started, someone watching your stream, a message in the call's chat.
3. **Hover previews:** a card on a LIVE person in the voice list (pic 1), and the server rail card showing who is streaming (pic 2).

The reference screenshots (another app) are for the idea only. Everything is drawn in Skycord's own look and motion (DESIGN.md, `applying-motion-taste`).

## Goals, non-goals, anti-goals

**Goals**
- Everyone in a call can see who is watching each stream, on the stream itself.
- The sharer hears someone start watching. Everyone hears a share start and a message land in the call's chat. Each sound can be turned off.
- From the sidebar, without joining, you can see what someone is streaming and go straight to watching it.
- From the server rail, you can see who is in voice in a server and who is streaming.

**Non-goals**
- No sound for a share ending or someone leaving your stream.
- No new switch for the existing join/leave sounds.
- No live video in the hover card.
- No preview in DM or group calls: they have no voice list to hover.
- No hover cards on phones.

**Anti-goals** (failures even if it works)
- A sound for something that already happened before you arrived, or a sound repeated by a reconnect. For example: joining a call where two people are already sharing, or a LiveKit reconnect re-announcing every share.
- A deafened person hearing other people's call sounds.
- Watching lists going to people who are not in the call.
- A hover card that flickers, sticks open, or can't be reached with the pointer.
- Breaking the "nothing is downloaded until Join stream" rule for video. The preview is a still picture, chosen deliberately (see Approaches).

## How things work today (what this builds on)

- **Sounds.** These are synthesised tones in `src/composables/useSounds.ts`: an F–C fifth in a low register, played on one AudioContext through `play()`.
  - Settings live in `notificationPrefs.ts` (localStorage `skycord_notifications`) and appear in Settings › Notifications › Sounds (`NotificationsPage.vue`), which has Preview buttons.
  - `play()` checks only `allSoundsOff`. **Deafen does not silence any cue today.** PR #38 silences LiveKit audio elements, not this AudioContext.
- **Watching.** Watching is a local choice. Join stream adds the sharer to `joinedStreams` (`useVoice.ts`), and `subscriptionPolicy` then downloads the screen.
  - The server knows who is *sharing*, but only in voice channels (`voiceStates`, through `voice:state`). Nobody knows who is *watching*.
- **Stream tile.** It lives in `CallStage.vue`. LIVE is at the top right, with fullscreen below it. For viewers, Leave stream is at the top left, on hover (always shown on touch). On a phone, a share fills the slot in `PhoneStage.vue`.
- **Faces.** The "pic 3" group is `VoiceAvatarGroup.vue` with `avatarGroup.ts`. `visibleFaces(list, max)` already returns max−1 faces plus a count.
  - The name tooltip is teleported to `body`, 25px above.
  - "+N" expands inline.
  - The ring uses the sidebar colour (`--bg-raised`).
- **Rail card.** `railPreview` / `.rvp` in `ChatApp.vue` (~1080–1177 and ~5201) shows the server name, a state line, and each occupied voice channel with up to 6 people as rows.
  - It has no streaming info.
  - It has `pointer-events: none` and opens on `mouseenter` only.

## Approaches considered

**Who is watching: where the state lives**
- *LiveKit's own subscription events.* Not possible: in livekit-client 2.20, `LocalTrackSubscribed` fires for the first subscriber only and carries no identity.
- *LiveKit participant attributes.* Each watcher would set `watching=…` on itself. This needs the `canUpdateOwnMetadata` grant, which also lets a client rename itself in the call. Rejected.
- **Chosen: a socket event to the Skycord server**, which keeps the state per call and sends it to the people in that call only. It works the same for voice channels, DMs and groups.

**The preview in the LIVE card**
- *Live peek.* Subscribe to the stream while the card is open. Shares publish without simulcast, so this downloads the full stream (2–8 Mbit/s). It also only works for people already in the call. Rejected.
- *No picture.* Rejected by the owner.
- **Chosen (owner, 2026-12-13): a snapshot.** The sharer's app sends one small still picture every 20 seconds. The API keeps only the latest one, in memory. The card shows it to anyone who can see the channel, in the call or not.
  - What this costs: such people see a small picture of the screen without pressing Join stream, as on Discord.

**The message sound**
- *Any message from someone in the call, in any chat.* Too broad.
- *Nothing new.* Rejected.
- **Chosen (owner): the call's own chat.** See 2c.

## Part 1: Who is watching

### State (server + client)

**Client → server: `stream:watching`**, with payload `{ sharers: string[] }`. These are the user ids of the people whose share this client is watching, which is `joinedStreams` (and only shares still live, since `forgetEndedShares` already drops ended ones).
- The client sends the whole list every time `joinedStreams` changes. It sends it again after every `call:join` / `call:rejoin` it makes, because a new socket starts empty.
- The payload names no room. Like `voice:state`, the server uses the one call room this socket holds a seat in, of any kind (`voice:`, `group:`, `dm:`). A socket with no seat is ignored.
- The server validates the list:
  - not an array → ignore;
  - keep only non-empty strings;
  - de-duplicate;
  - drop yourself;
  - drop ids not seated in the same room;
  - cap at 25 entries (more than a 100-member server's sane number of simultaneous shares).
- Unchanged from what is stored → no broadcast. That stops a reconnect or a redundant report from fanning out.

**Server state:** `streamWatchers: Map<room, Map<sharerId, Map<watcherId, since>>>`. It lives beside `voiceStates` and is per-process, like `activeCalls` (the documented single-process constraint). Watchers are ordered by `since`, earliest first. A watcher still listed in a new report keeps their `since`, so a reconnect doesn't reorder the faces.

**Cleared when:**
- someone's last seat in the room goes (`personLeft`): remove them as a watcher everywhere, and as a sharer;
- the room empties (dropped with the rest of the room state);
- in a voice channel, someone's `voice:state` `sharing` goes true → false: drop that sharer's watchers. This is a backstop. In DM and group calls the watchers' own clients re-report without the ended share.

**Server → clients: `stream:watchers`**, with payload `{ room, streams: Record<sharerId, watcherId[]> }`. It is the room's complete state, sent:
- to the sockets that hold a seat in that room, and nobody else. Not `chan:<id>`: who watches whom is call business, not server news;
- to the asking socket alone, right after its `call:join` and `call:rejoin`, so a newcomer or a reconnect has the current state.

The client keeps it as `streamWatchers` (a ref keyed by room). It replaces the stored value wholesale on each payload, the same way `call:state` replaces `voiceStates`. It is cleared when you leave the call.

**Trust:** the list is reported by each client, so a modified client can watch without being listed. That is acceptable: it reveals nothing about anyone else.

The socket contract is audited by the `socket-event-auditor` agent before the part is done.

### UI: faces on the stream tile (desktop)

- **Where.** The top-left corner of a share's tile (the spot the owner marked in pic 4). This covers both the loaded picture and the "Join stream" tile, so people who haven't joined see who is watching too. It shows for everyone in the call, the sharer included. It shows only while at least one person is watching.
  - It is hidden on spotlight thumbnails (88px tall at most), where Leave stream already hides.
- **Leave stream moves** from top left to **bottom right** of the share tile, the corner a share leaves free (the name pill is bottom left; LIVE and fullscreen are top right). It is still revealed on hover and focus, always shown on touch and in a fullscreened cell.
- **Faces.** The `VoiceAvatarGroup` faces with `max = 4`:
  - up to 4 watchers: all faces;
  - 5 or more: three faces and a count (6 watchers → a, b, c, +3);
  - you are included if you are watching;
  - order: earliest watcher first.
  - The group sits on a small `--media-veil-strong` pill so it reads on any picture. Faces are 24px with a 2px ring in the veil colour (a new "media" surface variant of the component; the sidebar keeps its ring).
- **Names below.** Hovering a face (mouse) shows the name in a label **below** the face, gliding face to face exactly as the sidebar's does, but under it. Keyboard focus shows it too.
- **The count.** Hovering the count (mouse) or clicking/tapping it opens a small list under the pill: avatar and name for each watcher not shown as a face.
  - It closes 200ms after the pointer leaves both the count and the list, on Esc, or on an outside click.
  - The list scrolls past 8 rows (at most 25).
- **Clicks.** A face opens that person's profile popout. Clicks on the faces never reach the tile's own click (focus / back to grid).
- **Fullscreen.** The label and the list render inside the tile (not teleported to `body`), so they still show when one tile is fullscreened.

### UI: phones (owner's pick)

When a share holds the phone stage's slot (its picture, or the "Join stream" tile):
- the same faces (max 4) sit at the top left of the slot, under the call screen's top bar;
- they hide and show with the call controls (the stage's existing `hidden` state);
- tapping any face or the count opens a bottom sheet (`BottomSheet.vue`) titled "Watching", listing every watcher with avatar and name. Tapping a row opens that person's sheet, as elsewhere on the phone stage;
- there are no hover labels on touch.

## Part 2: Call sounds

### The cues

Three cues are added to the palette in `useSounds.ts`, in the same family (triangle and sub-octave voices, low register, real attack). Final notes are tuned by ear against the existing cues and shown to the owner through the Preview buttons:
- **`soundShareStart`**: someone in your call starts sharing. A rising "something opened" gesture, distinct from someone joining (A3→D4) and from the music roll. My pick: a rising fourth with a held top note, quieter than your own call join.
- **`soundStreamWatcher`**: someone starts watching your stream. A small, soft two-note lift (it can fire often in a big call), the quietest cue after the message chime.
- **Chat message in the call**: reuses `soundMessage`. A message sounds like a message everywhere; what is new is when it plays.

### When they play

**Share started.** A remote participant publishes a screen share (LiveKit `TrackPublished`, source ScreenShare) in your call. It never plays for:
- your own share;
- the music service;
- a share that was already live when you joined;
- a share re-announced by a reconnect.

The client keeps the set of screen publication sids seen in this call. Sids present when the room connects or reconnects are added silently, and only a sid never seen before plays. The set is cleared when you leave the call.

**Someone watching your stream.** While you are sharing, a watcher id appears in `stream:watchers.streams[you]` that was not there in the previous payload. Rules:
- the payload you receive on (re)joining sets the baseline silently;
- starting a new share starts from an empty list;
- the same person re-watching within 10 seconds doesn't play it again (my pick: stops a flaky connection from chiming).

**A message in the call's chat.** The call's chat is:
- in a DM call, that DM;
- in a group call, that group;
- in a voice channel, the text channel you have open in that server, and the voice channel itself (inert until voice channel chat ships).
  - "Open in that server" means `activeChannelId` while the server on screen is the voice channel's server. The app keeps no per-server memory of the last channel, so while you browse another server only the voice channel's own chat counts (my call).

The rule:
- A message from someone else in one of those chats plays `soundMessage`, or `soundNotification` for a mention, **even when that chat is on screen**. Today an on-screen DM call chat makes no sound unless "In the chat you're reading" is on.
- It replaces the normal message sound for that message, never adds a second one.
- It does not play under Do Not Disturb or in a conversation you muted, matching the existing chime.
- At most one per second (my pick), so a burst of messages is one ding, not a drumroll.

The rule is added to `notifyRules.ts` `chime()` as pure logic. `RuleState` gains the call's chats, the deafen state and the new switch.

### Deafen (owner's pick)

Deafened means no sounds about other people in the call. That covers someone joining and leaving (existing cues), a share starting, someone watching, the call's chat messages, and a music channel opening.

These still play while deafened:
- your own mute, unmute, deafen and undeafen;
- your own call join and leave;
- disconnect;
- the incoming call ring and the dial tone;
- message chimes from conversations that are not the call's chat.

How: `play()` gains an "about others" flag. `useSounds.ts` asks a registered source whether you are deafened, the same registration pattern as `blurOn()`, so `useSounds` doesn't import `useVoice`. `useVoice` registers `() => voice.connected && voice.localDeafened`. Outside a call nothing is "about others", so the out-of-call deafen preference changes nothing here.

### Settings

Settings › Notifications › Sounds gains a small "In calls" group of three rows, each with Preview and a switch (default on):
- "Someone starts sharing their screen"
- "Someone starts watching your stream"
- "Messages in your call's chat"

These are stored in `notificationPrefs` as `shareSound`, `watchSound` and `callChatSound`. "Disable all notification sounds" silences them, and its hint already says so. Preview plays whatever the switch says, as the ring's Preview does. Rows are inert (`.nt-off`) while all sounds are off.

## Part 3: Hover previews

### A. The LIVE card (desktop, mouse and keyboard)

**Where it opens.** On someone's row in an open voice channel's list (`VoiceOccupantList`) while they are sharing, and on their face in a folded channel's faces (for a sharer, the card replaces the name label). It opens after the tooltip's open delay (`TIP_OPEN_DELAY`), so a pointer passing over the sidebar doesn't open cards. Keyboard focus on the row opens it too. Your own row never opens one.

**What it shows** (about 300px wide, placed to the right of the sidebar row, vertically centred on it, kept on screen):
1. Their avatar (32px) and name; under the name, a LIVE pill and "Streaming now".
2. The preview: a 16:9 picture box showing the latest snapshot.
   - While loading: the skeleton sheen (`Skeleton.vue`).
   - No snapshot yet, or it failed: their colour with a monitor icon, and "No preview yet".
   - It refreshes every 20 seconds while the card is open.
3. Who is watching (if anyone, and you are in that call): the faces, max 4, small. Outside the call you don't receive the watcher state, so this line is absent.
4. One button, full width:
   - **"Watch stream"**. If you're in that call, it joins the stream and brings the stage up, focused on it. If you're not, it joins the voice channel (the existing `joinVoiceChannel`, which moves you out of any other call as clicking a voice channel does) and then joins their stream as soon as their share appears in the room. It gives up quietly after 15 seconds (my pick).
   - **"Go to stream"** if you are already watching: brings the stage up, focused on it.

**Staying open, closing.**
- The pointer can travel from the row into the card. The card stays open while the pointer is on the row or the card, and closes 200ms after it leaves both.
- It also closes on Esc, on the sidebar scrolling, on a click elsewhere, and the moment the share ends or the person leaves (with the exit motion; never left showing a stream that is gone).
- Moving straight to another sharer's row while a card is open moves the same card there and swaps its content (one surface that follows the pointer), instead of closing and reopening.

### The snapshot pipeline

**Sharer's app.** It only does this in a voice channel call, while its screen is published.
- It takes a still from its own screen track and draws it into a canvas: 320px wide, aspect kept, at most 240px tall.
- It encodes a JPEG at quality 0.6 (typically 8–20 KB) and uploads it.
- First upload ~2s after the share starts, then every 20s.
- It uses `ImageCapture.grabFrame()` where available (it works while the page is in the background, which is usual while sharing), and falls back to the track's own video element.
- Browsers throttle timers in background tabs (Chrome: about once a minute after 5 minutes), so a background web tab may update less often. That's accepted. The Electron app is not throttled.
- A failed upload is dropped silently, and the next tick tries again.

**API.**
- `PUT /api/voice/stream-preview`, body `image/jpeg`, at most 48 KB.
  - The caller must hold a seat in a `voice:` room and be marked sharing there (`voiceStates`).
  - The bytes must start with the JPEG marker `FF D8 FF`.
  - At most one upload per 5 seconds per user (429 otherwise).
  - It stores `{ bytes, at }` keyed by room + user, replacing the previous one.
- `GET /api/voice/stream-preview/:channelId/:userId`.
  - Allowed when `canJoinCall('channel', channelId, viewer)` allows it. Otherwise the answer is the same 404 as "no snapshot", so the endpoint can't be used to probe channels.
  - Responds with `Content-Type: image/jpeg`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
- Snapshots are dropped when the sharer stops sharing (`voice:state`), when their last seat goes (`personLeft`), and when the room empties. Memory only, never written to disk, no history.

**Privacy line.** Sharing starts from one button and the OS picker, so there is no options panel to explain this in. In a voice channel, the Share button's tooltip says "Share your screen · people who can see this channel see a small preview". My pick: a line, no switch. A switch can follow if the owner wants one.

### B. The server rail card (desktop, mouse)

The existing card, upgraded. Same trigger, same delay, still not a menu (no pointer inside).
- **Header:** the server name, then a summary line from live state, for example "4 in voice · 1 streaming". Unread or "You are in voice" stay as today when they apply. The rail item's `aria-label` carries the same summary.
- **Per occupied voice channel:**
  - its name (as today, including "In a voice channel" when the name is unknown);
  - a row of faces of who is in it (up to 6, then a count);
  - if anyone there is sharing, a second row: a LIVE pill, then the sharers' faces.
  - This matches pic 2: faces, not one row per person. Names are not shown (the card can't be hovered); the sidebar has them once you open the server.
- **Sharing info** comes from `voiceStates` (already sent server-wide with `call:state`).

### Motion (taste table, `applying-motion-taste`)

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Watcher face arriving | someone starts watching | slides into the stack x −14px → 0, fade | slide 200/20 | — | fade only |
| Watcher face leaving | someone stops watching | fade out | 140ms `--ease-in` | — | same |
| Face hover lift | pointer on a face | translate −30% | lift 300/17 | — | no lift |
| Name label below | hover/focus a face | first: scale .7 → 1 + fade from the face; then glides face to face | tooltip 400/29 | — | appears in place, fades |
| "+N" list | hover/click the count | grows from the count: scale .9 → 1 + fade; rows 33ms apart, x 8px → 0 | 220ms `[.215,.61,.355,1]`; rows 300ms same curve | 4px → 0 (panel and rows) | fade only |
| "+N" list close | leave / Esc / outside | scale → .96 + fade | 150ms `[0,0,.58,1]` | → 4px | fade |
| Leave stream reveal (moved) | hover/focus | opacity | `--dur-1` as today | — | same |
| LIVE card open | hover delay elapsed | grows from the row's right edge (origin left centre): scale .9 → 1 + fade | 220ms `[.215,.61,.355,1]` | 4px → 0 | fade only |
| LIVE card move to another row | pointer to another sharer | glides to the new row; content swaps through blur | tooltip 400/29; swap 150ms out / 300ms in | swap 4px | jump + fade |
| LIVE card close | pointer gone 200ms / Esc / share ended | scale → .96 + fade | 150ms `[0,0,.58,1]` | → 4px | fade |
| Snapshot picture | image loaded | fade in from blur | 300ms `[.215,.61,.355,1]` | 4px → 0 | fade |
| Watch button press | pointer down | .97 at once, back on release | press 550/30 (`v-press`) | — | no scale |
| Rail card open | hover delay elapsed | grows from the icon's right edge: scale .9 → 1 + fade | 220ms `[.215,.61,.355,1]` | 4px → 0 | fade only |
| Rail card to another server | pointer to another icon | glides to the new icon; content swaps through blur | tooltip 400/29; swap 150/300ms | 4px | jump + fade |
| Rail card close | leave | fade into blur | 150ms `[0,0,.58,1]` | → 4px | fade |
| Phone "Watching" sheet | tap faces | existing BottomSheet motion | sheet 315/21 (existing) | as existing | as existing |

Everything that blurs carries `.blurs` or asks `blurOn()`, so the Light performance level and the Blur switch turn it off. JS springs go through `src/motion` and obey `motionMode()`.

**Taste vs project:** none of the above animates height or width (the "+N" list and the cards size once and scale), so the closed glide allow-list (`glideAllowList.test.ts`) is untouched. The rail card's motion changes from today's translateX(−4px) scale(.97) on `--dur-1` to the panel-open recipe. That is the approved recipe for a floating panel, not a new value.

## Constraints

- The test runner is vitest in node, with no DOM and no component mounting. New logic goes in small pure modules (as `avatarGroup.ts` does), and components stay thin. Inline logic in `ChatApp.vue` is kept to wiring.
- Server tests need the CI env vars, `VOICE_SERVERS_FILE` pointing at a missing file, and a private test database on the shared mongo container. `VITEST=1` turns off rate limits, so the snapshot rate limit is tested through its own pure gate.
- Mongo 4.4, no transactions. None of this touches the database: all new state is in memory.
- Never write the private Iran address anywhere in the repo.
- Overlap with other branches:
  - `fix-deafen-hearing` also edits `useVoice.ts` (`syncParticipants`, `ActiveSpeakersChanged`). This branch edits the room-event wiring and stream code, so expect a small merge, nothing semantic.
  - `music-bot` owns `useMusic.ts`, toasts and the call flyout. Not touched here.
  - The slider restyle owns sliders. Not touched here.

## Testing

- **Server** (vitest):
  - `stream:watching` validation (garbage, self, not-seated, cap);
  - fan-out only to seated sockets (never `chan:`);
  - no broadcast when unchanged;
  - snapshot to the joiner on `call:join` and `call:rejoin`;
  - clearing on `personLeft`, on sharing → false, and on room empty;
  - all three call kinds;
  - preview PUT (no seat, not sharing, too big, not JPEG, too soon) and GET (no permission → 404, none → 404, ok → bytes and headers);
  - snapshot dropped with the share.
- **Client** (vitest, pure):
  - the watcher diff for the "watching you" cue (baseline, new share, 10s repeat guard);
  - the share-start baseline (initial room, reconnect, own share, music identity);
  - `chime()` with the call's chats (on screen, deafened, DND, muted, mention, throttle);
  - the deafen gate on "about others" cues (others silent, own cues play);
  - `visibleFaces(list, 4)` giving a, b, c, +3 for 6;
  - the card's open/close/move state machine;
  - the snapshot scheduler (first after 2s, then 20s; stops on share end; DM/group never).
- **Headless** (harness `H:/projects/skycord-ux-review/harness/`: two demo users in "Lounge", one sharing):
  - desktop 1440×900 and phone 390×844, each with and without reduced motion;
  - the stream tile with watchers (more watchers for the +N case added through extra headless clients or a seeded payload in the test page, never a shipped debug hook);
  - the "+N" list;
  - the LIVE card with a snapshot;
  - the rail card with a streamer;
  - the phone "Watching" sheet;
  - the Settings rows.

## Left to the builder

- Exact notes of the two new cues, within the description above. The owner judges them by Preview.
- Component boundaries: whether the stage faces are `VoiceAvatarGroup` with new props (label below, teleport target, media surface, list-style count) or a sibling component sharing `avatarGroup.ts`.
- How the client authenticates the snapshot GET (the app's authorised fetch to a blob URL, as attachments do).
- How the "Watch stream" intent waits for the share to appear after joining a channel.
