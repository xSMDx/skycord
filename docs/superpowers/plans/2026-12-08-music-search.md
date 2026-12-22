# Music Search (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search a large catalogue from a music channel, from Your music and with `/play`, `/search`, `/pick`: your own library first, then the private music db where the instance has it; play results in channels and on your own; save them, and heart the playing song.

**Architecture:** The public repo holds only a provider seam. The music service loads an optional provider module at start (`MUSIC_PROVIDER_MODULE`) and exposes it over its existing secret-protected HTTP; without the module every the private music db route answers "unavailable" and the rest of music works unchanged. The API never holds a provider credential: it searches, looks up, plays and streams through the service, caches results, rate-limits searches, and stores saved songs as references. The provider module itself is built from a separate, private plan.

**Tech Stack:** Node `http` music service (TypeScript, vitest), Express + Socket.IO + Mongoose (MongoDB 4.4 standalone), Vue 3 + TypeScript client, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-music-bot-design.md` (sections "Sources, per instance", "Private music db (phase 1)" as far as the public copy keeps it, "Search", "Save the playing song", "Contracts", "Motion", "States to cover"). Run after `2026-12-08-music-shared-controls.md`: Task 8 adds the heart and search to that plan's `MusicChannelCard`.

## Global Constraints

- Everything in the shared-controls plan's Global Constraints applies (branch, pathspec commits, Co-Authored-By line, local commits only, no private address or host location, no release number, CI env for server tests, `src/motion` only).
- **No provider internals in this repo.** No provider endpoint, header, credential, login step or stream address appears in public code, tests, comments or commit messages. The seam's names (`catalog`, `/catalog/search`, …) are fine.
- **Nothing a provider returns as an address leaves the music service.** No route, socket payload, log line or database field carries a stream address. Provider error messages are never logged or returned; the seam logs `catalog <op> failed` and the track id only.
- The client sends only a private music db `id`; the server fills title, artist and duration from its own caches or a lookup, never from client text.
- Limits (spec values): search cache 30 minutes by normalised query; lookups cached 24 hours by id; 20 searches a minute per member; 120 a minute per instance; one personal the private music db stream per member; `MUSIC_PERSONAL_STREAMS` default 20.
- Copy (exact): "Search the private music db or paste a link" · "Search your music or paste a link" · "In your music" · "Private music db" · "Nothing found for 'x'" · "The private music db isn't available on this server right now" · "Searching too fast, try again in a moment." · "Couldn't play Chera Rafti." · "That song isn't available." · "Liked songs".

## Review Focus

1. **A provider error whose message contains a secret** must not reach a response or a log. → Task 1 test `a provider error is answered without its message`.
2. **A client that sends its own title with a private music db id** must not get that title shown to the call. → Task 4 test `queueing a catalog id takes the title from the server`.
3. **Two quick taps on Save** must leave one reference, not two. → Task 5 test `saving the same song twice at once keeps one reference`.
4. **The private music db signed out mid-session**: search still returns your own songs and says the private music db is unavailable; nothing throws. → Task 3 test `catalog unavailable still returns library hits and the status`.
5. **The personal player prefetching the next song** must not cut the song being downloaded under the one-stream rule. → Task 6 test `a prefetch after the current download finished is allowed`.

---

### Task 0: Gate — the provider spike (private plan)

The private plan's spike runs against the private music db and records four answers in the private notes. This plan's tasks use a fake provider and do not wait for them, except where marked.

- [ ] **Step 1:** Confirm the private plan's spike recorded: gate 1 (artist id on a track), gate 2 (lookup by id), gate 3 (artist and playlist search), and whether a stream needs opaque per-track data to reopen later.
- [ ] **Step 2:** If gate 3 is no, skip Task 9. If gate 1 is no, `artistId` stays null everywhere (no code change). Gate 2 and the opaque data are handled by the seam's `data` field (Task 1) either way.

---

### Task 1: Provider seam in the music service

**Files:**
- Create: `music/src/provider.ts`
- Create: `music/__tests__/fixtures/fakeProvider.ts`
- Modify: `music/src/server.ts` (routes, `/play-track`, `/capabilities`), `music/src/index.ts` (load the provider from `MUSIC_PROVIDER_MODULE`, data directory `MUSIC_DATA_DIR`, default `/data`)
- `deploy/compose.music.yaml` stays unchanged (my call): self-hosters never have the module, so a data volume there would serve nobody; the hosted container gets its volume from the private plan's deploy notes.
- Test: `music/__tests__/provider.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ProviderStatus = 'ready' | 'unavailable'
  export interface ProviderTrack {
    id: string; title: string; artist: string; artistId: string | null
    album: string | null; durationSec: number | null; hasCover: boolean
    /** Opaque, at most 2 KB, kept server-side only; handed back to openStream. */
    data: string | null
  }
  export interface MusicProvider {
    name: 'catalog'
    status(): Promise<ProviderStatus>
    search(q: string, type: 'songs', limit: number): Promise<ProviderTrack[]>
    /** May return fewer than asked; an empty list when lookups are unsupported. */
    resolve(ids: string[]): Promise<ProviderTrack[]>
    /** `hint` lets the provider find the song again by name if its stored data has gone stale. */
    openStream(id: string, data: string | null, hint: { title: string; artist: string }): Promise<{ body: Readable; type: string; length: number | null } | null>
    openCover(id: string): Promise<{ body: Readable; type: string } | null>
  }
  /** The module's default export. */
  export type CreateProvider = (o: { dataDir: string; log: (m: string) => void }) => MusicProvider
  export const loadProvider: (modulePath: string | undefined, dataDir: string, log: (m: string) => void) => Promise<MusicProvider | null>
  ```
- Service routes (all behind `X-Music-Secret`):
  - `POST /catalog/search { q, limit }` → `{ ok: true, tracks: ProviderTrack[] }`
  - `POST /catalog/tracks { ids }` (at most 50) → `{ ok: true, tracks: ProviderTrack[] }`
  - `POST /catalog/stream { id, data, title, artist }` → audio bytes with the provider's content type, and `content-length` when the provider knows it
  - `GET /catalog/cover/:id` → image bytes, at most 512 KB (my pick)
  - `/play-track` accepts `{ room, channelId, catalog: { id, data, title, artist }, startSec }` in place of `trackId`
  - `/capabilities` → `{ ok: true, pause: true, catalog: ProviderStatus | 'absent' }`
  - No provider, or the provider throws: `404` / `502` with `{ ok: false, reason: 'catalog-unavailable' }`
  - A private music db song that cannot be opened ends through the `failed` end report the shared-controls plan added (Task 5 there).

- [ ] **Step 1: Write the failing tests:**
  - `without a provider, capabilities say absent and catalog routes answer catalog-unavailable`
  - `with the fake provider, search and tracks return its tracks`
  - `play-track with a catalog id plays the provider's stream` — the publisher's `play` receives the fake body.
  - `a provider error is answered without its message` — the fake throws `new Error('secret-xyz')`; neither the response body nor any `log` call contains `secret-xyz`.
  - `a song the provider cannot open ends as failed` — `onEnded` called with `failed: true`.
  - `a cover over 512 KB is cut off and answered 502`
  - `loadProvider returns null for no path, and logs instead of throwing for a broken module`
