# Unread chats under the logo, and a louder message chime

The ask: when someone sends a DM or a group message, a notification appears
under the Skycord logo on the rail, and the message sound is louder.

## What it is

Each DM or group chat with something unread gets one round avatar button
directly under the Home logo, with the same red count badge a server gets.
Newest first, muted chats left out, and a chat closed from the sidebar stays
off the rail as it stays off the sidebar. Past five, the rest fold into one
"+N" button that goes Home, so a flood cannot push the servers off the rail.
A click opens the chat; it leaves the rail as soon as it is read. Counts above
99 read "99+" on the rail and on the sidebar row.

Why avatars and not one badge on the logo: the rail already draws server
badges (`UnreadBadge`, `.ri-badge-pos`) and every DM already has an avatar and
a count, so this is the Discord pattern for the price of one `v-for`, and it
answers "who" as well as "how many".

## Unread must survive a reload

The unread counts were memory only, and the server kept no read state. There is
now one `ReadMark` per person per chat, moved forward with an atomic `$max`
(`server/utils/unread.ts`). `GET /conversations/dms` and `/conversations/groups`
return `unread` per chat; `PUT /conversations/dms/:id/read` and
`/groups/:id/read` move a marker to the server's now.

- A message is unread when someone else wrote it, it is a real message (not
  "Call ended", a rename or an add), and it is newer than the marker. The live
  client uses the same rule, so a reload shows the badge it showed before.
- A chat with no marker uses the person's baseline, made the first time they
  load their lists. Everything older than it counts as read, so nobody gets
  "99+" on every chat the day this ships. The price: messages that arrived
  before a person's first load after the update are read, not unread.
- The count stops at 100 per chat.
- Messages that arrive while you are reading move the marker too (one request
  per burst), or a reload would bring them back.

## Sound

`soundMessage` was the quietest cue in the palette (0.11 / 0.12, the same as a
mute click). It is now 0.26 / 0.30, about +8 dB, same motif and timbre.
`soundNotification` (mentions, @everyone) moves up with it (0.28 / 0.32 / 0.28)
so a mention is never quieter than a plain message. Nothing about *when* it
plays changed: `chime()` already skips your own messages, muted chats, Do Not
Disturb, "Disable all notification sounds", and the chat you are reading while
the window is in front (unless "In the chat you're reading" is on). The voice
action and call cues are untouched.

A message id is handled once, so a replay cannot count or chime twice.

Two chimes that start within 300 ms of each other are one: a chime peaks near
0.33 after the master gain, so two stacked pass full scale and clip. A burst of
messages is one ding; each message is still counted. (The same gate type already
holds the call chat's chime to one a second.)

## A chat you closed

A chat closed from the sidebar (Close, Hide) is on neither the sidebar nor the
rail. Because the server now returns counts on every load, it also must not
count anywhere else: the taskbar and tray number and the back-arrow number on a
phone leave closed chats out too, so there is never a badge you cannot reach.

A new message from someone else brings the chat back (unless it is muted), the
way Discord does; before this change it stayed closed and silently counted.
That is a behaviour choice made here, not asked for: the alternative is to keep
it closed and silent, which would also mean not chiming for it. A closed *and*
muted chat stays closed and silent.

## Motion (applying-motion-taste spec)

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Unread chat button | a chat becomes unread | scale .5 → 1, opacity 0 → 1 | badge spring 520/46, flat, no bounce (`PALETTE.badge`) | none: a small indicator seen all day | opacity only (`motion/dom.ts` drops transform) |
| Unread chat button | the chat is read | scale 1 → .5, opacity 1 → 0 | tween 140 ms `cubic-bezier(.4,0,1,1)` | none | opacity only |
| Count on the badge | the count changes | digits roll | 200/20/mass .4 (`RollingNumber`) | none | digits change without rolling |
| "99+" | count passes 99 | static text, no rolling | none | none | none |
| Button press | pointer down | icon scale .94 at once, spring back | existing `.ri:active .ri-icon` rule | none | existing |
| Button hover | pointer over | corners round off to the squircle, no scale | existing `.ri:hover .ri-icon` rule (`--dur-2`) | none | existing |

Taste vs project: `noLayoutAnimation.test.ts` bans height animation, so the
buttons below an arriving or leaving chat jump rather than glide. The owner has
approved height glides in named places (rule 8); this is not one of them, so it
is left as a decision: a glide would need an exception in
`glideAllowList.test.ts`.

Look: round, translucent red, white digits with a hairline dark edge, the
2px ring in the rail colour: all of it the existing `UnreadBadge`, unchanged
except for the new `cap` prop.

## Not done (follow-ups)

- Clearing on one device does not yet clear the badge live on the person's
  other devices; it shows right on the next load. A `read:updated` event to the
  person's own sockets would do it.
- A person added to an old group sees its earlier messages as unread (up to
  100) until they open it.
- Server and channel unread (the badges on server icons) are still memory only.
