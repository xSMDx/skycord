# Autoplay for music channels: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a music channel's queue runs out, Skycord carries on with songs that go with what
people were playing.

**Architecture:** The channel state machine (`MusicRooms`) stays synchronous and only holds facts: is
Autoplay on, who to start from, the song waiting. A small controller (`Autoplay`) looks at every room
after each broadcast, asks for a song when one is wanted, and hands it back. Picking is pure rules over
two sources: ListenBrainz and MusicBrainz for who goes with whom, the instance's own catalog for the
songs.

**Tech stack:** Express, Socket.IO, Mongoose (MongoDB 4.4, standalone), Vue 3, Vitest. No new package.

**Spec:** `docs/superpowers/specs/2026-12-23-music-autoplay-design.md` (approved 2026-12-23)

## Global constraints

- Public repo: never name the private music source or any private server address, in code, tests, docs,
  commits or branch names. The app says "private music db". Test songs and singers are invented.
- Work only in `H:\projects\sykord-wt\music-autoplay`, branch `music-autoplay`. No push, PR, merge, tag
  or deploy without the owner's word. Never `git stash`.
- `data`, `latinTitle`, `latinArtist` and `artistId` never reach a client, a log line or `MusicHistory`.
- Nothing about a member, server or channel is sent to an outside service: only a singer's name or
  public id.
- No test calls a real outside service or the real catalog.
- An installed v0.25.0 app must keep working against the new server: only add fields, never remove or
  rename one. `addedBy` may now be null.
- Values fixed by the spec: 5 starting songs, 50 songs not repeated, 4 searches per pick, 10 similar singers with 3
  songs, score 90, 15 s wait in silence, 3 failures, 3 hours idle, retries after 2/10/60/300 s, one outside request a
  second per service, 8 s per request.
- UI: invoke `applying-motion-taste` before Task 9. No visible windows: browser checks are headless.
- At most 3 subagents at once, Sonnet or Haiku only.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

**Set up once:** `npm ci`, `npm ci --prefix music`. Server tests need the env block of
`.github/workflows/ci.yml`, with `TEST_MONGO_URI` and `MONGO_URI` naming a database of this branch only
(`sykord_test_autoplay`) and `VOICE_SERVERS_FILE` naming a file that does not exist. The Mongo container is
shared: use it, never stop it. Below, `vt` means `npx vitest run` with that env.

## Review focus

1. **Two people add a song at the same moment during an autoplay song:** the first starts, the second
   waits its turn; neither is cut. (Task 7)
2. **Odd names:** quotes, `OR`, brackets, emoji or an empty artist in a member's own upload must not break
   the outside query or stop Autoplay for the channel. (Tasks 3, 4)
3. **A singer with one or two songs in the source:** no repeats and no endless searching; the next singer
   is tried. (Task 5)
4. **Everyone leaves while a pick is being looked up, or the channel closes:** the answer is thrown away,
   nothing starts, no error. (Task 7)
5. **Listeners on a call where the catalog is absent or goes down mid-song:** nothing is asked, no message, and
   the switch does not flicker away while it is only "unavailable". (Tasks 6, 7)

## Files

| File | Job |
|---|---|
| `music/src/provider.ts`, `music/src/server.ts` | The seam: limit, "too busy", Latin names, popular songs |
| `server/utils/musicService.ts`, `musicSearch.ts` | The API's side of it, and Autoplay's share of the allowance |
| `server/utils/songNames.ts` (new) | Do two names or titles mean the same |
| `server/utils/similarMusic.ts`, `server/models/SimilarSingers.ts` (new) | The outside services and what they said |
| `server/utils/autoplayPick.ts` (new) | The picking rules, no network |
| `server/sockets/musicState.ts`, `musicRules.ts` | Facts per channel |
| `server/sockets/autoplay.ts` (new) | When to ask, when to give up |
| `server/sockets/chatSocket.ts` | Wiring and `music:autoplay` |
| `server/models/MusicHistory.ts`, `utils/musicHistory.ts`, `controllers/musicHistoryController.ts` | Songs nobody added |
| `src/composables/*`, `src/components/music/*`, `MusicPage.vue` | What people see |

