# The phone app, redesigned

**Date:** 2026-12-27
**Surface:** the phone layout of the web client (≤768px), which is also what the Android app shows.
**Status:** picked by the owner on 2026-12-27: direction A, with the nine choices below. No phone screen has
been rebuilt yet. The server data it needs is built on this branch
(`docs/superpowers/plans/2026-12-27-phone-chat-list-data.md`).
**The owner's words:** "phone redesign take inspirations from telegram/whatsapp/discordmobile", and
"get a design started on both of these then the back end".
**Review page:** private to the owner. The direction and picks 1 to 9 were chosen there, on the mock. Picks 10
to 15 are shown in the mock but have no switch, so nobody has been asked about them one by one.

## Intent

Today's phone layout is the desktop's rail and sidebar on one screen with the conversation pushed over
them. It works, and it was the right first step. It is still a desktop laid out narrow: everything
starts at the top left, the list says less than a phone chat list should, and voice, the reason
Skycord exists, is a 12px speaker glyph.

The redesign borrows how Telegram, WhatsApp and Discord solve the same jobs on a phone. It does not
borrow how they look.

**Goals:** see who is talking without opening a server; read the list without opening a chat; reach
everything often used with one thumb; never lose the running call.
**Not goals:** the desktop layout, the call screen's own design, new features.
**It would be a failure if** the phone looked like one of the three apps, or if somebody had to hunt for
something they can find today.

## What feels wrong today

Seen by running the client at 390 and 430 wide with invented people, and checked in the code.

1. The rail repeats the direct message list and takes 68px, a sixth of the width.
2. Nothing sits at the bottom. The way home is the top left corner.
3. Rows have no time. A group says "5 Members" where the last message should be. Nothing says "You:".
4. Channel unread and mention marks live in the page's memory and are gone after a reload.
5. **A bug, not a taste:** tapping a server leaves its hover card over the channels, and buttons keep
   their tooltip after a tap. A phone sends `mouseenter` after a tap, and both
   `onRailHover` in `ChatApp.vue` and `src/directives/vTip.ts` open on it.
6. The connection notice covers the header it sits under.
7. Every message repeats the face and name, so about ten fit. There is no swipe to reply.
8. Long-press sheets give Copy ID the same weight as Reply.
9. One tap on a voice channel puts you live in the room.
10. A new account opens on an empty panel with one heading.
11. **A second bug:** go back from a chat to the list, and a new message in that chat gets no badge and is marked
    as read on the server, because the app still counts the chat as open. Slice 1 fixes it.

## The three directions

**The owner picked A.** B and C stay here as the record of what was weighed.

| | A. Four tabs (picked) | B. The rail, on its side | C. One list |
|---|---|---|---|
| Borrowed from | WhatsApp, Discord | today's Skycord | Telegram |
| Bottom of the screen | Chats · Servers · Voice · You | Chats, then one icon per server, then you | filters, search, new message |
| Where servers live | the Servers tab, rail kept inside it | in the bottom rail, one tap each | rows in the one list |
| Where voice lives | its own tab, plus "Live now" in Chats | on the server icons, plus the server's channels | "Live now" above the list |
| Costs | direct messages leave the rail | about four servers fit before scrolling | a channel is two steps deep |

**Why A.** Voice gets a place of its own, which is what the product is for. It is the only one where
the number of servers does not change how the bottom of the screen works. Discord tested a sideways
server list and went back to a vertical one because fewer servers were visible at once, which is B's
weakness. C is the calmest, but it hides the shape of a server.

**What all three bend.** PRODUCT.md says muscle memory is binding: the three columns, where things live
and what taps do must not change. No direction keeps that on a phone, because on a phone the three
columns are the problem. The desktop is not touched. The owner made that call by
picking A.

## Decisions already made (not reopened)

- The phone call screen (2026-10-25) stays as built. This design only gives it a place.
- The conversation stays one push deep, tracked by the finger (2026-08-25).
- People in a voice channel stay as rows that fold to faces (2026-12-07).
- Row 6b on the roadmap is built too, after slice 4. The owner said so on 2026-12-27.

## The picks

The owner chose 1 to 9 on the review page. Eight are what this design proposed. The camera switch is not:
it goes in the row of call buttons. 10 to 15 are this design's own calls, and the owner can overrule them.

