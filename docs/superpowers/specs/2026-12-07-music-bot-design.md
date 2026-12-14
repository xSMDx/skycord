# Music bot: search, playlist import, autoplay and shared controls — design

2026-12-07 · branch `music-bot` (from `main` e05d704) · UI approved by the owner on 2026-12-07
(14 screens, A–N) · no release number yet, so none goes into the changelog or landing.

**Publication note:** this is the public copy. Provider internals, their gates, risks and deploy
notes are kept in the private design folder; this copy keeps the provider seam, shared controls,
UI and motion.

Status: **design approved for UI; this document awaits the owner's approval.** Phases 1–2 can
be planned once it is approved. Phases 3–4 each start with a spike that can change them.

## Why

The owner built a TeamSpeak music bot (tsmb) that searches a large catalogue and
plays the top result. Skycord's music today only plays what members upload or link, and
`/play <song>` searches only your own library. The owner wants Skycord's music to do what tsmb
does and more, and to go further:

> "able to play music from searching and playing that song … this one will be much more complex
> and feature rich … copy playlists from spotify / sound cloud - autoplay songs from the same
> genera - and etc"

Skycord is voice-first. Music is something a call does together, so the shared controls matter
as much as the search.

Success: in a call on app.skycord.xyz, someone types a song name, picks a result, and everyone
listening hears it. Others add songs and they take turns. A skip with four people listening
needs two votes. When the queue runs out, songs by the same artists keep playing until someone
adds a song. Someone pastes a Spotify playlist link, checks the five unsure matches and saves
the playlist into their Skycord music.

## Goals

1. Search a large catalogue from a music channel, from Your music and with `/play <words>`,
   on the hosted instance: own library first, then the private music db.
2. Shared channel controls: play next, reorder, remove and clear the queue, shuffle and loop
   for the channel, a heart to save the playing song, and vote-skip.
3. Fairness and control: songs take turns between the people who added them, only listeners
   control a channel, and a Manage music permission overrides all of it.
4. Copy a Spotify playlist into Skycord, matched to songs this server can play, with a review
   of unsure matches.
5. Autoplay: when the queue runs out, keep playing songs like the last ones.
6. Server Settings → Music, a now-playing notice in the call, and channel history.
7. Self-hosted instances can switch on YouTube and SoundCloud as sources too.

## Non-goals

- Lyrics (the owner left them out).
- A visible bot member in the member list (the owner chose music channels, approach A).
- Playing Spotify audio. Spotify supplies playlist contents only; the audio comes from a
  source this server can play.
- Music in text channels or outside calls.
- Accounts or logins per member for any source.
- Offline caching or downloading private music db songs into GridFS (they stay references).

## Anti-goals (failure even if it works)