- [ ] **Step 2:** Run `npx vitest run music/__tests__/provider.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The private music db playback reuses `playNow` with a `reopen` that calls `openStream` again; a `null` stream follows the existing "nothing to play" path with `failed: true`.
- [ ] **Step 4:** Run `npx vitest run music/__tests__`, then `bash deploy/tests/cli.test.sh` (it reads the music compose file). Expected: PASS (new and existing).
- [ ] **Step 5:** Commit: `feat(music-service): optional provider seam`.

---

### Task 2: API client for the seam, and instance sources

**Files:**
- Modify: `server/utils/musicService.ts`
- Modify: `server/routes/music.ts` (`GET /music/sources`)
- Test: `server/__tests__/musicService.test.ts`

**Interfaces:**
- Produces:
  - `type CatalogStatus = 'ready' | 'unavailable' | 'absent'`
  - `catalogStatus(): CatalogStatus` — from the capabilities cache; refreshed when older than 60 s on read (my pick).
  - `catalogSearch(q: string, limit: number): Promise<ProviderTrack[] | null>` (null = unavailable)
  - `catalogTracks(ids: string[]): Promise<ProviderTrack[] | null>`
  - `catalogStream(t: { id: string; data: string | null; title: string; artist: string }, signal: AbortSignal): Promise<{ type: string; length: number | null; body: NodeJS.ReadableStream } | null>`
  - `catalogCover(id: string): Promise<{ type: string; body: Buffer } | null>`
  - `musicPlayCatalog(room: string, channelId: string, t: { id: string; data: string | null; title: string; artist: string }, startSec = 0): Promise<boolean>`
  - `ProviderTrack` mirrored as a type in this file (the API does not import from `music/`).
  - `GET /music/sources` → `{ sources: ('library' | 'catalog')[]; import: []; catalog: CatalogStatus }` — `catalog` is listed in `sources` unless the status is `'absent'`. (My call: a route of its own, because the instance profile is built once at start and this status changes with the service.)

- [ ] **Step 1: Write the failing tests:** `reads the catalog status from capabilities and treats a missing field as absent`; `GET /music/sources lists catalog only when the service has a provider`.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicService.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with the file's existing `fetch` + secret helper.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): API side of the provider seam`.

