# Autoplay for music channels: design

Status: approved by the owner on 2026-12-23. Nothing is built yet.
Replaces the "Autoplay (phase 4)" section of `2026-12-07-music-bot-design.md` for how songs are
picked. That document's screens and channel rules still hold and are repeated here where they matter.

## What and why

When a music channel's queue runs out, the music stops. The owner wants it to carry on by itself,
the way Spotify's autoplay does: with songs that *go with* what people were playing, by other
singers too, and not just more of the same singer.

The Autoplay switch in Server Settings → Music is already there, saved and on by default. It does
nothing yet.

## Goals

- A channel with somebody listening does not fall silent when Up next is empty.
- The songs come from what listeners of the last few singers also play.
- A person's song always wins over an autoplay song.
- Searching keeps working for people while Autoplay runs.

## Not in this

- Autoplay in the personal player. This is for music channels only.
- Learning from one person's taste, or a "like / dislike" for picks.
- Showing the coming autoplay songs in Up next.
- Sources for self-hosters. Autoplay needs a searchable music source (the catalog); an instance
  without one does not show it.

## What would make it a failure

- It plays the wrong singer because two names look alike.
- It cuts somebody's song, or plays to an empty channel.
- It repeats the same few songs.
- It uses up the music source's allowance, so people's own searches fail.

## Approaches

| | Good | Bad |
|---|---|---|
| **A. ListenBrainz suggests, our source plays (picked)** | Closest to Spotify; open data, free while we are non-commercial, no account needed today | Smaller audience than Spotify, so less variety for some singers |
| B. Learn from this server's own history | No outside service | Weak until there are months of history |
| C. More songs by the same singers | Simplest | Not what was asked for; kept as the fallback |

Spotify's suggestions are closed to new apps, Deezer's terms rule out an app like this, and Last.fm
asks for a paid account and written approval.

The owner asked for an outside service, and picked A by approving this document on 2026-12-23.
The hosted server gets an answer from both ListenBrainz and MusicBrainz (checked the same day);
how fast and how often is still to be measured (see "What was tried").

## How a song is picked

1. **Start from people's songs.** Take the last 5 songs people added to this channel that have
   played or are playing. Autoplay's own songs never count, so it cannot drift away on its own picks.
   Links have no singer and are passed over. One of the 5 is chosen at random, newer ones more often.
2. **Who is that singer?** Look the singer up in MusicBrainz, by the Latin spelling when there is one.
   No confident match (score under 90, or the name does not agree): try another of the 5.
3. **Who goes with them?** Ask ListenBrainz's artist radio: up to 10 similar singers, the singer included, with
   songs of each. It picks those at random, so 50 a singer are asked for and the 3 most played are kept.
4. **Leave some out.** Singers of the last 2 songs, and singers whose autoplay song somebody skipped
   in this channel.
5. **Find it in our source.** Pick a suggested song at random (the answer does not say which singer is closest) and search the source
   for "singer title", with the title cleaned first (brackets, "feat." and whatever follows " - " taken off).
   - The suggested song is there: play it.
   - The singer is there but not the song: play one of that singer's popular songs.
   - Neither: search the singer's name alone, because a title can push a singer out of the results.
     Found: one of their popular songs. Not found: that singer is not in our source, try the next.
   - At most 4 searches for one pick.
6. **Nothing found:** a popular song by the starting singer (approach C). Still nothing: the channel
   ends as it does today and says "Autoplay ran out of songs".

A song played in this voice channel's last 50 is never picked, nor another copy of it (the same title by
the same singer under another id, or somebody's own upload of it), nor one longer than the instance's
limit. Remixes, live, unplugged and instrumental versions are only used when nothing else by the
singer fits.

**Agreeing on names.** A source may write names in another script, or shorter, than the outside services
do. Names are compared after folding case, accents, punctuation and the usual spelling variants (kh/x, gh/q, oo/u,
ee/i, aa/a, double letters), allowing one difference in eight letters
(five let "Drake" pass for "Brake"), and an exact match always wins over a near one. MusicBrainz's other names for
the singer count as well: a singer our source knows by one name is often listed there by two. Searching
always returns *something*, so a result whose singer does not agree is never played.

## When it happens

- **Learn early.** When a person's song starts, the API looks up that singer and who goes with them,
  in the background. The outside services then have minutes to answer, not seconds.
- **Pick early.** The next song is picked while the last queued song plays, so there is normally no
  gap.
- **Only when it is wanted.** Autoplay on, catalog ready, Up next empty, loop off, and at least one
  person listening. If any of these changes, a waiting pick is dropped.