---

### Task 1: Search obeys the source's own limit

Useful alone; can ship before the rest.

**Files:** modify `music/src/provider.ts`, `music/src/server.ts`, `server/utils/musicService.ts`,
`server/utils/musicSearch.ts`; tests `music/__tests__/server.test.ts`, `music/__tests__/fixtures/fakeProvider.ts`,
`server/__tests__/musicService.test.ts`, `server/__tests__/musicSearch.test.ts`.

**Produces:**
```ts
// provider.ts: both optional, so a module without them still loads
questionsPerMinute?: number                                  // on MusicProvider; whole, 1..10000, else ignored
export const isBusy = (e: unknown): boolean                  // true for a thrown value with code === 'busy'
// GET /capabilities gains  catalogPerMinute: number | null
// POST /catalog/search and /catalog/tracks answer 429 { error: 'catalog-busy' } when the module throws busy
// musicService.ts
export const catalogPerMinute = (): number | null
export const catalogSearch = (q, limit): Promise<ProviderTrack[] | 'busy' | null>
export const catalogTracks = (ids): Promise<ProviderTrack[] | 'busy' | null>
// musicSearch.ts
class SlidingWindow { constructor(limit: number | (() => number), windowMs, now); count(key: string): number }
```

- [ ] Music service tests, failing first: `capabilities says how many questions a minute the module takes`
  (`questionsPerMinute: 20` → `catalogPerMinute: 20`; absent, 0, 1.5 and `'20'` → `null`); `a busy module is 429 on search and on
  tracks`; `any other throw is still 502`. The log line for busy is `catalog search busy`, with no query in it.
- [ ] Implement; run `npx vitest run music/__tests__/server.test.ts music/__tests__/provider.test.ts` → pass.
- [ ] API tests, failing first:
```ts
it('the instance limit is the source\'s own when it says one', async () => {
  // catalogPerMinute mocked to 3: searches 1-3 by three members ok, the 4th is { ok: false, reason: 'rate-limited' }
})
it('without one it is 120, as before', …)
it('a busy source is rate-limited to the member, not unavailable', async () => {
  search.mockResolvedValue('busy')
  expect(await searchCatalog('ebi', me.id)).toEqual({ ok: false, reason: 'rate-limited' })
})
it('a busy answer is not cached and does not mark the catalog as down', …) // the next search asks again; catalogStatus stays 'ready' after a 429
it('a busy lookup leaves the id unknown', …)                              // lookupCatalog → empty map, no throw
```
- [ ] Implement. `perInstance` takes `() => catalogPerMinute() ?? SEARCHES_PER_INSTANCE`. Fix the module comment's
  "120 per instance".
- [ ] `vt server/__tests__/musicSearch.test.ts server/__tests__/musicService.test.ts` → pass. `npm run typecheck` → clean.
- [ ] Commit `fix(music): search keeps to the source's own limit`.

### Task 2: Latin names, popular songs, and Autoplay's share

**Files:** as Task 1.

**Produces:**
```ts
// provider.ts
interface ProviderTrack { …; latinTitle?: string | null; latinArtist?: string | null }
topSongs?(artistId: string, limit: number): Promise<ProviderTrack[]>          // most popular first
// POST /catalog/top { artistId, limit } → { ok: true, supported: boolean, tracks }   (200 with supported: false when the module has none)
// musicService.ts
export const catalogTop = (artistId: string, limit: number): Promise<ProviderTrack[] | 'busy' | null>   // [] when unsupported
// musicSearch.ts
export const TOP_SONGS = 40
export const autoplaySearch = (q: string, signal: AbortSignal): Promise<ProviderTrack[] | null>
export const autoplayTop = (artistId: string, signal: AbortSignal): Promise<ProviderTrack[] | null>
export const singerMemory: { get(name: string): string | null | undefined; set(name: string, artistId: string | null): void }
export const catalogSource = (t: ProviderTrack): Extract<Source, { kind: 'catalog' }>
```
`latinTitle`/`latinArtist` are clipped like `title`. `Source`'s catalog kind gains `artistId?: string | null` and
`latinArtist?: string | null`; `resolveSource` in `chatSocket.ts` uses `catalogSource`.
`singerMemory` and popular songs are kept 24 h (`LOOKUP_TTL_MS`), 1,000 entries each; `null` means "not in our source",
`undefined` "not known".