---

### Task 3: Search endpoint, cache, limits and cover proxy

**Files:**
- Create: `server/utils/musicSearch.ts`
- Create: `server/controllers/musicSearchController.ts`
- Modify: `server/routes/music.ts`
- Test: `server/__tests__/musicSearch.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `type Hit = { source: 'library' | 'catalog'; id: string; title: string | null; artist: string | null; durationSec: number | null; cover: string | null; coverPath: string | null }` — a library hit carries today's inline `cover` and `coverPath: null`; a private music db hit carries `cover: null` and `coverPath: '/music/cover/catalog/<id>'` when `hasCover`.
  - `normaliseQuery(q: string): string` — NFKC, lower case, trimmed, inner spaces collapsed.
  - `searchCatalog(q: string, userId: string): Promise<{ ok: true; tracks: ProviderTrack[] } | { ok: false; reason: 'rate-limited' | CatalogStatus }>` — cache hits do not count toward the limits (my call).
  - `lookupCatalog(ids: string[], userId: string): Promise<Map<string, ProviderTrack>>` — search cache first, then the 24-hour lookup cache, then `catalogTracks`. A call that has to reach the service counts as one search toward the same per-member and instance limits; over the limit the missing ids are simply absent. (Every route that takes a client id — queue, save, hit audio — goes through this, so ids cannot become a way around the search limits.)
  - `GET /music/search?q=&scope=all|library|catalog&type=songs` → `{ library: Hit[]; catalog: Hit[]; catalogStatus: CatalogStatus | 'rate-limited' }`, 20 per group, `q` 1–100 characters; over the limit the answer is still 200 with library hits (my call), so the client can keep showing them.
  - `GET /music/cover/catalog/:id` — id must match `/^[A-Za-z0-9_-]{1,64}$/` (my pick; the spike may widen it) **and** be in the search or lookup cache (an id the server has handed out), else 404; `cache-control: private, max-age=86400`; in-memory LRU of 100 covers.

- [ ] **Step 1: Write the failing tests:**
  - `library hits come first and catalog hits follow`
  - `scope=library never calls the music service`
  - `a repeated query within 30 minutes is served from the cache` — `catalogSearch` called once for `"Chera  Rafti"` and `"chera rafti"`.
  - `the 21st search in a minute is rate-limited but library hits still return`
  - `the instance limit applies across members` — 121st distinct query from 7 members → `rate-limited`.
  - `catalog unavailable still returns library hits and the status`
  - `hits never carry an address or opaque data` — `JSON.stringify(body)` has no `http`, no `data` key.
  - `cover answers 404 for a malformed id and for an id never handed out`
  - `lookups that miss the cache count toward the search limits` — 20 searches, then a lookup of an unseen id returns no entry and does not call the service.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicSearch.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Limits are sliding one-minute windows in memory (single API process, as `musicRate` today).
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): combined search with cache, limits and cover proxy`.