- **If similar singers are not known yet,** play a popular song by the starting singer, and use the
  similar ones from the next song on. The music never waits for an outside service.
- **If the pick itself is late,** the channel goes quiet and starts when it arrives, up to 15 seconds.
  A song queued meanwhile wins.
- **If our source does not answer,** that is not "nothing found". While a song plays it is asked again every
  30 seconds, in silence every 4 seconds within the 15. After 15 seconds of silence without a song, for this
  reason or any other (a slow answer, the minute's allowance used up), the channel stays quiet and says
  "Autoplay stopped: it couldn't get a song in time". It does not start by itself later.
- **No singer to start from** (only links were played): Autoplay stays quiet. No song, and no message.
- **Nobody there any more.** After 3 hours of Autoplay in which nobody queued, skipped, paused, joined
  or changed anything, it stops after the song that is playing and says so. Adding a song, or turning
  the switch off and on, starts it again. Without this, one person asleep in a call plays all night.
- **A pick that will not play** is replaced. After 3 in a row the channel stops, with the "ran out"
  message.

## Rules in the channel

Already approved, unchanged:

- The switch is per channel, starts from the server setting, and needs control of the channel.
- Somebody queues a song during an autoplay song: theirs starts at once. (Only when somebody went back to an
  autoplay song and others wait already does it wait behind them.)
- Anyone with control skips an autoplay song straight away. Nobody added it, so there is no vote.
- Loop queue on: no Autoplay.
- With nobody listening, the channel closes after 30 seconds, as today.

New here:

- Skipping an autoplay song keeps that singer out for as long as the channel is open.
- An autoplay song is not put back by loop queue, and takes nobody's turn.
- Previous works on autoplay songs like on any other.

## What people see

Screens B, E and K, already approved. Nothing new is drawn.

- **Desktop card:** a row under the player, "Autoplay", with "After the queue: songs like Homayoun
  Shajarian" and the switch. The name is the newest starting singer; without one it says "Keeps the
  music going when the queue runs out".
- **Phone sheet:** the Autoplay button between Save and Add.
- **Instead of "Added by":** the ∞ mark and "Autoplay", on the card, the call rail, History, and in
  `/now` and `/queue`.
- **In the call:** the usual "Now playing" notice, with "Autoplay" where the person's name goes. The
  first one after a person's song also says "Songs like …".
- **No catalog on this instance:** the row, the button and the settings row are not shown.

Motion follows the approved table (the switch and toast recipes). Run `applying-motion-taste` first.

## Keeping search working

The source has a limit of its own, and today we do not know it: over it, members are told the
music is unavailable. This part is worth having by itself and is built first.

- A provider may say how many questions a minute it takes. The music service passes that on, and
  the API uses it as the limit for the whole instance instead of its own 120.
- A provider may answer "too busy". Members then see "Searching too fast, try again in a moment."
  and the catalog is not marked as down.
- Autoplay only asks when at least half of the minute's allowance is free. Otherwise it waits.
- A singer's popular songs and their id in our source are remembered for a day, so most picks after
  the first few ask the source nothing.
- Worst cost of a pick: 4 searches and one list of popular songs, for a song of about four minutes.

## The outside services

- Called by the API, never by a member's browser. Only a singer's name or public id is sent: nothing
  about members, servers or channels.
- Their rules: at most one request a second to each, ListenBrainz's rate headers obeyed, and a User-Agent
  with our app's name, version and a way to reach us. Ours carries the project's public page. A request
  gets 8 seconds to answer.
- **Cost and licence.** MusicBrainz's service is free for non-commercial use and asks commercial users to
  take a plan; the core data itself is public domain (CC0). Both services belong to the MetaBrainz
  Foundation. If this instance ever makes money, that needs looking at again first. ListenBrainz's terms
  (read 2026-12-23 in its public source) add no rule on keeping answers or giving credit, its data is CC0,
  and it allows commercial use while asking companies for support.
- **Asked again when they fail:** after 2, 10, 60 and 300 seconds, for as long as the answer is still
  wanted. A failure is never remembered as "nobody similar".
- **Remembered in the database,** so a restart, a deploy or an outage does not lose it: who a singer is and
  their other names for 90 days, who goes with them for 30. An old answer is still used while a new one
  cannot be had. Only public facts about singers are stored, not who listened.
- `LISTENBRAINZ_TOKEN` is optional. It works without one today; if they start asking for one, an
  instance adds it and nothing else changes.
- `MUSIC_AUTOPLAY_LOOKUP=off` turns the outside calls off for a host who wants none. Autoplay then uses
  the fallback only.

## What was tried (2026-12-23, throwaway script)

- **Similar singers** were found for all four starting singers (three Persian, one Western), 2 to 9 each.
  Most fit well; a few are odd.
- **Searching for "singer title", titles not cleaned:** of 13 suggestions, 1 gave the exact song, 7 another
  song by that singer, and 5 nothing. An earlier check on 8 suggested songs gave the exact song 5 times. So
  expect a mix, with popular songs carrying a good part.
- **Why the 5 were missed:** they were four singers. All four are there when searched by name alone. For
  three of them the title was at fault; the fourth is known to our source by a shorter name, which
  MusicBrainz lists among that singer's other names.
- **Not tried yet:** the final rule from start to end, and how fast and how reliably the hosted server gets
  its answers. The second is measured before building starts; if nearly every answer comes within two
  seconds, memory is enough and the database part is dropped. The 30 minutes by hand cover the first.

## Parts to change

| Part | Change |
|---|---|
| Provider seam, `music/src/provider.ts` | All optional: `latinTitle` and `latinArtist` on a song, `topSongs(artistId, limit)`, questions per minute, a "too busy" answer |
| Music service, `music/src/server.ts` | Let the Latin names through its cleaning, `POST /catalog/top`, pass on the limit, answer 429 when busy |
| API, `server/utils/musicService.ts`, `musicSearch.ts` | Read the same; instance limit from the source; a lookup for Autoplay that leaves room |
| API, new `server/utils/similarMusic.ts` and a model | MusicBrainz and ListenBrainz: requests, pacing, retries, memory |
| API, new `server/utils/autoplayPick.ts` | The picking rules, with no network of its own |
| `server/sockets/musicState.ts` | `autoplay` per channel, the waiting pick, songs nobody added, skipped singers |
| `server/sockets/chatSocket.ts` | Ask for picks, start them, `music:autoplay { on }`, no vote on autoplay songs |
| `MusicHistory` and its controller | `addedBy` may be empty |
| Client | The row, the button, the label, the notice, `addedBy` empty everywhere it is read |
| Release notes, `docs/ROADMAP.md`, `.env.example` | Autoplay is no longer a known limit; the two new settings |

The Latin names and `data` stay on the server. How a source finds its Latin names is its own business.
A client sees `autoplay`, `autoplaySeed`, and `addedBy: null` on a song nobody added. Installed v0.25.0 apps cope with that empty name (read in the code): the card leaves the
line out, and the call panel and `/now` say "Someone".

## Tests

- Picking rules, with invented singers and a fixed random: each step, every "nothing found" path, no
  repeats, skipped singers, versions, and never a result whose singer does not agree.
- Names: a table of real spelling pairs, and pairs that must *not* agree.
- Channel state: queue during an autoplay song, the last listener leaving, switching off with a pick
  waiting, a late pick, three failures, loop, previous.
- Limits: people's searches still go through while Autoplay runs; "too busy" is not "unavailable".
- Outside services: slow, down, refusing, nonsense answers, and an old answer used meanwhile. No test
  calls the real ones.
- By hand before release: 30 minutes in a real call with Persian and Western singers, writing down
  every pick. Good enough means at least 8 in 10 fit, no gap over 3 seconds, and no repeats.

## Going live

Needs a new release of the app and the music service, then an update of the source's own module. In
any order nothing breaks. Without Latin names Autoplay knows fewer singers; without `topSongs` it
picks from what the search returned.

Autoplay is on by default, so on that day every channel with listeners starts carrying on by itself.
The release notes say so first.

## Risks

- **Taste.** ListenBrainz has fewer listeners than Spotify, so some picks will be odd. Skipping
  keeps that singer away. If the 30 minutes by hand is poor, the starting numbers (10 singers, 3 songs)
  are the first thing to change.
- **Same names.** Singers known by one name can be taken for somebody else. The score and name check
  help but cannot settle every case.
- **Slow or refusing services.** Measured from the hosted server before building starts.
- **Their service changes.** Then Autoplay falls back to the same singers until we adapt.

## Calls I made

1. Autoplay is not shown in Up next before it plays.
2. A skipped singer stays out until the channel closes.
3. What the outside services say is kept in the database for 30 and 90 days.
4. Half of the source's allowance is always kept for people.
5. The search-limit fix ships as part of this, first in line.
6. Autoplay stops after 3 hours in which nobody touches the channel.
7. Nothing is said when Autoplay never had a singer to start from.