- [ ] Music service tests: Latin names pass through and are clipped at 300; `/catalog/top` with and without `topSongs`, a
  bad `artistId` (empty, 301 characters) → 400, busy → 429, module throws → 502.
- [ ] API tests:
```ts
it('Autoplay waits until half of the allowance is free', async () => {
  // limit 20, 10 searches by people in the last minute: autoplaySearch has not asked;
  // after the window moves on it asks once and answers
})
it('an aborted wait answers null and asks nothing', …)
it('people can still use the whole allowance while Autoplay waits', …)
it('Autoplay\'s search takes nothing from any member\'s own 20', …)
it('a cached search or popular list costs nothing', …)
it('search answers, hits and the library never carry latinTitle, latinArtist or artistId', …) // GET /music/search body as text
```
- [ ] Implement. "Half free" is `perInstance.count('*') < Math.max(1, Math.floor(limit / 2))`, looked at once a second
  with an unref'd timer. Busy answers wait and ask again.
- [ ] Run both suites and typecheck → pass. Commit `feat(music): the source can name songs in Latin and list a singer's popular ones`.

### Task 3: Names and titles that mean the same

**Files:** create `server/utils/songNames.ts`, `server/__tests__/songNames.test.ts`.

**Produces:**
```ts
export const foldName = (s: string): string
export const sameName = (a: string, b: string): boolean        // false when either folds to ''
export const cleanTitle = (s: string): string                   // '' when nothing is left
export const isVersion = (title: string): boolean
```
Fold, in this order: NFKD, drop combining marks, lower case; Arabic `ي ى ك` → `ی ی ک`; Latin `kh→x`, `gh|q→g`, `aa→a`, `ee|y→i`,
`oo|ou|u→o`, `e→i`; drop everything that is not a letter or digit; collapse a letter repeated in a row. Two folded names agree when
their edit distance is at most `floor(longer length / 8)`: under 8 letters they must be equal.

- [ ] Tests, failing first:
```ts
it.each([['Mohsen Yeganeh','Mohsen Yeganeh'], ['Ghomayshi','Qomeyshi'], ['Khosravi','Xosravi'], ['Beyoncé','Beyonce'],
  ['Forooghi','Foroughi'], ['ابي','ابی'], ['The Weeknd','the weeknd'], ['Shadmehr Aghili','Shadmehr Aghily']])('%s is %s', (a, b) => expect(sameName(a, b)).toBe(true))
it.each([['Sia','Sam'], ['Ebi','Abi'], ['Moein','Mohsen'], ['Dariush','Dariush Rafiei'], ['Adele','Adela Popescu'],
  ['Drake','Brake'], ['Mohsen Yeganeh','Mohsen Chavoshi'], ['','']])(…false)
it.each([['Pretty Please (live from the Royal Albert Hall)','Pretty Please'], ['Song [Remix]','Song'], ['Song feat. Someone','Song'],
  ['Cold Heart - PNAU Remix','Cold Heart'], ['(Intro)','']])('cleans %s', …)
it('knows a version', …)   // remix, live, unplugged, instrumental, karaoke, ریمیکس, زنده, بی کلام, اجرای زنده → true; 'Olive', 'Alive', 'Delivery' → false
```
- [ ] Implement. `isVersion` matches whole words. The pairs above were run against this rule while planning, and all come out as listed.
- [ ] Run → pass. Commit `feat(music): tell when two spellings are one singer`.

