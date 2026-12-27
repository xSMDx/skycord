# Link previews in chat: design

**Status:** the owner picked direction A, "By kind", on 2026-12-27 and asked for previews of common files
and GIFs in the same update (section 12). The server side (sections 5 to 9) is built on the branch
`link-previews`; the cards follow `docs/superpowers/plans/2026-12-27-link-previews-app.md`. Section 13 came after
the first release of it and follows `docs/superpowers/plans/2026-12-27-youtube-from-the-poster.md`.
**Date:** 2026-12-27
**Branch:** `link-previews`, from `334e55b` (v0.27.0)

## 1. What this is

When a message contains a link, Skycord shows a small card under the message: what the link is, so
people can decide whether to open it. The owner's words: YouTube videos, Steam games, "embeds etc."

Today a link is blue text and nothing more. The permission "Embed links" exists and is shown as
"Soon"; "Link previews in chat" is on the public roadmap.

**It has worked when:** someone pastes a YouTube or Steam link in a call's side chat, and the crew can
see what it is without leaving Skycord, on a phone too.

**It has failed, even if it works, when:**

- sending a message gets slower, or the chat jumps while someone reads it;
- a preview tells another site who is reading the chat;
- a member can use a link to make the server touch the host's home network;
- the chat turns into a wall of posters that pushes people's own words off the screen.

### Not in this round

- Cards for more sites with their own look (Spotify, X, Twitch). They get the ordinary page card.
- A preview in the message box before sending.
- Previews in end-to-end encrypted chats, if those ever come: the server cannot read those messages, so
  it could not make previews for them.

## 2. What each link gets

| Link | Card | Where the facts come from |
|---|---|---|
| YouTube video: `youtube.com/watch`, `youtu.be`, `/shorts/`, `/live/`, `/embed/`, `m.` and `music.` hosts, `youtube-nocookie.com` | Thumbnail, title, channel, start time, player on click | YouTube's public oEmbed address, no key needed |
| YouTube playlist | The same, marked "Playlist"; the player opens the list | The same |
| Steam game page: `store.steampowered.com/app/ID` | Art, name, price or discount, short description, platforms, release state | Steam's public store address (`appdetails`), no key needed |
| Steam community, workshop, guides, profiles, bundles, sales | The ordinary page card, with the site named "Steam Workshop" or "Steam Community" and the `Steam Workshop::` prefix cut from the title | The page itself |
| A GIF: a page on Tenor or Giphy, or a link straight to an animated GIF or WebP | The GIF itself, playing, with no card around it | The page's own tags, or the file |
| A link straight to a common file (PDF, document, archive, audio, code, installer) | A file row: name, type, size and site. Audio plays on click | The file's name and the first part of the answer. The file itself is never kept |
| Any other page | Site name, title, description, picture | The page's own Open Graph, Twitter or plain title tags |
| A link straight to a picture | The picture, shown the way an attached photo is | The file |
| A link straight to a video file | A video tile with its file name and site; plays on click | The first part of the file |
| Skycord's own invite, join and theme links | No change. They already have cards | Not fetched |
| A GIF from the built-in GIF picker | No change | Not fetched |

A link gets **no** card when it is inside code, when the author wraps it in angle brackets
(`<https://example.com>`, the habit people already have from Discord), or when the site says nothing
useful about itself.

At most **4** links in one message get a card, each address once, in the order they were written. (My
pick: more than four cards is a wall.)

### Why oEmbed and not a YouTube key

A key would add video length, but every self-hoster would need a Google account to get one. The oEmbed
address needs nothing. So the card shows no length. (Checked 2026-12-27: normal videos, Shorts and
playlists all answer; an unknown id answers 400.)

## 3. How it looks: three directions

All three use Skycord's own tokens, sit under the message text at most **400 px** wide (the width of an
attached photo), and take the full message width on a phone.

**A. By kind. Recommended.** The card fits what the link is. A video is a 16:9 thumbnail with a play
button. A Steam game is its store art with a price line. A page is a low row with a small square picture. A picture is just the
picture. **When one message has two or more previews, they all use the row,** so three links never
become a tower.
*Good:* videos and games get the room they deserve, articles stay quiet. *Cost:* three shapes to build
and keep in step instead of one.

**B. Shelf.** Every link gets the same low row: a small square picture on the right, site, title and
one or two lines on the left. A video opens to full width when you press play.
*Good:* the calmest chat, easy to scan, five links stay readable. *Cost:* a game or a video looks no
more interesting than a news article.