- **Provider credentials never leave the music service.** Details are kept in the private design folder.
- **One loud member owns the room.** Fair order, songs-per-person and vote-skip exist so that
  a call stays shared. If one person can fill the queue or cut the playing song alone when a
  vote is due, the design failed. (Removing queued songs and clearing stay open to every
  listener by the owner's choice; Clear asks first.)
- **Autoplay talks over people.** It must yield the moment a person queues a song.
- **A search storm costs the host.** Searches are cached and rate-limited per member and per
  instance.
- **The public repo learns where the hosted server runs**, or the private server address.
  This document says only that YouTube and Spotify are not available to the hosted instance.

## Constraints

- Stack as today: Vue 3 + TS client, Express + Socket.IO API, standalone MongoDB 4.4 (no
  transactions, so every multi-step write must be a single atomic update or tolerate a race),
  LiveKit, and the separate music service container (`music/src/`) that publishes one track per
  music channel as the hidden `svc:music` participant.
- Music state lives in memory in `MusicRooms` (`server/sockets/musicState.ts`); `Source` is a
  tagged union and `startSource` is the one place that starts playback.
- Instance caps already exist as env (`MUSIC_CHANNELS_PER_CALL`, `MUSIC_QUEUE_PER_CHANNEL`,
  `MUSIC_ACTIONS_PER_MINUTE`, `MUSIC_MAX_DURATION_SEC`, …). Server settings can only tighten
  them, never loosen them.
- Permissions are BigInt bits (`server/permissions.ts`); bit 31 is free and safe.
- The repo is public. The provider clients and the playlist reader live in a **private
  module** (owner, 2026-12-07), not in this repo, and their details are not described here; the
  builder reads them from the private design folder. Public code holds only the provider seam
  and runs, builds and passes CI without the module.
- The hosted instance cannot use YouTube or Spotify directly.
- Motion follows the owner's measured taste (applying-motion-taste) and the shared helpers in
  `src/motion/`; see the motion section.

## Supersedes

This design reverses positions written earlier. Each document below gets a short note
pointing here when this ships:

| Document | Position it took | Now |
|---|---|---|
| `docs/superpowers/specs/2026-10-02-music-bot-design.md` | "This is not a music bot." | Still no bot member, but the channels gain search, autoplay and shared controls; the name "music bot" is used for the feature. |
| `docs/superpowers/specs/2026-10-26-music-and-stream-batch-design.md` | Shared-queue reorder out of scope; shuffle and loop are own-queue only. | Shared reorder, shuffle and loop are in (phase 2). |
| `docs/music-phase-2.md` | YouTube/Spotify download deliberately not built. | Still no download. Self-hosters may enable YouTube and SoundCloud playback (phase 5); Spotify is used for playlist contents only. |
| `docs/music-providers.md` | Spotify tracks are not matched to another source. | Phase 3 matches imported playlist contents to songs this server can play. Details are kept in the private design folder. |

## Approaches

Three shapes were considered for "a music bot":

- **A. Music channels get smarter (picked by the owner).** Keep today's model: a call can have
  several music channels, each member taps Listen on one, the music service is one hidden
  participant. Add search, import, autoplay and shared controls to the channels.
  *Trade-off:* least new machinery and keeps "everyone picks their own channel"; it does not
  look like a Discord bot in the member list.
- **B. A visible bot member.** One bot joins the call like a person and everyone hears it.
  *Trade-off:* familiar from Discord and TeamSpeak, but it removes per-member channel choice,
  needs a fake member in every list and permission check, and duplicates the music service.
- **C. A personal player with "share to call".** Each member plays on their own and can push a
  song to the call. *Trade-off:* simplest for one person, but the shared queue, voting and
  fairness the owner asked for have no home.

## Decided with the owner

The owner's words and picks, as decided (2026-12-07):

- **Sources:** search connects to the same private source as the owner's TeamSpeak bot,
  because it has a very large library and suits the hosted instance; self-hosters get YouTube
  and Spotify options. YouTube and Spotify are not available to the hosted instance (owner
  confirmed). The later private-module choice narrows the self-hosted Spotify option (see Open
  questions).
- **Playlists:** Spotify playlists must be fetched into Skycord ("we need an spotify api or
  something to fetch the playlists"). Autoplay as proposed is "good enough".
- **Shape:** A, music channels.
- **Features picked:** Play next, Edit shared queue, Shared shuffle and loop, Save playing
  song, Vote-skip, Listeners only, Manage music permission, Fair queue, Now-playing notice,
  Channel history, Server music settings. Not lyrics.
- **Behaviour (approved with "Right, draw it"):** own library first then the private music db; Play now /
  Play next / Add / Save on each result; listeners control, a setting widens it to everyone in
  the call; Manage music overrides; skip instant with 1–2 listeners, half the listeners with 3+,
  "2 of 4 want to skip", votes reset on song change, the adder skips their own song alone; fair
  order on by default, play next / drag / remove override it; shuffle and loop belong to the
  channel; autoplay per channel, on by default, labelled "Autoplay", yields when someone queues;
  notice in the call, not chat; history of 50 per voice channel kept after close; Server
  Settings → Music (autoplay default, songs per person, who controls, fair order); sources are
  host-level; private music db songs stored as references; Spotify import with a match review;
  autoplay from similar lists, falling back to the artist's popular songs.
- **UI:** the 14 screens below, approved.
- **After the builder check (2026-12-07):** private music db songs also play on your own in the
  personal player; the provider clients and the Spotify reader live in a private module; any
  listener can remove anyone's queued song and clear the queue; SoundCloud stays in phase 5.

## How it works

### Sources, per instance

| Source | Hosted (app.skycord.xyz) | Self-hosted | Phase |
|---|---|---|---|
| Your uploads and links (today) | yes | yes | — |
| Private music db search and play | yes | no (the client is a private module) | 1 |
| Spotify playlist import (contents only) | yes | no (the reader is a private module) | 3 |
| YouTube search and play (yt-dlp) | no | opt-in | 5 |
| SoundCloud search, play and playlist copy (yt-dlp) | no | opt-in | 5 |

The instance advertises its sources so the client shows only what works:
`GET /api/instance` (or the existing capabilities payload that carries `music: true`) gains
`musicSources: ('library' | 'catalog' | 'youtube' | 'soundcloud')[]` and
`musicImport: ('spotify' | 'soundcloud')[]`. Screen M's chips render from `musicSources`.

### Private music db (phase 1)

- **Provider seam.** The music service defines a small provider interface
  (`search`, `resolve`, `openStream`, `status`) and loads a provider package at start if one is
  installed. Without it the service reports `catalog` absent, the API leaves it out of
  `musicSources`, and everything else works. The module itself is not in this repo; public CI
  tests the seam with a fake provider. The API gets the same kind of seam for the Spotify reader
  (`readPlaylist(id)`), absent → no import. The API asks the service over its existing
  internal, secret-protected HTTP: new routes `POST /catalog/search`, `POST /catalog/tracks`
  (resolve ids → metadata) and the existing `/play-track` gains a `catalog` source kind.
  Details are kept in the private design folder.
- **References, not files.** A private music db song is stored and queued as
  `{ kind: 'catalog', id, title, artist, artistId?, album?, durationSec, cover? }`. The client
  may only send the `id`; the server fills the rest from its own search cache or a
  `/catalog/tracks` lookup, never from client text.
- **Covers.** Cover images are third-party URLs. They are served through the API
  (`GET /music/cover/catalog/:id`, pinned host, size cap, cached), so members' addresses never
  reach a third party.
- **Rate limits and cache.** Search results are cached by normalised query for 30 minutes (as
  tsmb does). Limits: per member 20 searches a minute, per instance 120 a minute (my pick); over
  the limit the client shows "Searching too fast, try again in a moment." Resolve lookups are
  cached by id for 24 hours.
- **Playing on your own** (owner, 2026-12-07: yes). Saved private music db songs, imported
  playlists and its hits in Your music also play in the personal player ("Only you"), and
  `/play` with no call reaches it. `GET /music/tracks/:id/audio` branches on `store.kind`: for a
  reference the API asks the music service for `/catalog/stream/:id`, which opens the stream
  and pipes the audio back; the browser never sees the source's address. Limit: one personal
  stream per member at a time (a new one ends the old), plus an instance cap
  (`MUSIC_PERSONAL_STREAMS`, my pick 20). Seeking uses range requests if the source honours
  them; otherwise the personal player cannot seek these songs (spike item).
- **Spike and gates.** Phase 1 starts with a short spike. Details are kept in the private design folder.

### Search

- One endpoint: `GET /music/search?q=&scope=all|library|catalog&type=songs|artists|playlists`.
  It returns `{ library: Hit[], catalog: Hit[] }`: your own tracks first (Mongo text index,
  as today), then the private music db. Hits carry the view fields only (title, artist, duration, cover path,
  source kind and id).
- In a music channel (screen C) and on the phone (L) the field reads "Search the private music
  db or paste a link". Results show two groups, "In your music" and "Private music db". Each row offers Play now,
  Play next, Add and Save (heart); on hover only Play next and Add show, the rest sit in the row
  menu. Play now on a hit is `music:queue` with `at: 'now'`.
- In Your music (F) search sits at the top of the library rail. Add sends the song to the
  channel you are listening to; with none, Add reads "Play" and starts a new channel.
- Pasting a link keeps today's behaviour; a private music db playlist, artist or album link adds all of
  it (capped by songs per person); a Spotify playlist link opens Import.
- Commands (`src/composables/musicCommands.ts`): `/play <words>` plays the top hit (library
  first, then the private music db); `/search <words>` lists hits in the chat as an ephemeral reply;
  `/pick <n>` and `/picknext <n>` take hit n from your last `/search` (kept 30 minutes, as tsmb).

### Shared channel controls (phase 2)

**Who controls a channel.** By default the people listening to it. Server setting "Who can
change a channel": *People listening to it* (default) or *Everyone in the call*. People with
**Manage music** always can, even when not listening. Without control you see the card with
controls locked and a "Join" button (screen D). All of this applies to people in the call:
music lives on the call bar, so today's `musicGate` (drops events from anyone not in the call)
stays, and Manage music works from inside the call only.

**Queue operations.**

| Action | Effect |
|---|---|
| Add | Appends; fair order places it (below). Refused past songs per person. |
| Play next | Inserts at the front of Up next, **pinned**. Several play-nexts stack in the order made. |
| Play now | Today's behaviour (current song moves to history). |
| Drag | Moves an entry to an exact slot and **pins** it there. |
| Remove | Removes one entry, anyone's (owner, 2026-12-07: any listener). Control, or the person who added it. |
| Clear | Empties Up next (not the playing song). Anyone with control. Asks first. |

**Fair order ("Take turns", on by default).** Up next is rebuilt whenever it changes:
1. Pinned entries keep their slots.
2. The remaining entries are grouped by who added them, each group in the order added.
3. Groups are taken round-robin. The person whose song played longest ago goes first; someone
   who has had nothing play yet counts as "longest ago" and ties break by who added first.
4. The card shows "Taking turns: Nima, Sam, Bea" above Up next.

With fair order off, Up next is plain add order (pins still hold).

**Shuffle and loop belong to the channel.**
- Shuffle on: unpinned entries play in random order; fair order is suspended while shuffle is
  on and resumes when it is off. Pins still go first.
- Loop: off → song → queue → off (one button cycles). Loop song repeats the playing song until
  someone skips or changes loop. Loop queue: a finished song returns to the end of its adder's
  group, so turns still alternate. Autoplay does not run while loop queue is on.

**Vote-skip (server setting "Vote to skip", on by default).**
- Listeners `n` = people listening to this channel now. If `n ≤ 2`, a skip is instant. If
  `n ≥ 3`, a skip needs `ceil(n / 2)` votes: 3 → 2, 4 → 2, 5 → 3.
- Pressing skip casts your vote; pressing again withdraws it. The skip button shows `1/2`; the
  card shows "Nima wants to skip · 1 more vote" with **Skip too** (screen B).
- A vote counts only while its voter has control (listening, or in the call when control is
  *Everyone in the call*); `needed` is always `ceil(listeners / 2)`. If a voter loses control,
  their vote goes and `needed` is recomputed; if the remaining votes now meet it, the skip
  happens.
- Votes reset when the song changes for any reason.
- Whoever added the playing song skips it alone, even without control (like Remove). Manage
  music skips alone. An autoplay song is skipped instantly by anyone with control (nobody
  added it).
- **Other ways to end the playing song follow the same rule.** When a vote is needed, Play now
  (on a hit or a queued row) and Previous do not cut the song: the chosen song is pinned as
  Play next and the action counts as your skip vote; the card says "Plays when the skip
  passes". Seeking stays free.
- With "Vote to skip" off, anyone with control skips instantly.

**Save the playing song.** The heart on the card saves it to your own music and marks it
liked; "Liked songs" in the Your music rail lists your tracks with `likedAt` set (a filter, not
a playlist). A private music db song is saved as a reference; a link is imported through today's
`/tracks/import`; your own track is just marked. The heart is hidden for another member's
upload: `resolveSource` keeps those private, and copying would spend your quota on their file.

**Now-playing notice.** In the call, never in chat: a toast on the call stage (screen E) when a
song starts in the channel you listen to, when a vote skips a song, and when Autoplay starts.
The client derives these from `music:state` changes after its first snapshot, so joining mid-song
does not toast. No new event.

**History.** Every song that starts is recorded for its voice channel: last 50, kept after the
music channel closes, readable by anyone who can see that voice channel (History tab, screen D).
Server voice channels only (see DM and group calls).

### Server Settings → Music (screen I)

A new page under Expression, after Soundboard. Requires Manage Server.

| Setting | Values | Default |
|---|---|---|
| Autoplay (for new music channels) | on / off | on |
| Take turns | on / off | on |
| Songs per person (waiting in one channel) | 1–50, capped by `MUSIC_QUEUE_PER_CHANNEL` | 10 |
| Who can change a channel | People listening to it / Everyone in the call | People listening |
| Vote to skip | on / off | on |

Below them, a read-only note on where songs come from (the instance's sources). Sources are
host-level and not settable here.

**Manage music permission (screen J).** Bit 31, under Voice after Move Members, off by default
for @everyone. Copy: "Close any music channel, change or clear any queue, and skip without a
vote, even when not listening." Administrator implies it, as for every bit.

**DM and group calls.** No roles and no settings page: they use the defaults above, with no
Manage music (my call). No history is kept for them.

### Spotify import (phase 3)

- **Entry points:** "Import from Spotify" in the Your music rail (F), pasting a Spotify playlist
  link anywhere a link is accepted, and the phone (N).
- **Reading (screen G).** The API asks for the playlist's contents. How is kept in the private
  design folder. Without the private module import is absent from `musicImport`, so
  self-hosted instances have no Spotify import.
- **Matching.** Each track is matched against the instance's playable sources (the private music db on the
  hosted instance): search `title artist`, score by
  normalised title, artist overlap and duration within 5 s. Score bands: **matched**, **to
  check** (a live version, a cover, duration off), **not found**. Matching runs as a server job;
  the client polls `GET /music/import/:jobId` (rolling count "Reading 24 of 38").
- **Review (screen H).** Chips "31 matched · 5 to check · 2 not found" filter the list. Each
  unsure row shows Spotify's song beside the proposed match with **Other matches** and **Keep**.
  "Save as" names the playlist (Spotify's name by default). Buttons: "Save 36 songs" (primary)
  and "Save and play in Chill" when you are listening to a channel.
- **Result.** A normal Skycord playlist of references; not-found songs are listed once and
  dropped.
- **Gates (spike first):** kept in the private design folder.

### Autoplay (phase 4)

- Per channel switch on the card ("Autoplay · After the queue: songs like Homayoun Shajarian"),
  default from the server setting.
- When Up next is empty and the song ends, the channel picks the next song itself, marked with
  the ∞ Autoplay label wherever it shows.
- **Seed:** the last 5 songs people added in this channel (not autoplay songs). **Candidates:**
  v1 uses the seed artists' popular-songs lists (verified in tsmb), minus anything in the
  last 50 of this channel's history, picked at random from the top 20. A spike checks whether
  the private music db offers a similar-songs or radio list; if it does, it replaces or mixes with v1.
  YouTube (self-hosted) uses its Mix list.
- **Yields:** when a person queues a song while an autoplay song plays, the queued song starts
  at once and the autoplay song ends (my call: "as soon as" read literally). Autoplay never runs
  while loop queue is on.

### YouTube and SoundCloud for self-hosters (phase 5)

Opt-in per instance (env), off by default, through yt-dlp in the music service: search, play
and, for SoundCloud, playlist copy using the same import review as Spotify. The source chips on
screen M (All / Private music db / YouTube / SoundCloud) appear only for enabled sources.

## Contracts

### Socket events (client → server)

Payloads keep today's `{ conversationId, kind, channelId }` envelope. "Control" means the
control rule above.

| Event | Extra payload | Who | Notes |
|---|---|---|---|
| `music:create` | `source` | as today | source may be `catalog` (id only) |
| `music:queue` | `source`, `at?: 'end' \| 'next' \| 'now'` | control | `next` = Play next (pinned); `now` follows the vote rule |
| `music:skip` | — | control, or the adder of the playing song | server applies vote rules; repeat withdraws the vote |
| `music:move` | `entryId`, `toIndex` | control | pins the entry |
| `music:remove` | `entryId` | control, or the adder | any entry |
| `music:clear` | — | control | the client asks first |
| `music:shuffle` | `on` | control | |
| `music:loop` | `mode: 'off' \| 'song' \| 'queue'` | control | |
| `music:autoplay` | `on` | control | |
| `music:seek` / `pause` / `resume` | as today | control | gains the control check |
| `music:previous` / `play-now` | as today | control | gain the control check and the vote rule |
| `music:close` | — | creator, control, or Manage music | |
| `music:listen` | as today | anyone in the call | |

`music:state` (server → room) keeps its shape and adds per channel: `shuffle`, `loop`,
`autoplay`, `autoplaySeed` (artist name or null), `fairOrder`, `control: 'listeners' | 'call'`,
`vote: { voters: string[], needed: number } | null`; entries add `kind: 'catalog'`,
`auto: boolean`, `pinned: boolean`, `coverPath: string | null`. Refusals use `music:error` with
new reasons: `not-listening`, `per-person-limit`, `catalog-unavailable`, `rate-limited`.

### HTTP

| Route | Purpose |
|---|---|
| `GET /music/search` | combined search (above) |
| `GET /music/cover/catalog/:id` | cover proxy |
| `GET /music/tracks/:id/audio` | as today, plus references streamed through the music service (personal player) |
| `POST /music/tracks/catalog` `{ id }` | save a reference to your music (heart, Save) |
| `GET /music/history/:voiceChannelId` | last 50 |
| `POST /music/import/spotify` `{ url }` → `{ jobId }` | start an import |
| `GET /music/import/:jobId` | progress and results |
| `POST /music/import/:jobId/save` `{ name, picks }` | save the playlist |
| `PATCH /servers/:id` `{ music: {...} }` | server music settings (Manage Server) |

### Data

- `Track`: `source` gains `'catalog'`; `store.kind` gains `'catalog'` with the source's id;
  `bytes` 0 and `scan: 'skipped'` for references; provider-specific metadata as the phase 1
  spike decides; `likedAt?: Date` for Liked songs. Existing upload code paths branch on
  `store.kind`.
- `Playlist`: unchanged; imported playlists are ordinary playlists of tracks.
- `Server`: `music: { autoplay, takeTurns, perPerson, control, voteSkip }` with the defaults
  above; absent means defaults.
- `MusicHistory`: one document per voice channel `{ serverId, voiceChannelId, entries[] }`,
  appended with `$push: { entries: { $each: [e], $slice: -50 } }` (atomic, no transaction).
  Entry: `{ kind, ref, title, artist, durationSec, addedBy (null for autoplay), playedAt }`.
- `ImportJob`: in memory with a 30-minute expiry (my call; a restart loses an unsaved review).

## UI

Figma: https://www.figma.com/design/SFs2qOYF3EYDUzmio6yMZt (frames A–N). The generator and
screenshots live in the private design folder.

| Frame | Screen |
|---|---|
| A | Music channels in a call (call-bar flyout) |
| B | Channel open, vote to skip running, Autoplay row, Up next taking turns |
| C | Search inside a channel: "In your music" then "Private music db" |
| D | Not listening (controls locked, Join), History tab |
| E | Notices on the call stage |
| F | Your music: search, Import from Spotify in the rail, "This call" rail |
| G | Import from Spotify: reading |
| H | Import from Spotify: review matches |
| I | Server Settings → Music |
| J | Role: Manage music permission |
| K | Phone: channel sheet |
| L | Phone: search |
| M | Source chips (render from `musicSources`; a self-hosted server shows All / YouTube / SoundCloud, no private music db) |
| N | Phone: import review |

Design rules the screens follow (DESIGN.md): Archivo for UI; one accent button per surface;
selection is a fill with no outline; Lucide icons at 16 px, stroke 2.25; the flyout uses
`CallFlyout`'s `.fly` panel and `.fr` rows.

## Motion

From applying-motion-taste; names are `src/motion/palette.json` entries and `src/motion`
helpers.

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Channel list ↔ open channel (flyout, phone) | tap a channel / back | push: list x 0 → −100%, channel 100% → 0; back reverses | `page` 260/30; back 240ms ease-out | — | crossfade only |
| Rows in Up next, results, history, review | pointer enters a row | one shared surface glides to the row; fades in when nothing was lit, out 200ms after leaving | `highlight` 500/40, `useSharedHighlight` | — | jumps to the row, fades only |
| Row actions (Play next, Add, remove, drag handle) | row lit | ride on the shared surface | with the highlight | — | appear at once |
| Search results under a typed query | query changes | old results fade out, new fade in; no travel, no stagger (keyboard surface) | quick-switcher recipe: 400ms in / 200ms out | 4px → 0 | opacity only |
| Song joins Up next | someone adds (fair order may place it mid-list) | new row x −28px → 0 + fade; rows below FLIP | `slide` 200/20, `flipDeltas` | — | appears in place |
| Song leaves Up next (remove, played, clear) | remove / song starts / clear | squeeze out (scale .92 + fade, 160ms ease-in); neighbours FLIP; clear: all rows at once | `closeUp` 200/16, `closeUpSpring` | 4px | fade only |
| Now playing changes | `now` changes | cover crossfades through blur (out 150ms, in 300ms); title and artist letter-swap | `PAGE_OUT` / content 300ms; `SWAP` 290ms, 58ms apart (`SwapText`) | 4px | crossfade; text changes at once |
| Up next / History | tab click | pill indicator; old panel blurs out, new slides ±12px; panel height glides | `AnimatedTabs` (`tabs` 300/30, 150/300ms, height 450ms) | 5px | indicator jumps, panels fade |
| Vote banner | first vote / vote resolves | banner fades and slides into its slot; content below moves by **FLIP transforms**, not height; leaving: 140ms fade, then content FLIPs up | `slide` 200/20 | 4px on enter | fade only |
| Skip button vote badge `1/2` | first vote / reset | pop scale .5 → 1, no bounce; out scale .5 + fade 140ms | `badge` 520/46 | — | appears / disappears |
| Vote counts and badge digits | vote change | rolling digits | `digit` 200/20/.4 | — | change in place |
| Transport and icon buttons | pointer down / up | .94 instantly, back to 1 | `press` 550/30 | — | no scale |
| Heart | click | fill switches at once, icon-button particles (6, 30px, 0.8s) | `press` + particle recipe | — | fill only |
| Shuffle / loop state | click | icon swaps through blur (out 150ms, in 300ms) | page tweens | 4px | swaps at once |
| Listen / Listening / Join label | listen state changes | letter swap | `SWAP` via `SwapText` | 4px | changes at once |
| Listener faces in the header | someone starts / stops listening | newcomer slides into the stack; hover lift; one name tooltip glides | `slide` 200/20, `lift` 300/17, `tooltip` 400/29 | — | appear / disappear |
| Call notices | song starts, vote skip, autoplay starts | toast stack recipe | `toast` 280/24, exit 200ms | 4px → 0 | fade only |
| Autoplay switch | toggle | switch recipe (knob stretch, glide) | `switch` 300/25 | — | knob jumps |
| Import: reading count and bar | progress | digits roll; bar `scaleX` follows | `digit`; bar `slider` 400/25 | — | jumps |
| Import review list | list ready | rows unfold 33ms apart, x 8px | `staggerIn`, 300ms `EASE_CONTENT` | 4px | appear at once |
| Review chips (matched / to check / not found) | click | selection surface moves on click; list swaps like a tab panel | `highlight` 500/40; 150/300ms | 5px | jumps, fades |
| Choosing another match | pick | row content crossfades through blur | 150ms out / 300ms in | 4px | changes at once |
| Import page inside Your music | open / back | page switch: old blurs out, new slides 12px and clears | `pageOut` / `pageIn` | 5px | fade only |
| Server Settings → Music page | nav click | existing settings page recipe | keep current | — | as today |
| Private music db results loading | waiting | existing skeleton sheen | keep current | — | as today |
| Phone sheets | open / drag | existing `BottomSheet` | `sheet` 315/21 (keep) | — | as today |

**Taste vs project:** no row needs a rule exception. The vote banner and joining rows push
content with FLIP transforms, so `noLayoutAnimation.test.ts` and the closed
`glideAllowList.test.ts` stay as they are; the only height glide is `AnimatedTabs`, which is
already allowed. Durations reuse tokens (`--dur-3` 240ms, `--dur-exit` 140ms), the spring
tokens, or the constants the approved components already use (delete squeeze 160ms, quick
switcher 400/200ms, icon-button particles 0.8s); any that exist today only as literals become
`src/motion` constants, as `durationTokens.test.ts` requires. Every exit is shorter than its
entrance.

**Not covered (needs an owner preview before building):**
1. **Dragging a queue row.** A drag effect was rejected before (rule 10). Proposal for the
   preview: the row follows the pointer 1:1 with no tilt or coil; neighbours make way on `tile`
   260/28; the dropped row settles on `tile`.
2. **Letter swap on long song titles.** `SWAP` at 58ms per changed letter runs long on a
   30-letter title. The preview compares the swap with a plain blur crossfade for titles.

## States to cover

- The private music db unavailable: search shows "The private music db isn't available on this
  server right now" and your own music still searches; Server Settings shows the note.
- No results: "Nothing found for 'x'". Rate limited: the message above.
- A private music db song fails at play time: skip to the next, toast "Couldn't play Chera Rafti".
- Songs per person reached: "You have 10 songs waiting in Chill."
- Not listening: controls locked, Join (D). Listening but control set to listeners in another
  channel: same.
- Vote running when the song ends naturally: votes reset, banner leaves.
- Last listener leaves: today's 30 s grace, then close; history stays.
- Import: link not a playlist, private playlist, import unavailable, every track not found.
- Autoplay finds nothing new: the channel ends as today, toast "Autoplay ran out of songs".

## Phases and gates

| Phase | Ships | Starts with |
|---|---|---|
| 1 | Provider seam in the music service and a private source module, search (C, F, L), Play now / next / Add / Save, references, covers, personal-player streaming, `/play` `/search` `/pick` | spike on a logged-in instance (Details are kept in the private design folder) |
| 2 | Shared controls: queue edit, pins, fair order, shuffle, loop, vote-skip, control rule, Manage music, notices, history, Server Settings → Music | — |
| 3 | Spotify import (G, H, N) | spike (Details are kept in the private design folder) |
| 4 | Autoplay | spike: a similar-songs list from the private music db |
| 5 | YouTube and SoundCloud for self-hosters (M) | — |

Plan phases 1–2 now. Phases 3 and 4 are planned after their spikes.

## Risks

- **Provider and import risks** are kept in the private design folder.
- **Autoplay quality** depends on whether the private music db has a similar-songs list; v1
  (artist's popular songs) is predictable but narrow.
- **Copyright.** Streaming a catalogue into calls is the host's responsibility, as with links
  today.

## Calls I made (for the owner to check)

1. Provider internals are kept in the private design folder.
2. Covers are proxied through the API.
3. Search limits: 20 a minute per member, 120 a minute per instance; cache 30 min, lookups 24 h.
4. Pressing skip again withdraws your vote; a vote lasts while its voter has control.
5. Anyone with control skips an autoplay song instantly.
6. Autoplay yields by starting the queued song at once, cutting the autoplay song.
7. Shuffle suspends fair order; loop queue returns songs to their adder's turn; autoplay is off
   while loop queue is on.
8. The adder can remove, and skip, their own songs even without control.
9. When a vote is needed, Play now and Previous become "Play next + your skip vote"; seeking
   stays free.
10. Manage music works from inside the call only; people outside the call cannot send music
    events (today's gate).
11. The heart saves private music db songs as references, imports links, marks your own tracks,
    and is hidden for other members' uploads; Liked songs is a filter on `likedAt`.
12. DM and group calls use the defaults, with no Manage music and no history.
13. History is readable by anyone who can see the voice channel.
14. Import jobs live in memory for 30 minutes.
15. Server Settings → Music sits under Expression, after Soundboard; Manage music sits under
    Voice, after Move Members.
16. Provider internals stay out of this public document.
17. Personal player: one private music db stream per member at a time, 20 per instance.
18. The private module plugs in through a provider interface in the music service; public CI
    tests the seam with a fake provider.

## Open questions

The builder check's questions were answered by the owner (see "Decided with the owner").
Still open:

1. **Superseded documents.** Approving this document confirms the four positions in Supersedes
   are reversed.
2. **Self-hosted Spotify import.** With the reader in the private module, self-hosted servers
   have no Spotify import (they keep YouTube and SoundCloud in phase 5). If the owner wants
   self-hosters to have it, the Spotify reader alone could move to the public repo; it is the
   less sensitive part of the private module.

## Left to the builder

- Exact match-scoring weights and thresholds for import.
- How the music service caches resolved provider metadata.
- Component split on the client (MusicFlyout, MusicModal, PhoneMusicSheet, a shared
  `MusicQueueList`).
- Exact copy for errors not listed here, in the same plain voice.

## Tests

- `musicState`: fair order (round-robin, pins, longest-ago first, ties), play next stacking,
  move pins, shuffle suspends fairness, loop song / queue, vote thresholds (1–6 listeners),
  vote withdrawal, voter losing control recomputes and can trigger the skip, adder and Manage
  music skip alone, autoplay song skip, votes reset on song change, per-person limit, Play now
  and Previous becoming "Play next + vote" when a vote is needed.
- Heart: hidden for another member's upload; reference, link import and own-track paths.
- Control rule: listeners vs everyone in the call, Manage music override, DM/group defaults.
- Provider seam (public): with no provider installed, `catalog` is absent from
  `musicSources` and every other music feature works; with a fake provider, search, resolve,
  stream and the personal-stream limits behave.
- Provider module (private repo): its own tests live with it. Details are kept in the private design folder.
- History: `$slice` keeps 50; visibility follows ViewChannels.
- Import: matching bands on fixtures; job expiry; save creates an ordinary playlist.
- Socket contract: run the `socket-event-auditor` agent over the new events.
- Client: headless browser checks of screens B, C, D, F, H and I, in the app's browser pane or
  Playwright (no visible windows).

## Deploy notes (for the release, not this branch)

- Provider deployment steps are kept in the private design folder.
- New env: `MUSIC_SOURCES` for self-hosters; the provider's own settings are in the private design folder.