| # | Question | Pick | Why |
|---|---|---|---|
| 1 | How messages look | bubbles in chats, rows in channels | two people read as a dialogue; many people need names and room |
| 2 | Swipe to reply | left | right is where the back swipe starts |
| 3 | Chat rows | swipe left for Mute and Pin, right to mark read | each is also behind a long press, so nothing is hidden |
| 4 | Running call | a bar at the bottom, above the tabs or the composer | mic and Leave sit under the thumb |
| 5 | Tapping a voice room | the name shows who is inside, Join joins | still one tap to join, no accidents |
| 6 | Channel rows | last message only when there is something new | the list stays short |
| 7 | Online from a phone | a small green phone in place of the dot | what the roadmap asks for |
| 8 | Front and back camera | **in the row of call buttons**, while the camera is on | the owner's choice, over the button on your own picture proposed here |
| 9 | How the reply swipe feels | 500/40, counts at 56px | tried on the page and kept |
| 10 | Friends | in the Chats header, with a badge for requests | not worth a tab |
| 11 | "Join calls with my mic on" | in You | the setting people look for on a phone |
| 12 | Copy ID and similar | behind More in every sheet | rarely used |
| 13 | Server menu | Invite, Create, Members, Settings as four large buttons, the rest below | the four things people open it for |
| 14 | Touch targets | 44px | DESIGN.md asks for 40; 44 is what the task and row 6b name |
| 15 | Blur | only on sheet rows | blurring a full-width page while it moves drops frames on cheap phones |

## Getting around

One stack: a tab, then a conversation, then details. Sheets sit over any of them.

**Back** (Android button, Android gesture, and the edge swipe) does the first of these that applies:

| Where you are | What back does |
|---|---|
| Keyboard, open row, sheet or call screen | closes it |
| In a chat or channel | the tab you came from |
| On another tab | Chats |
| On Chats, in a call | stays, and says why |
| On Chats | leaves the app |

This extends `backAction` in `src/composables/androidBack.ts`; its order stays. The fourth row is how the
app behaves today and has to stay: the Android app holds no microphone service, so Android silences the
microphone of a call in the background. Lifting that is a change to the Android app, not to this layout.

**Edge swipe.** The first 24px from the left goes back, on conversations only, following the finger. It
commits at half the width or on a flick. Swipe to reply ignores the outer 24px on both sides, because
Android's own back works from both edges. In a phone browser the browser owns the edge
(`canOwnEdgeSwipe` is true only in the installed app), so there the arrow and the browser's back do it.

**One hand.** Tabs, the call bar, the composer and sheets are in the lower half. A header
never holds the only way to do something done often.

## Screens