**C. Poster.** Every link gets a large picture on top with the text underneath.
*Good:* the closest to Discord and the most lively. *Cost:* about 300 px of height per link, which
pushes conversation off the screen, and sites with a poor picture look bad.

I recommend A because the two kinds of link the owner named are the two where the picture *is* the
information, and for everything else it mostly is not.

The review page shows all three next to today's look, in dark and light, at desktop and phone width.

### Shared rules for every direction

- **Surface** as the existing invite and theme cards: `--bg-floor` ground, `1px solid var(--hover)`,
  radius `--edge-lg`, 6 px above. No coloured side bar (DESIGN.md dropped those).
- **Text:** site 12 px `--text-3`; title 15 px 600 `--text-strong`, at most 2 lines; description 13 px
  `--text-2`, at most 2 lines. Longer text is cut with an ellipsis, and long unbroken words wrap. The
  server cuts too (title 200 characters, description 350, site 60).
- **Prices** use tabular figures. A discount is a filled chip with the number written out ("-75%"), the
  old price struck through and the new price in `--text-strong`, so colour is never the only signal.
- **The whole card is the link**, with one accessible name ("Title, on site"). Play, remove and "show
  picture" are separate buttons, 40 px or larger to touch.
- **Pictures** carry their size from the server, so the box is reserved before the picture loads. A
  picture that fails to load leaves the card without one.

### States

| State | What happens |
|---|---|
| Waiting | The link is there as plain text at once. **No skeleton.** A skeleton that then vanishes (site unreachable, nothing to show) is exactly the jump we want to avoid. The card arrives once, whole. |
| Arriving | If you are at the bottom, the chat stays at the bottom. If you have scrolled up, what you are reading stays where it is. |
| Failed or nothing useful | Stays a plain link. No error, no "preview unavailable". |
| Several links | One card per link in order, at most 4. In direction A they switch to rows. |
| Long text | Two lines, then an ellipsis. |
| Adult content | The card keeps its title, but the picture is replaced by a plain cover with "Adult content" and a "Show picture" button. The picture is not loaded until then. Not a blur: a blurred picture is still the picture. |
| Age-restricted or embedding switched off (YouTube) | Card from the page itself when YouTube gives one. The play button then opens YouTube, because the player would refuse. |
| Removed by the author or a moderator | The card leaves for everyone. The link stays. Editing something else in the message does not bring it back. |
| Edited message | A link that is gone loses its card straight away. A new link gets one. Unchanged links keep theirs without a flicker. |
| Hidden by you | Settings, Appearance: "Show link previews", next to "Always underline links". Only for you, on this device. |
| A message that is only a GIF link | The GIF takes the link's place once it is there. Without a picture (off, too big, not reachable, gone) the link shows as text. |
| Steam price is old | The price was true when the link was posted. It shows for 3 days and then leaves; the rest of the card stays. (My pick: a wrong price is worse than none.) |

### Who can remove a preview

The author, always. In a server channel, also anyone with "Manage messages". In a direct message or
group, only the author. On desktop it is a small X on the card on hover and on keyboard focus. On a phone
it is "Remove preview" in the message's long-press menu.

### Playing a video

- Nothing from YouTube loads until you press play. (Posting a link is the one exception, section 13.) Pressing play loads YouTube's player inside the same
  box, so nothing moves. The help text says so once, in Settings.
- The player uses `youtube-nocookie.com`. **Pressing play shows your address to YouTube**, exactly as
  opening the link would. Reading the chat does not.
- The frame must carry `referrerpolicy="strict-origin-when-cross-origin"`. Skycord sends
  `Referrer-Policy: no-referrer`, and without the attribute YouTube answers "Error 153". Tested on
  2026-12-27 in headless Chrome against a local page with Skycord's header: without the attribute, error
  153; with it, the video plays from the start time in the link.
- A Short plays in the same 16:9 box.
- Not tested: the player inside the desktop app and the Android app.

### Motion

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Card | preview arrives | opacity 0 → 1, y 6 → 0 px | 300 ms `cubic-bezier(.215,.61,.355,1)` | 4 → 0 px | there at once |
| Play button | press | scale 1 → .94, no transition down | release 550/30 | none | veil only |
| Thumbnail → player | press play | thumbnail stays until the player has loaded, then fades | 200 ms ease-out | none | instant |
| Adult cover | "Show picture" | cover opacity 1 → 0 | 150 ms | 0 → 4 px | there at once |
| Card | removed | scale 1 → .92, opacity 1 → 0, then the gap closes | 160 ms, then 200/16 | 0 → 4 px | fade, gap closes at once |
| X button | hover, focus | opacity 0 → 1 | 150 ms | none | same |