### Task 4: Who goes with whom

**Files:** create `server/utils/similarMusic.ts`, `server/models/SimilarSingers.ts`, `server/__tests__/similarMusic.test.ts`; modify
`server/config/env.ts`, `server/sockets/musicRules.ts` (the `Seed` type), `.env.example`, `deploy/compose.music.yaml`.

**Produces:**
```ts
// musicRules.ts
export interface Seed { artist: string; latinArtist: string | null; artistId: string | null }
// config.music
autoplayLookup: boolean            // MUSIC_AUTOPLAY_LOOKUP, on unless 'off'
listenBrainzToken: string          // LISTENBRAINZ_TOKEN, ''
// similarMusic.ts
export interface SimilarSinger { name: string; names: string[]; titles: string[] }   // names includes name
export const similarSingers = (seed: Seed, waitMs: number, signal: AbortSignal): Promise<SimilarSinger[] | null>
                                   // [] = asked, nobody (or lookups are off); null = not known in time
export const warmSimilar = (seed: Seed): void
export const resetSimilarMusic = (o?: { fetch?: typeof fetch; now?: () => number }): void   // tests
```

Requests, all with `User-Agent: Skycord/<config.version> ( https://github.com/xSMDx/skycord )`:
1. `GET https://musicbrainz.org/ws/2/artist?fmt=json&limit=3&query=artist:"N" OR alias:"N"` (`N` = Latin name or name, with `\` and `"`
   escaped, the whole query URL-encoded). First result with `score >= 90` whose name or an alias agrees with `N`.
2. `GET https://api.listenbrainz.org/1/lb-radio/artist/<mbid>?mode=easy&max_similar_artists=10&max_recordings_per_artist=3&pop_begin=0&pop_end=100`
   → an object of lists; use `recording_mbid`, `similar_artist_mbid`, `similar_artist_name`. Leave the starting singer out.
3. `POST https://api.listenbrainz.org/1/metadata/recording/` `{ recording_mbids, inc: 'artist' }` → `[mbid].recording.name`.
4. For each similar singer, `GET https://musicbrainz.org/ws/2/artist/<mbid>?fmt=json&inc=aliases`, in the background; a list is
   given out before these are in, with `names: [name]`.

The model keeps two kinds of document, each unique on its key: a singer by folded search name (`mbid` or null, `names`,
`checkedAt`) and a list by `mbid` (`similar`, `checkedAt`). Fresh for 90 and 30 days; "nobody by that name" for 7. An old one is
used while a new one is fetched. A lost upsert race (E11000) is ignored.

- [ ] Tests, with a fake `fetch` that counts and fails on any host but the two:
```ts
it('finds the singers and their songs', …)                       // exact SimilarSinger[] from canned answers
it('a name with quotes, a backslash or OR stays one name in the query', …)
it('an artist that is only spaces or emoji asks nothing and gives []', …)
it('a match under 90, or whose name does not agree, is nobody', …)
it('asks each service at most once a second, and both at the same time', …)
it('waits when ListenBrainz says none remain', …)                // X-RateLimit-Remaining: 0, X-RateLimit-Reset-In: 7 → next ask after 7 s
it('asks again after 2, 10, 60 and 300 seconds, then stops', …)  // 503, timeout, not JSON, network error alike
it('a failure is never kept as nobody', …)
it('answers null when it is not known in time, and the answer is there next time', …)
it('two callers for one singer share one lookup', …)
it('after a restart the answer comes from the database', …)      // resetSimilarMusic(), then no fetch
it('an old answer is used while the new one fails', …)           // checkedAt 31 days ago, fetch 503
it('with lookups off it answers [] and asks nothing', …)
it('sends the token only to ListenBrainz', …)
```
- [ ] Implement; log one fixed line when a service starts failing and none until it answers again.
- [ ] Run → pass. Compose: pass both settings to the `skycord` service, `MUSIC_AUTOPLAY_LOOKUP: ${MUSIC_AUTOPLAY_LOOKUP:-on}` and
  `LISTENBRAINZ_TOKEN: ${LISTENBRAINZ_TOKEN:-}`; `bash deploy/tests/cli.test.sh` → pass.