---

### Task 4: The private music db songs in music channels

**Files:**
- Modify: `server/sockets/musicState.ts` (`Source`, entry view)
- Modify: `server/sockets/chatSocket.ts` (`resolveSource`, `playFrom`, `musicTrackEnded`)
- Test: `server/__tests__/musicSockets.test.ts`, `server/__tests__/musicState.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3 (`lookupCatalog`, `musicPlayCatalog`).
- Produces:
  - `Source` gains `{ kind: 'catalog'; id: string; title: string; artist: string; durationSec: number | null; hasCover: boolean; data: string | null }`. The client sends `{ kind: 'catalog', id }`; anything else it sends is ignored.
  - (Resolving a saved library track whose `store.kind === 'catalog'` to this source moved to Task 5, where that store kind is introduced.)
  - `MusicEntryView.kind` gains `'catalog'`; entries (and `now`) gain `coverPath: string | null` and `ref: string | null` — the private music db id for `catalog`, the library track id for `library`, null for `link` (its address is already in `now.url`). The heart (Task 8) keys on `ref`. `data` never appears in a view.
  - A failed the private music db song uses the shared-controls plan's failed end, so the call hears "Couldn't play <title>." and the channel moves on.

- [ ] **Step 1: Write the failing tests:**
  - `queueing a catalog id takes the title from the server` — client sends `{ kind: 'catalog', id: 'm1', title: 'x' }`; the view shows the fake lookup's title.
  - `an unknown catalog id is refused` — reason `"That song isn't available."`.
  - `catalog unavailable refuses with the plain note` — reason `"The private music db isn't available on this server right now."`.
  - `a failed catalog song tells the call and moves on`
  - `entries carry their ref: the catalog id, the library track id, or null for a link`
  - `the view never carries opaque data or an address` (musicState test on `view()`).
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicSockets.test.ts server/__tests__/musicState.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement; `playFrom`'s exhaustive switch gains `case 'catalog'`.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): catalog songs in music channels`.

---

### Task 5: Saved references, the heart and Liked songs (server)

**Files:**
- Modify: `server/models/Track.ts`
- Modify: `server/controllers/musicLibraryController.ts` (`card`, `deleteTrack`, new handlers)
- Modify: `server/routes/music.ts`
- Modify: `server/routes/internalMusic.ts` (~L99: a reference has no stored file, so the internal audio route answers 404 for it; channels play references through the provider, Task 4)
- Test: `server/__tests__/musicReferences.test.ts`
- Modify: `server/sockets/chatSocket.ts` (`resolveSource`), test in `server/__tests__/musicSockets.test.ts`
- The four places that read `Track.store` today are `deleteTrack`, `streamTrack`, `internalMusic.ts` ~L99 and `resolveSource` (`chatSocket.ts` ~L135); each branches on `store.kind` after this task. `streamTrack` and the internal audio route answer 404 for a reference (it is never opened as a stored file); Task 6 replaces that `streamTrack` branch with the provider stream. `resolveSource` turns a library track whose `store.kind === 'catalog'` into the catalog `Source` from Task 4 (id, title, artist, duration and `data` from the stored reference), so saved songs play through the provider.