**Chats.** Header with friends and new message, search, "Live now" (rooms with people in them, with Join),
then one row per chat: face with presence, name, time, one line of the last message ("You: …", or the
speaker's name in a group), and on the right the mention mark, the count, the pin or the mute. A person in
a call shows the room's name in green. Typing replaces the line. Muted chats are dimmed and their count is
grey. Pinned chats come first.

**Servers.** The rail stays, inside the tab. Channels keep their categories. A channel with something new
is bright, with its last line, a mention mark and a count. A voice channel lists the people inside it.

**Voice.** Every room with people in it, from every server, then the empty rooms.

**You.** Status, profile, settings, "Join calls with my mic on".

**Conversation.** Back with the count of other unread chats, name and presence, call and video. Bubbles or
rows, day dividers, the New line, jump to newest with a count once scrolled away. Long press opens
reactions first, then Reply, Copy text and Pin, Edit and Delete on your own, and More. The composer grows to five lines; with the
keyboard open the newest message stays in view, and the call bar folds into the header as time and mic.

**Attachments.** The clip on the left of the composer opens a sheet: Photos and videos, Camera, File, with
the server's limits said there (10 files, 25 MB each unless it is set otherwise). What was picked sits in a strip above the text, inside the
same composer, and scrolls sideways; it never pushes the text field under the keyboard. Each item uploads
at once, shows how far it is, and has a 44px button to cancel or remove it. One that failed gets a red edge and
Try again; one that was refused can only be removed. Send waits until every item is up, as today.

In a chat, photos and videos fill the bubble edge to edge, up to 75% of the width, with the time over the
corner; in a channel they sit under the name. The mosaic for several (two side by side, three, 2×2, then a
count) stays, and so does the box kept free from the picture's own size, so nothing jumps as it loads. Other
files stay cards with name, size and download. Tapping a picture opens today's viewer; pulling it down
closes it, and so does back. A video plays only when tapped. In a chat list the line says what was sent
("Sent a photo") when there is no text. The swipe to reply and the long press work on a picture as on text.
The mock shows the sheet, not pictures in a chat.

**A call, everywhere.** Tap the bar for the call screen, pull that down to go back to where you were.

**Server menu.** Four buttons, then the rest. Create is one sheet for text, voice and category. Invite is a
link plus a list of friends to send it to. Members is a page with search.

**States.** Empty: what to do next, as buttons (add a friend, open an invite, create a server). Loading:
rows in the final shape, no spinner over the list. Offline: a strip in its own row under the header, which
pushes content down and never covers it; messages stay readable and a message sent waits.

**Sizes and themes.** Checked at 360, 390 and 430 wide in Dark and Light. Bars add
`env(safe-area-inset-*)`. Text inputs are 16px so iOS does not zoom.

## Row 6b

1. **Online from a phone.** The dot becomes a green phone wherever presence shows. The server has to know
   which connections are phones and say so in presence. The Android background connection still never
   counts as online. Being on a computer as well shows the dot.
2. **Front and back camera.** A fifth circle in the call sheet's row, between the camera and Leave, there only
   while the camera is on. With five circles the gap goes from 16px to 12px, and 56px circles then take exactly
   the 328px a 360-wide phone has. Below 360 wide they are 48px, which fits 320. The row is centred, so it moves
   when the circle comes and goes. Tapping the camera twice never reaches Leave, but the last 16px of the switch
   (20px in a phone browser, which has no speaker button) are where Leave lands if the camera stops by itself, so
   Leave ignores a press for 300ms after the row changes (this design's number). The circle fades with the other
   controls over a video. The picture turns over; it is swapped, not restarted, so nobody sees a gap
   longer than the switch itself. With one camera there is no circle.
3. **No camera preview.** The owner's decision of 2026-11-08: on a phone the camera goes on at once, whatever
   "Always preview video" says, and "Preview Camera" is not offered. Today `onCamera` in `CallBar.vue` still
   opens the preview there, because the setting is on by default. The camera starts on the front one.

## Motion

Springs are stiffness/damping from `src/motion/palette.json`.

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Conversation | tap a row; back; edge swipe | x 100% → 0, the page under it moves -22% and dims 35% | page 260/30 | none (pick 15) | changes at once |
| Sheet | tap, long press | y 100% → 0; pull down to close | sheet 315/21 | none | changes at once |
| Sheet rows | sheet opens | x 8px → 0, 33ms apart, first eight | 300ms tween | 4px → 0 | shown at once |
| Tab pill | tap a tab | one pill glides; the screen changes at once | tabs 300/30 | none | jumps |
| Call bar | join, leave | y 100% → 0 | toast 280/24 | none | shown at once |
| Notice with Undo | after an action | y 100% → 0 | toast 280/24 | none | shown at once |
| Buttons | press | 1 → .97 at once, then back | press 550/30 | none | no scale |
| Reply swipe | drag a message | follows the finger; the arrow grows .6 → 1; a tick at 56px | 500/40 (picked) | none | no travel; long press |
| Chat row swipe | drag a row | follows the finger, rests at -144px | 300/30 **(my pick)** | none | same, without the settle |
| Keyboard and call bar | keyboard opens | the bar goes down as the chip fades in | 315/32 **(my pick)** | none | swaps |
| Badges | count changes | flat, no bounce | badge 520/46 | none | changes |
| Call screen | tap the bar | y 100% → 0; pull down to fold | grow 300/30 | none | changes at once |

A drag hands its speed to the spring, and a flick is judged by where it would land, not where it was let go.

**Taste vs project.** Three rows need the owner's yes.
- *Things come into focus* (rule 3) wants pages and toasts to arrive out of a blur. Pick 15 leaves it out on
  a phone for everything but sheet rows.
- *Layout does not animate* (rule 9): the composer must not glide its height when the keyboard opens. The
  bar moves by transform and the thread is resized once, at the end.
- *Touch targets ≥40px* becomes 44 on these screens.

## What the server sends

| Need | Before | Now |
|---|---|---|
| "You: …" in a chat with one person | no author on the last line | `lastAuthorId` on `GET /conversations/dms` |
| Last line, speaker and mentions in a group | none | `lastMessage`, `lastAttachments`, `lastAuthorId`, `lastAuthorName`, `lastSystem`, `mentions` on `GET /conversations/groups` |
| Unread, mentions and last line per channel | in one tab's memory | `GET /conversations/channels` |
| Marking a channel or a whole server read | none | `PUT /conversations/channels/:id/read`, `PUT /conversations/servers/:id/read` |
| Pinned, muted | already there (`/users/me/conversations`) | unchanged |
| Who is in which room | already there (`call:state`) | unchanged |

**Cost.** One indexed read per channel for its newest message, and a count only where something is new. On
this PC, with 15 channels to a server and 150 messages in each: 25 servers took 0.11 s with everything read
and 0.25 s with everything unread; 100 servers took 0.44 s and 1.04 s. An old machine will be slower. The list
is meant to be asked for once at sign-in and after a reconnect, with live messages keeping it current.

`lastMessage` carries mentions as they were sent (`<@name>`), as the direct message list already does, so a
row has to draw them as names.

Only channels someone may see **and** whose history they may read are in the list, by the same rule as the
missed-messages summary. Joining or coming back to a server starts it as read. Nothing the released apps
use has changed.

**Every client has to mark channels read, not only the phone.** Until the desktop layout does it too,
reading on a computer leaves the badge on the phone. Slice 1 does both.

**Not built, and still waiting for a yes or no:**
- Typing in groups and channels. `typing:start` reaches one person only.
- Reading on one device clearing the badge on another, live. Today it clears on the next load.
- `@everyone` in a group. Groups do not store it, so it does not count as a mention.
- Unread marks for the chat inside a voice channel. The list covers text channels only.
- A list of past calls, if the Voice tab should have one.

## What this needs in files the link previews work owns

- `MessageItem.vue`: bubbles in chats and grouped messages; a swipe surface with the outer 24px left alone;
  a long press that opens the new sheet; a preview card that fits inside a bubble.
- `messagesController.ts` and `Message.ts`: nothing.

## Slices

Each can ship alone, in this order. The owner gave the word for all of it on
2026-12-27, on this branch only. Slice 8 comes right after slice 4.

| # | Slice | Depends on |
|---|---|---|
| 0 | Hover cards and tooltips ignore touch. A bug fix, shippable today | nothing |
| 1 | Channel unread and mentions come from the server, on every screen size, and reading marks them read | the server work on this branch |
| 2 | Chat rows: time, last line, "You:", mention, typing, in a call; swipe and long press | 1 |
| 3 | The four tabs and the back order; the connection strip | nothing |
| 4 | Voice: "Live now", the Voice tab, Join, the call bar at the bottom | 3 |
| 5 | The conversation: bubbles, swipe to reply, the long-press sheet, the keyboard | link previews merged |
| 6 | Servers on a phone: channel rows, the menu, create, invite, members | 3 |
| 7 | You, settings and first run | 3 |
| 8 | Row 6b: online from a phone, the camera switch, no camera preview | 4 |

Slice 5 waits for the link previews branch because both change `MessageItem.vue`.

Slice 0 is done. Plans, in `docs/superpowers/plans/`: slice 1 in `2026-12-27-channel-unread-client.md`, slice 2 in
`2026-12-27-phone-chat-rows.md`, slice 3 in `2026-12-27-phone-four-tabs.md`, slice 4 in
`2026-12-27-phone-voice-and-call-bar.md`, slice 6 in `2026-12-27-phone-servers.md`, slice 7 in
`2026-12-27-phone-you-and-first-run.md`, slice 8 in `2026-12-27-phone-status-and-camera.md`. Slice 5, the last to be
built, is in `2026-12-27-phone-conversation.md`.

Each slice is checked at 360, 390 and 430 wide in both themes, with reduced motion, with the keyboard open,
and on a real Android phone before release. No slice changes the desktop layout except 0 and 1, which fix
it for everyone.

## Not checked

The mock was driven headless in Chrome with simulated touches. Nobody has held it. A real phone, Safari on
an iPhone, and the Android app's own back gesture are for the owner's first look.