- [ ] Commit `feat(music): learn which singers go together`.

**Database or memory:** the design drops the database part if the hosted server gets nearly every answer within two seconds. If the
owner's timing run is in by now and says so (11 of 12 or better), leave the model out and keep both in `BoundedCache`s of 1,000; the
two tests that name the database go too.

### Task 5: The picking rules

**Files:** create `server/utils/autoplayPick.ts`, `server/__tests__/autoplayPick.test.ts`.

**Produces:**
```ts
export interface PickContext {
  seeds: Seed[]                 // newest first, at most 5
  recentArtists: string[]       // of the last 2 songs, every spelling known
  skippedArtists: string[]
  playedIds: ReadonlySet<string>
  maxDurationSec: number
}
export interface PickDeps {
  similar(seed: Seed): Promise<SimilarSinger[] | null>
  search(q: string): Promise<ProviderTrack[] | null>
  top(artistId: string): Promise<ProviderTrack[] | null>
  memory: { get(name: string): string | null | undefined; set(name: string, artistId: string | null): void }
  random(): number
}
export const MAX_SEARCHES = 4
export const pickNext = (ctx: PickContext, d: PickDeps): Promise<ProviderTrack | null>
```

The order of work, which the tests pin:
1. Order the seeds at random, weighted 5, 4, 3, 2, 1 from the newest. Use the first whose `similar` is a non-empty list.
2. Put its (singer, title) pairs in random order. Leave out singers that agree with a recent or skipped one.
3. For each pair, by `memory.get(name)`: `null` → next pair. An id → step 5 with no search. `undefined` → search `"<name> <cleanTitle>"`;
   keep results whose `artist` or `latinArtist` agrees with any of `names`, and when some are equal after folding only those
   (a near miss like Lennon and Lemon must not win over the real one); an agreeing title (`title` or `latinTitle`) that may be
   played is the answer.
4. No result by that singer: search the name alone. Still none: `memory.set(name, null)`, next pair.
5. `memory.set(name, id)`; among `top(id)` (or, when that is empty, the results in hand) take the suggested title, else one at random of
   the first 20 that are not versions, else any version.
6. Out of pairs or searches: the same step 5 for a seed that is not skipped, by its `artistId`, or by one search of its name. While the
   chosen seed has no `artistId`, one of the 4 searches is kept back for this.

"May be played": not in `playedIds`, not longer than `maxDurationSec` (no length is fine). `null` from `search` or `top` means it could not
be asked: go straight to `null`.

- [ ] Tests, one per line above, with invented singers and a scripted `random`, plus:
```ts
it('an equal name wins over a near one', …)
it('never plays a result whose singer does not agree', …)     // search returns only strangers → null, and they are never the answer
it('a singer our source knows by a shorter name is found', …) // names: ['Dara Example', 'Dara'], artist 'Dara'
it('a singer whose every song was played is passed over', …)
it('stops at 4 searches', …)                                  // 10 unknown singers → search called exactly 4 times
it('with nobody similar it plays the same singer', …)
it('the same singer again is not played when skipped', …)     // → null
it('singers it already knows cost no search', …)
it('no seeds is null and asks nothing', …)
```
- [ ] Implement, run → pass, commit `feat(music): choose what Autoplay plays`.

### Task 6: What a channel knows

**Files:** modify `server/sockets/musicState.ts`, `server/sockets/musicRules.ts`, `server/models/MusicHistory.ts`, `server/utils/musicHistory.ts`,
`server/controllers/musicHistoryController.ts`; tests `musicState.test.ts`, `musicRules.test.ts`, `musicHistory.test.ts`.