**Interfaces:**
- Produces:
  - `Track.source` enum adds `'catalog'`; `store` becomes `{ kind: 'gridfs'; id: ObjectId } | { kind: 'catalog'; id: string; data?: string }`; new `artistId?: string`, `likedAt?: Date`. References have `bytes: 0`, `scan: 'skipped'`.
  - Index: partial unique `{ ownerId: 1, 'store.id': 1 }` where `store.kind: 'catalog'`.
  - `POST /music/tracks/catalog { id, like?: boolean }` → `{ track: TrackCard }`; one atomic `findOneAndUpdate(..., { upsert: true })`; counts toward `tracksPerMember`; unknown id → 404 `"That song isn't available."`.
  - `PATCH /music/tracks/:trackId { liked: boolean }` → `{ track: TrackCard }` (my call: the spec's table lacks it, and the heart on your own song needs it).
  - `TrackCard` gains `likedAt: string | null` and `coverPath: string | null`; `store.data` never leaves the server.

- [ ] **Step 1: Write the failing tests:** `saving the same song twice at once keeps one reference` (two parallel POSTs → one document); `a reference costs no bytes and counts as a track`; `a reference past tracksPerMember is refused with today's limit text`; `liking and unliking sets and clears likedAt`; `deleting a reference opens no stored file`; `an unknown id is refused`; `the track card never carries opaque data`; `a saved catalog song from the library plays through the provider` (musicSockets); `streaming a reference answers 404 until Task 6`. Database changes only add: existing stored-file tracks must load, list and play unchanged (a test reads one written the old way).
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicReferences.test.ts server/__tests__/musicLibrary.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement. Run the `mongoose-model-reviewer` agent on `Track.ts` and the upsert; fix what it reports.
- [ ] **Step 4:** Run both files. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): saved catalog songs, likes`.

---

### Task 6: Playing the private music db songs on your own

**Files:**
- Create: `server/utils/personalStreams.ts`
- Modify: `server/utils/musicLimits.ts` (`personalStreams` from `MUSIC_PERSONAL_STREAMS`, default 20)
- Modify: `server/controllers/musicLibraryController.ts` (`streamTrack` branches on `store.kind`; new `streamCatalogHit`)
- Modify: `server/routes/music.ts` (`GET /music/catalog/:id/audio` for an unsaved hit)
- Test: `server/__tests__/personalStreams.test.ts`

**Interfaces:**
- Produces:
  - `class PersonalStreams { constructor(cap: number); open(userId: string): { signal: AbortSignal; done: () => void } | null }` — a second `open` for the same member aborts the first; `null` at the instance cap.
  - Both audio routes: no slot → 503 `"Too many people are playing private music db songs on their own right now. Try again soon."`; otherwise pipe `catalogStream` with only `content-type`, and `content-length` when the service sent one; client disconnect → `done()`. When the slot is aborted (the member opened another), the response is destroyed rather than ended, so the player's `fetch` fails and a cut-off song is never cached as a whole one.
  - The personal player downloads a song whole before it plays (`useMusicPlayer.ts` `urlFor`), so seeking works without range support; no range pass-through is built.

- [ ] **Step 1: Write the failing tests:** `a second stream for the same member ends the first`; `an aborted stream destroys the response instead of ending it`; `a prefetch after the current download finished is allowed` (first `done()` called, then a second `open` succeeds without aborting anything live); `the 21st member gets 503`; `streaming an unsaved hit looks it up and refuses an unknown id`.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/personalStreams.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it plus `server/__tests__/musicLimits.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): catalog in the personal player`.

---

### Task 7: Client data and commands

**Files:**
- Modify: `src/composables/useApi.ts` (`searchMusic`, `saveCatalog`, `likeTrack`, `musicSources`; `Hit` and `TrackCard` types)
- Modify: `src/composables/useMusicLibrary.ts` (`LibTrack.source` adds `'catalog'`, `likedAt`, `coverPath`, optional `hit: true` for an unsaved search hit; `trackAudioUrl(id, o?: { hit?: boolean })` → `/music/catalog/<id>/audio` for a hit; a `likedTracks` computed; `hitToLibTrack(h: Hit): LibTrack`; `classifyInput(text: string): { kind: 'link'; url: string } | { kind: 'query'; q: string }`)
- Modify: `src/composables/useMusicPlayer.ts` (`urlFor` passes `{ hit: t.hit }` to `trackAudioUrl`)
- Modify: `src/composables/musicCommands.ts` (`/play` searches; new `/search`, `/pick`, `/picknext`)
- Create: `src/composables/useAuthedImage.ts` (covers through the same bearer fetch as audio, object URLs cached per path — my call, since `<img>` cannot send the header)
- Test: `src/composables/__tests__/musicCommands.test.ts`, `src/composables/__tests__/musicSearchClient.test.ts`

**Interfaces:**
- Produces:
  - `searchMusic(q: string, o?: { scope?: 'all' | 'library' | 'catalog'; type?: 'songs' }): Promise<{ library: Hit[]; catalog: Hit[]; catalogStatus: string }>`
  - `saveCatalog(id: string, like?: boolean): Promise<LibTrack>`; `likeTrack(id: string, liked: boolean): Promise<LibTrack>`
  - `musicSources: Ref<{ sources: string[]; import: string[]; catalog: string } | null>`, loaded once when music first opens.
  - `CommandWorld` gains `search: (q: string) => Promise<{ library: Hit[]; catalog: Hit[] }>` and `act.queueAt: (channelId: string, src: Source, at: 'end' | 'next' | 'now') => void`.
  - `MUSIC_COMMANDS` gains `search` (`/search <words>`, "Find songs to play"), `pick` (`/pick <n>`, "Play a song from your last search") and `picknext` (`/picknext <n>`, "Play a song from your last search next").
  - `/play <words>`: the top hit, library first, then the private music db; routed as today (tuned → queue; in a call → new channel; no call → personal player, with a private music db hit passed as `hitToLibTrack(hit)`). `/play <link>` keeps today's link path and never searches.
  - `/search <words>` replies `Results for 'chera':` then up to 10 lines `1. Chera Rafti · Homayoun Shajarian · 4:12`; the list is kept 30 minutes in memory.
  - `/pick` without a search: `Search first: /search <words>.`; out of range: `Pick a number from 1 to 7.`

- [ ] **Step 1: Write the failing tests** with the exact strings above, plus `/play falls back to the private music db when the library has nothing`, `/play with no call plays a private music db hit on your own through its hit audio address`, `/picknext queues next when tuned`, and `classifyInput treats a pasted link as a link and never as a query`.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/musicCommands.test.ts src/composables/__tests__/musicSearchClient.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them plus `src/composables/__tests__/musicClient.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): search in the client and commands`.

---

### Task 8: Search UI (screens C, F, L, M) and the heart

**Files:**
- Create: `src/components/music/MusicSearch.vue`
- Modify: `src/components/music/MusicChannelCard.vue` (search mode, heart), `src/components/music/MusicModal.vue` (search at the top of the library rail, "Liked songs" rail item), `src/components/voice/phone/PhoneMusicSheet.vue`, `src/components/settings/server/MusicPage.vue` (the sources note lists `musicSources` and adds "The private music db isn't available on this server right now" when its status is `unavailable`)
- Test: `src/components/music/__tests__/musicSearchSource.test.ts`, `src/components/music/__tests__/musicHeartSource.test.ts`

**Interfaces:**
- Consumes: Task 7.
- Produces: `<MusicSearch :mode="'channel' | 'library'" :channel-id="id | null" @close />`.
- Behaviour:
  - Placeholder: "Search the private music db or paste a link" when `catalog` is in `musicSources.sources`, else "Search your music or paste a link". Debounce 250 ms (my pick).
  - Groups "In your music" then "Private music db"; row actions Play now / Play next / Add / Save; on hover only Play next and Add show, the rest sit in the row menu. In Your music with no channel tuned, Add reads "Play" (in a call: new channel; no call: personal player).
  - States: "Nothing found for 'x'"; "The private music db isn't available on this server right now" when the status is not `ready`; "Searching too fast, try again in a moment." when `rate-limited`; loading uses the existing skeleton sheen.
  - Source chips (frame M): "All" plus one chip per non-library source (`catalog` → "Private music db"); hidden when there is none.
  - Typing goes through `classifyInput`: a link is queued as a link (today's path) and never sent to search.
  - Heart on the card, keyed on `now.ref`: `catalog` → `saveCatalog(ref, true)`; `link` → today's import of `now.url`, then `likeTrack`; a `library` song with `addedBy === me` → `likeTrack(ref, true)`; another member's upload → no heart.
- Motion (spec rows): results swap with the quick-switcher recipe (400ms in / 200ms out, blur 4px → 0, no travel, no stagger); rows use `useSharedHighlight`; the heart fills at once with the icon-button particle recipe (6 particles, 30px, 0.8s, its timing taken into a `src/motion` constant if it is a literal today).

- [ ] **Step 1: Write the failing source tests** asserting the copy, the groups, `searchMusic` usage, `classifyInput` before any search call, the quick-switcher constants, `useSharedHighlight`, chips rendered from `musicSources`, no `glideHeight`/`transition: height`, and the four heart branches keyed on `now.ref`.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Implement against Figma frames C, F, L and M. Run `applying-motion-taste`'s pre-flight on the result.
- [ ] **Step 4:** Run both plus `npx vitest run src/components/music src/motion`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): search and save in channels, Your music and the phone`.