Values are from the approved palette. The space for an arriving card is made at once, not animated,
because the message list keeps your place by measuring it.

**Taste vs project:** "the gap closes" animates height, which DESIGN.md allows only in named places. It
is the same motion already approved for a deleted message. The owner accepted it with the other picks.

## 4. Ways to build the server side

**1. Every reader's app fetches the link itself.** No server work, but every site linked in chat learns
the address of everyone who reads it, and browsers block most of these requests anyway. Rejected.

**2. A separate preview service,** like the music service. The strongest wall between member-chosen
addresses and the main server, but one more container for every self-hoster, for a feature that must
also run on an old laptop. Rejected for now; the code is kept in one folder so it can move later.

**3. Inside the API server, behind a strict fetcher. Picked.** Nothing new to install. The price is that
the API process itself makes requests a member chose, so the fetcher (section 5) has to be right.

## 5. Fetching safely

Every link is treated as hostile. The rules, and what each one stops:

1. **`http` and `https` only, ports 80 and 443 only, no user name or password in the address.** Stops
   the server being used to knock on other services.
2. **The address is judged after looking it up, never by its text.** Every answer the name gives must be
   a public address. This covers loopback, home and office networks, link-local (cloud metadata),
   carrier NAT, multicast, reserved and documentation ranges. For IPv6 only `2000::/3` is allowed, minus
   the special blocks inside it (Teredo, ORCHID, documentation, 6to4), and an IPv4 address written as
   IPv6 is judged as the IPv4 address it is. The server's own addresses are refused, and so is everything
   in its own IPv6 network (the first 64 bits): at home, the router page and other devices have public IPv6
   addresses too, and an ordinary range check would let them through.
3. **The connection goes to the address that was judged,** not to the name, so a second look-up cannot
   give a different answer. After connecting, the socket's real remote address is compared once more.
4. **At most 3 redirects, and each one starts again from rule 1.** Never followed automatically.
5. **Limits:** 5 s for one request, 10 s for one link in total. A page is read up to `</head>` or
   512 KB. A Steam or YouTube answer is at most 512 KB. A card picture is at most 4 MB, a directly linked
   picture 8 MB. Bytes are counted as they arrive; the size a site claims is not trusted.
6. **Nothing about the reader or the server is sent:** no cookies, no referrer, no sign-in. The
   user agent is `Skycord/<version> (+link preview)`.
7. **Only the expected type is read.** A page must be HTML, a picture must *be* a PNG, JPEG, GIF or WebP
   when its bytes are checked. SVG is refused, because it can carry script. Pictures above 8192 px a side
   or 40 megapixels are refused.
8. **Only a 2xx answer makes a card.** A "checking your browser" page answers 403 with a title of its
   own, which must never become the preview.
9. **No compression is asked for.** A small compressed answer that unpacks to gigabytes is not possible.
   A site that compresses anyway gives no card.
10. Text from a site is cut, cleaned of control and direction-changing characters, made storable
    (`wellFormed`) and sent as plain text. The app shows it as text, never as HTML.

The page reader is a small hand-written one that walks the `<head>` once. No new dependency, and no
pattern that a crafted page can make slow.

### What stays visible from outside

- **The linked site sees the server's own address.** For most hosts that is nothing new, because calls
  connect to the server directly. A host who hides the server behind a proxy should know that any member
  could learn its address by posting a link to a site they own. For that there is `LINK_PREVIEWS=known`,
  which only ever contacts YouTube, Steam, Tenor and Giphy.
- **What the address check cannot know.** A home whose router hands out several IPv6 networks: only the
  server's own one is refused. A server inside Docker: it sees the container's addresses, not the public
  ones of the machine around it. Both only matter for something that answers on port 80 or 443 there, and
  all that could come back is the title, text and picture it puts in its page header.
- **One-time links get opened once.** A link that does something when opened (a "confirm" link) would be
  opened by the server. Angle brackets or the permission switch it off. Discord behaves the same.

## 6. Pictures

**A preview picture is copied to the Skycord server when the preview is made, and readers load it from
there.** If the app loaded it from the original site, that site would see the address of everyone who
opens the channel, just by posting a link to a picture it controls.

Compared with passing the picture through on each view:

- opening a picture never causes a request to another site, so nobody can use it to make the server
  fetch things;
- the picture still shows when the site is down or slow;
- the cost is space, which is capped.

How it works:

- Stored in MongoDB (collection `linkpictures`), like attachments, so it is in the host's normal backup.
- Address: `/messages/previews/<key>`. The key is 128 random bits, not made from the link, so nobody can
  test which links were posted. As with attachments, the address needs no sign-in, because an `<img>`
  cannot send one.
- Sent with the same protective headers as attachments.
- The same picture is stored once while a link is in the cache.
- An hourly sweep deletes pictures no message uses any more, and, above the cap (512 MB by default), the
  ones longest unused. A card whose picture is gone still shows its text, and the next message with that
  link gets a fresh copy.
- **One member cannot fill the space.** Links from one member can store at most a tenth of the cap (8 MB at
  the least) in 24 hours. After that their new cards come without a picture, and nobody else's pictures are
  pushed out for them.

`/messages` is already passed to the API by the web server configuration, the dev server and
`serveClient`, so **the live nginx configuration does not change.**

## 7. From a message to a preview

1. A message is saved and sent exactly as today. Nothing waits.
2. Saving a message whose text is new or changed calls one hook in the `Message` model. One place
   covers all of today's ways to send and edit, so none can be forgotten.
3. The links are picked out of the text. In a channel the author must have "Embed links" there. In
   direct messages and groups it is always allowed.
4. Each link is answered from the cache, joined to a fetch already running for the same address, or
   fetched. At most 4 fetches run at once on the server and 100 wait; beyond that a link stays plain.
   A member can start at most 20 fetches a minute. Answers from the cache do not count.
5. The result is written to the message in one conditional step: only if the message still exists and its
   text is still the text the links came from, and never a preview someone has removed.
6. Everyone in the conversation, the author included, gets the new event below.

**The cache is in memory, not in the database.** A found preview is kept 6 hours (Steam 1 hour), "nothing
there" 30 minutes, "could not reach it" 5 minutes, at most 500 links. A stored cache would be a list of
links people posted that outlives the messages they deleted.

### What is stored on the message

```ts
interface LinkPreview {
  id: string                 // for "remove this one"
  url: string                // the link as written; what a click opens
  kind: 'youtube' | 'steam' | 'page' | 'image' | 'video'
  site: string | null        // "YouTube", "Steam", "example.com"
  title: string | null
  description: string | null
  author: string | null      // YouTube channel, Steam developer
  picture: { key: string; width: number; height: number } | null
  adult: boolean
  youtube?: { type: 'video' | 'short' | 'playlist'; videoId: string | null; listId: string | null; start: number; playable: boolean }
  steam?: {
    appId: number; type: string; free: boolean; ageLimit: number
    price: { now: string; before: string | null; discount: number; at: Date } | null
    platforms: ('windows' | 'mac' | 'linux')[]
    release: { soon: boolean; date: string | null }
  }
  media?: { mime: string; width: number | null; height: number | null; size: number | null }
}
```

`Message.previews: LinkPreview[]` and `Message.previewsRemoved: string[]` (links whose preview was
removed; never sent to the app). The preview is a copy on the message, so opening a channel stays one
query and an old message looks the way it did.

To the app, `picture` becomes `{ url, width, height }`. The address of the original picture is never sent.

### API and events

| | |
|---|---|
| `previews` | A new field on messages in history (direct, group, channel) and never missing: `[]` when there are none |
| `message:previews` | Server → app. `{ messageId, previews }`, always the full list, so it can arrive twice or out of step with an edit without harm |
| `GET /messages/previews/:key` | The picture |
| `DELETE /messages/:messageId/previews/:previewId` | Remove one. `{ ok: true }`; `403` for someone who may not; `404` when the message is not theirs to see |

**For the app side:** the event can arrive before the app knows the message (its own message still has a
temporary id, or `channel:receive` is a moment behind). The server waits at least 300 ms after saving, and
the app should keep an event for an unknown message for 10 seconds.

### Search

"has: embed" also finds messages with a preview. Until now it found only invite and theme cards.

## 8. Settings for hosts

```
LINK_PREVIEWS=on            # on | known (YouTube, Steam, Tenor and Giphy only) | off
LINK_PREVIEWS_STEAM_COUNTRY=us   # whose Steam prices to show, two letters
LINK_PREVIEWS_STORAGE_MB=512     # space for preview pictures
```