**Produces:**
```ts
Track.addedBy: string | null                                  // null: Autoplay
export type AutoplayNote = 'ran-out' | 'idle'
export const AUTOPLAY_SEEDS = 5, AUTOPLAY_PLAYED = 50, AUTOPLAY_MAX_FAILS = 3, AUTOPLAY_IDLE_MS = 3 * 60 * 60_000
export interface AutoplayContext { seeds: Seed[]; recentArtists: string[]; skippedArtists: string[]; playedIds: string[]; remainingMs: number | null }
// MusicRooms; the constructor's opts gain  canAutoplay?: () => boolean
setAutoplay(room, channelId, on: unknown): Check
wantsPick(room, channelId): boolean
autoplayContext(room, channelId): AutoplayContext | null
givePick(room, channelId, source: Source): Check & { now?: Track | null }   // now: the song it started, when the channel was silent
endAutoplay(room, channelId, note: AutoplayNote): Check
channelIds(room): string[]
// MusicChannelView gains
autoplayable?: true            // present only when this instance has a catalog
autoplay: boolean
autoplaySeed: string | null    // the newest seed's artist
autoplayNote: AutoplayNote | null
// orderUpNext and HistoryEntry.addedBy accept null
```

- [ ] Tests, failing first (settings `autoplay: true`, `canAutoplay: () => true` unless said):
```ts
it('starts from the server setting', …)                       // autoplay false in settings → view.autoplay false
it('remembers the last 5 songs people added, newest first, and passes over links', …)
it('an autoplay song is not a starting song, takes no turn and is not put back by loop queue', …)
it('wants a pick only with Autoplay on, a listener, an empty queue, loop off, a starting song and none waiting', …) // each one flipped → false
it('the waiting song starts when the last one ends, and when it is skipped', …)        // now.addedBy null, why 'end' / 'skip'
it('a waiting song is dropped by a queued song, loop, switching off and the last listener leaving', …)
it('a queued song removes autoplay songs waiting in Up next', …)                       // after previous() put one there
it('a pick given to a silent channel starts at once', …)
it('a pick nobody wants any more is refused', …)
it('skipping an autoplay song keeps its singer out, and drops a waiting song by them', …)
it('three autoplay songs that fail in a row end it with ran-out; one that plays starts the count again', …)
it('ends after the song when nobody touched anything for 3 hours of Autoplay', …)      // note 'idle', now null; 2 h 59 min carries on
it('queueing, skipping, pausing, tuning in or any other press starts the 3 hours again', …)
it('a note goes when a song starts or the switch is turned on', …)
it('the view never has the pick, latinArtist or artistId', …)                          // JSON.stringify(view)
it('history keeps an autoplay song with nobody as its adder', …)                       // addedBy null in the document and the answer
```
- [ ] Implement. One private `nextUp(channel)` replaces the three direct `takeNext` uses (`ended`, `advance`) and is the only place a pick
  becomes a track. A private `touch(channel)` is called by every method a person's press reaches, and by none the service reaches. In
  `recordPlayed`, null must stay null: `new Types.ObjectId(null)` would invent an id.
- [ ] `vt server/__tests__/musicState.test.ts server/__tests__/musicRules.test.ts server/__tests__/musicHistory.test.ts` → pass. Commit
  `feat(music): a channel can hold a song nobody added`.

### Task 7: Asking at the right moment

**Files:** create `server/sockets/autoplay.ts`, `server/__tests__/autoplay.test.ts`; modify `server/sockets/chatSocket.ts`,
`server/utils/musicService.ts`; test `server/__tests__/musicSockets.test.ts`.

**Produces:**
```ts
export const LATE_MS = 15_000
export interface AutoplayDeps {
  rooms: MusicRooms
  ready(): boolean                                          // the catalog can be asked right now
  pick(room: string, ctx: AutoplayContext, signal: AbortSignal): Promise<Source | null>
  changed(room: string): void
  start(room: string, channelId: string, now: Source): void
}
export class Autoplay { constructor(d: AutoplayDeps); check(room: string): void; stop(room: string, channelId: string): void; clear(): void }
export const pickForRoom: AutoplayDeps['pick']   // joins Tasks 2, 4 and 5; adds the voice channel's last 50 from MusicHistory
// socket: music:autoplay { conversationId, kind, channelId, on: boolean }
```