---

### Task 9 (only if gate 3 is yes): Artists and Playlists, and whole-list links

**Files:** `music/src/provider.ts`, `music/src/server.ts`, `server/utils/musicSearch.ts`, `server/controllers/musicSearchController.ts`, `src/components/music/MusicSearch.vue`; tests in the same files as Tasks 1, 3 and 8.

**Interfaces:**
- `MusicProvider.search` type widens to `'songs' | 'artists' | 'playlists'`; new `list(kind: 'artist' | 'album' | 'playlist', id: string): Promise<ProviderTrack[]>` and `parseLink(url: string): { kind: 'artist' | 'album' | 'playlist'; id: string } | null`.
- `GET /music/search` accepts `type=artists|playlists`; result rows open their list.
- Pasting a provider link adds the whole list, capped by songs per person; the overflow reports the existing per-person text.

- [ ] **Step 1:** Tests: `artist search returns artists`, `a playlist link adds its songs up to the per-person limit`, `type=artists answers 400 when the provider lacks it`.
- [ ] **Step 2:** Run; expected FAIL. **Step 3:** Implement; Artists and Playlists tabs in frame F through `AnimatedTabs`. **Step 4:** Run; expected PASS.
- [ ] **Step 5:** Commit: `feat(music): artist and playlist search`.

---

### Task 10: Whole-feature check

- [ ] **Step 1:** Run the full suite in the background (`npm test`, ~20 min) and `npx vitest run music/__tests__`. Expected: PASS except the known non-regressions in the local-dev notes.
- [ ] **Step 2:** Run `npx vue-tsc --noEmit` and `npm run lint`. Expected: no new errors.
- [ ] **Step 3:** Run the `socket-event-auditor` agent on the music events.
- [ ] **Step 4:** Headless browser check on a local stack with the music service started under `tsx` and `MUSIC_PROVIDER_MODULE` pointing at `music/__tests__/fixtures/fakeProvider.ts`: screens C, F, L, M and the heart; then once with no provider, confirming the placeholder and that no the private music db group or chip shows. Save screenshots to `H:\projects\skycord-music-bot-design\shots\built\`.
- [ ] **Step 5:** Commit any test-only fixes from this task.