`off` means the server fetches nothing. Previews already made stay until the link is edited out of the
message or someone removes the card. An unreadable value counts as `off`,
so a typo never opens the server up more than the host meant.

**If the server cannot reach a site** (some networks block YouTube or Steam), the link stays plain. YouTube has a
way around it, section 13. For YouTube and Steam the log says so, at most once an hour each. For any other site it says nothing: a log of sites
would be a log of what members share.

## 9. Tests

- Address judging: every blocked range at its first and last address, IPv6 forms, names with mixed
  answers, a name that changes its answer, redirects to private addresses, odd ports, credentials.
- The fetcher against real local test servers: slow, endless, oversized, compressed, wrong type, redirect
  loops, a socket that ends up somewhere else.
- The page reader: tag order, quotes, entities, character sets, missing tags, 512 KB of junk within a
  time limit.
- YouTube and Steam: made-up answers in the real shape. No saved copies of real answers in the repo.
- Messages: every way to send and edit; edits while a fetch runs; deletes while a fetch runs; removal
  while a fetch runs; permission; who receives the event; the off switch.
- No test touches the internet.

## 10. My picks

The owner on 2026-12-27: "Use your picks".

1. Direction A, "By kind".
2. No skeleton while waiting.
3. At most 4 previews per message, rows when there are two or more.
4. Steam prices in US dollars unless the host sets a country; shown for 3 days.
5. All sites by default, with `known` for hosts who want only YouTube, Steam, Tenor and Giphy.
6. Pictures copied to the server, 512 MB.
7. Adult pictures behind a cover for everyone, with no setting to turn that off yet.
8. Moderators can remove previews in channels. In groups only the author can.
9. Angle brackets around a link mean "no preview".
10. The server's own IPv6 network is refused, not only its own address.
11. One member can store at most a tenth of the picture space in 24 hours.

## 11. The app side

- `src/types/index.ts` and `src/composables/useMessageAdapter.ts`: `previews` on `Message`.
- `src/composables/linkPreviewSync.ts`: puts `message:previews` on the message in whichever list holds it, and
  holds an event for an unknown message for 10 seconds. `useSocket.ts` offers it as `onPreviews`, and
  `src/views/ChatApp.vue`, which belongs to the phone redesign session, registers it in one line.
- A message from before this feature has no `previews` field, and the server says so with `null`. The app then loads
  a lone GIF link itself, as it always did. Only a new message gets an empty list, so a pin or a reaction leaves
  an old message as it was.
- `src/components/chat/LinkPreviews.vue` and `LinkCard.vue`: the cards, after attachments and before the invite
  cards. They take the width they are given, so they also fit in a chat bubble.
- The X shows on hover and keyboard focus. On a touch screen it is not there, because a stray tap would remove
  the card for everyone; "Remove preview" is in the message's long-press menu instead, which takes a few lines in
  `ChatApp.vue`.
- The gap of a removed card closes smoothly: the owner took the recommended picks on 2026-12-27. It is the
  fourth named exception to "layout does not animate" in DESIGN.md.

## 12. Common files and GIFs

Asked for by the owner on 2026-12-27: "build a preview for common file and gifs as well in this update".

**GIFs.** Until now a message that was only a link ending in `.gif` was loaded by every reader straight from that
site. Now it is copied like any other preview picture and the app loads it from Skycord. GIFs from the built-in
picker (KLIPY) stay as they are. Messages from before this version keep playing the old way, so nobody's old
GIFs disappear; no new message can. KLIPY's own web pages refuse the server, so links to those stay links.

**Links to files.** Only for file names with a common extension. The server reads at most 64 KB to learn the
type and size and keeps nothing of the file. The name is cleaned the way upload names are, so a name cannot hide
its real ending. Pressing play on an audio link loads it from the other site, as opening the link would.

**Uploaded files.** They had a name, a type, a size and a download button. Now:

| File | What shows |
|---|---|
| Text and code (txt, md, log, csv, json, code) | The first lines (at most 12 lines, 1,000 characters) under the name. "Show more" opens up to 100 KB in place |
| Audio (mp3, wav, ogg, flac, m4a) | A play button in place of the icon, a seek bar and the time |
| PDF | "Open" shows it in the browser's own viewer, in a new tab. Not in the desktop and Android apps, which have none |
| Everything else | As before |

- The first lines are read once, by the server, when the file is uploaded, and travel with the message. So the box
  has its height from the start and reading a channel makes no extra requests. Files uploaded before this
  version have no lines, and get "Show preview" instead.