`check`, for every channel of the room: not wanted, or not `ready()` → abort what is running. Wanted, nothing running → ask, unless the last answer was
"nothing" for this same playing song. Silent while asking → a 15 s limit. "Nothing", a rejection or the limit, in a silent channel →
`endAutoplay('ran-out')` and `changed`. `pickForRoom` gives `similar` the song's remaining time less 20 s, at least 3 s and at most
5 minutes; 3 s in silence. That is one deadline for the whole pick, not one per starting song.

- [ ] Controller tests with fake timers and a scripted `pick`:
```ts
it('asks while the last song plays, once, however often the room is broadcast', …)
it('gives the song and does not start it while another plays', …)
it('in silence it starts the song and tells the room', …)
it('silent for 15 seconds without an answer: says ran-out, aborts, and a late answer starts nothing', …)
it('nothing found is not asked again until the song changes', …)
it('a queued song, the last listener leaving or the channel closing aborts the question', …)
it('a pick that throws is nothing found, and logs a fixed line', …)
it('never says ran-out when there was no starting song', …)
```
- [ ] Implement, run → pass.
- [ ] Socket tests, through the real handlers with `pickForRoom`'s parts mocked:
```ts
it('carries on when the queue runs out', …)                     // musicTrackEnded → state with now.addedBy null, and the service was told to play it
it('a song added during an autoplay song starts at once', …)    // for at: 'end', 'next' and 'now', with 4 listeners and vote to skip on
it('two songs added together: the first starts, the second waits', …)
it('anyone with control skips an autoplay song alone, with 4 listeners', …)
it('music:autoplay needs control, and refuses anything but true or false', …)
it('turning it off and on in a silent channel starts it again', …)
it('with no catalog nothing outside is asked', …)               // spy on global fetch: no call to either host
it('autoplayable appears when the catalog becomes ready, without anyone touching the room', …)
it('stays while the catalog is only unavailable', …)
```
- [ ] Wire: `broadcastMusic` ends with `autoplay.check(room)`; `musicRooms`' `onStarted` also calls `warmSimilar` for a song somebody
  added when the catalog is ready; its `onClosed` calls `autoplay.stop`; `canAutoplay` is `catalogStatus() !== 'absent'` and
  `ready` is `catalogStatus() === 'ready'`. `needsVote` has `bypass` when `addedBy` is null. In `music:queue`, when the playing song has
  no adder, `playNow` the new entry after re-checking that it is still an autoplay song. `settleCatalog` calls `changed()` when the
  status changes. `music:autoplay` copies `music:shuffle`.
- [ ] `vt server/__tests__/autoplay.test.ts server/__tests__/musicSockets.test.ts` → pass. Commit `feat(music): Autoplay carries on when the queue runs out`.

### Task 8: The app understands it

**Files:** modify `src/composables/useMusic.ts`, `musicControl.ts`, `musicNotices.ts`, `musicCommands.ts`,
`src/components/music/historyReplay.ts`, `phoneCard.ts`, `musicSearchLogic.ts` (types only); tests beside them.

**Produces:**
```ts
MusicEntryView.addedBy: string | null;  HistoryEntry.addedBy: string | null
MusicChannelView: autoplayable?: boolean; autoplay?: boolean; autoplaySeed?: string | null; autoplayNote?: 'ran-out' | 'idle' | null   // optional: older servers
export const setMusicAutoplay = (channelId: string, on: boolean): void            // useMusic
export const autoplayText = (c: MusicChannelView): string                         // musicControl
historyRow(…) gains  autoplay: boolean
phoneActions({ hasPlan, canControl, autoplayable }) → { save, autoplay, add }      // autoplay shows without control, disabled
```
Exact copy:
- `autoplayText`: `After the queue: songs like Homayoun Shajarian` · without a seed `Keeps the music going when the queue runs out` · loop
  on `Waits while loop is on`.
- Notice: `Now playing in Chill · Chera Rafti · Homayoun Shajarian · Autoplay`; the first after a person's song ends with
  ` · Autoplay, songs like Homayoun Shajarian`.
- Notes: `Autoplay ran out of songs` · `Autoplay stopped: nobody touched the music for 3 hours`.
- `/now`: `…, from Autoplay.` in place of `, added by …`; `/queue`: `1. Song — Autoplay`.

- [ ] Tests: each line of copy; a note is said once and only to people tuned in; `turnsText` and `skipPassNote` ignore a song nobody
  added; an older server (no new fields) shows nothing new and throws nowhere; a null adder is never "you", and no upload heart shows for it.
- [ ] Implement; `npx vitest run src/composables src/components/music` → pass; typecheck clean. Commit `feat(music): say when Autoplay picked the song`.

### Task 9: What people see

**Files:** create `src/components/music/AutoplayTag.vue`; modify `MusicChannelCard.vue`, `MusicCallRail.vue`, `MusicQueueList.vue`,
`src/components/settings/server/MusicPage.vue`; tests `musicChannelCardSource.test.ts`, `musicCallRailSource.test.ts`,
`musicQueueListSource.test.ts`, `musicPageSource.test.ts`, and new `autoplayRowSource.test.ts`.

- [ ] Invoke `applying-motion-taste`. Reference shots: screens B, E and K of the approved music design.
- [ ] Source tests, failing first: the desktop row sits in `.mc-main` after the vote banner and before the search, only with
  `c.autoplayable` and not `searching`, with `ToggleSwitch` (`label="Autoplay"`, `:disabled="locked"`) and `autoplayText(c)`; the phone button
  sits between Save and Add, 44px, `aria-pressed`, accent tint when on, disabled without control; `AutoplayTag` (lucide `Infinity` at 14,
  "Autoplay") stands where the adder is on the card, the rail, Up next and History; the settings row shows only when
  `sourcesState !== 'none'` and the "later phase" comment is gone.
- [ ] Implement with the existing tokens. No new motion: the switch, press and toast recipes are already there.
- [ ] `npx vitest run src/` → pass (style guards included); typecheck clean.
- [ ] Look at it, headless, against a local stack with `music/__tests__/fixtures/fakeProvider.ts` as the module (give it
  `topSongs` and Latin names): desktop card, phone sheet at 390 and 320 wide, light and dark, long singer names, locked state. Save the
  shots in the shared notes folder.
- [ ] Commit `feat(music): the Autoplay switch`.

### Task 10: Whole check and papers

**Files:** modify `docs/ROADMAP.md`, `.env.example`.

- [ ] Roadmap: Autoplay built, not released; the release notes' first line must be that every channel with listeners starts
  carrying on by itself. `.env.example`: both settings, one comment each, commented out.
- [ ] Everything, in parts side by side: `npm run typecheck`; `npx vitest run src/ android/launcher`; `npx vitest run music/`;
  `vt server/`; `bash deploy/tests/cli.test.sh`; `npm run build`. Known and not ours: the live music publisher test, the flaky `voiceMemberState`.
- [ ] Search the diff for the private source's name, private addresses and tokens → nothing.
- [ ] A run on the local stack with the outside services real and the fake module: 10 songs in a row, no repeat, no gap over 3
  seconds, then a queued song cuts in at once.
- [ ] Final review of the whole branch by a fresh reviewer (Sonnet). Fix what it proves. Commit.

## Not in this plan

- The private source's own module: Latin names, popular songs, its limit and "too busy". Its notes are with that module. It is
  built after Task 2, tried locally, and installed by the owner after the release.
- Reading ListenBrainz's own terms page, and the 30 minutes by hand in a real call: before release, with the owner.
- PR, version number and deploy: the owner's call.