- The lines are plain text, cleaned of control and direction-changing characters, which can make code read
  differently from what it does.
- An uploaded file is still served as a download, never as something a browser would run. Only the type of an
  audio file is now named, because some browsers refuse to play one without it.

**Not in this round:** the first page of a PDF inside the chat (it needs a library of about 1 MB, the owner's
decision), what is inside a ZIP, and Word, Excel or PowerPoint contents.

**Taste vs project (motion):** nothing here animates height. "Show more" opens at once.

## 13. When the server cannot reach YouTube

Some networks block YouTube. A server on one gives no YouTube cards, although the people in the chat can often
reach YouTube themselves. The owner on 2026-12-27: "Yes, build it", to letting the poster's own app look the
video up. **Only then, and only the poster's app.** Everyone else still contacts nobody by reading.

### Ways to build it

1. **Every reader's app asks YouTube.** Shows YouTube who reads the chat. Rejected, as in section 4.
2. **The app looks the video up before sending** and puts the card in the message. Then it always contacts
   YouTube, also when the server could, and it may send a card for any link. Rejected.
3. **The server asks the poster's app, when it needs to. Picked.** The server decides when, about which video,
   and takes one answer. The question goes over the connection the app already has, so there is no new address
   that someone could send answers to.

### How it goes

1. The server tries YouTube itself, as always. A cached card is used, as always.
2. **Only when no connection was possible** (the name is not found or leads to a private address, no connection, no
   answer in time) for a YouTube link that stands in the message itself does it go on. Any answer from YouTube, also
   an error, means YouTube can be reached, and then nobody's app is asked. A short link that leads to YouTube does
   not count: its own server could be slow on purpose to make YouTube look unreachable. If it does get its card,
   that is an answer from YouTube.
3. The server remembers it for 5 minutes, then tries again itself. Every further failure doubles that, up to an
   hour. Any answer from YouTube ends it. So people wait out the 5 seconds once in a while, not on every link.
4. Cards for the other links in the message go out first; they do not wait for the app.
5. The server sends `message:previews:ask` to the author's own connections: `{ messageId, links: [{ videoId, listId }] }`,
   ids from its own reading of the link. The app answers in the acknowledgement:
   `{ links: [{ title, author, picture } | null] }`, or `null`. The first usable answer counts, for 20 seconds.
6. The app answers only if **the message was sent or edited on this device** and "Show link previews" is on there.
   So a phone in a pocket does not contact YouTube for a link posted at the desk.
   Signing out drops a question that is still being answered, and what the device remembered.
7. The app asks YouTube's oEmbed address and picture host, with no cookies and no referrer. All pictures of
   one answer together are at most 600 KB, because the connection drops anything over 1 MB; when one is too large, a
   smaller size is taken.

### What the server believes

The answer comes from a program the poster controls. So:

- Title and channel go through the same reader and cleaning as an answer from YouTube, the picture through the same
  checks, limits and daily share as a fetched one. Nothing else in the answer is looked at.
- The video, the start time and the player come from the server's own reading of the link. Pressing play always
  plays the video that was linked.
- The card goes onto that one message, under the same condition as any other: the text is still the same and
  nobody has removed the card. An edit ends the wait.
- **It is never put in the cache.** Someone who posts the same link later gets an answer from their own app.
- One member can cause at most 20 such lookups a minute.

**What remains:** a changed app can put a false title or picture on its own message. Its author could write the
same false thing as text, and pressing play or opening the link shows what it really is. The owner knew this
when they said yes.

### What YouTube sees

The poster's address, and the address of the Skycord site they use, which a browser puts on every such request.
The same as pressing play. The text under "Show link previews" in Settings says that posting may do this. With the
switch off the link stays plain for everyone, because nobody else's app is asked instead.

### When it stays plain

- The app is from before this version, was closed, or cannot reach YouTube either.
- The message was a reply typed into an Android notification. The phone sends that without opening the app.
- The video cannot be described (401 or 403: private, or not allowed on other sites). The server then reads the video's
  page, but a browser may not read another site's page. The app would only have a picture without a name, and
  could not say whether the video plays here. A card that cannot say what it is does not help, so there is none.
- `LINK_PREVIEWS=off`. The server then never asks. With `known` it does, since YouTube is a known site.
- The server reaches YouTube but not its picture host. Then the card has no picture, as before.

**The other way round:** a server that can reach YouTube, but is so busy that a try takes over 5 seconds, counts it as
out of reach for those minutes too. The cards still come, through the posters' apps.
