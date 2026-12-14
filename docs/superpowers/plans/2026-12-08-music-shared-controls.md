# Music Shared Controls (phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Music channels become shared and fair: play next, reorder, remove and clear, channel shuffle and loop, vote-skip, take turns, a control rule with a Manage music override, now-playing notices, channel history and Server Settings → Music.

**Architecture:** The rules are pure functions (`musicRules.ts`) that the in-memory state machine (`MusicRooms`) and the socket handlers both call. `MusicRooms` gains per-channel modes, pins, votes and a single `setNow` transition that every song change goes through. Settings and the Manage music bit are read per event through small cached helpers. The client gets one shared channel card (flyout and phone) built on the existing `src/motion` helpers.

**Tech Stack:** Express + Socket.IO + Mongoose (MongoDB 4.4 standalone, no transactions), Vue 3 `<script setup>` + TypeScript, vitest (node environment; components are tested by reading their source, as the existing `*Source.test.ts` files do).

**Spec:** `docs/superpowers/specs/2026-12-07-music-bot-design.md` (sections "Shared channel controls", "Server Settings → Music", "Contracts", "Motion", "States to cover"). Phase 1 (the private music db search) has its own plan, `2026-12-08-music-search.md`, which runs after this one.

## Global Constraints

- Branch `music-bot`, worktree `H:\projects\sykord-wt\music-bot`. Commit with pathspecs only (`git commit -- <paths>`); never `git add -A`, never bare `git stash`. End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The owner's "go" to build covers local commits on `music-bot`. Never push, merge, tag or deploy without asking.
- Never write the private instance address, or where the hosted server runs, into any file.
- No changelog or landing version: the release has no number yet.
- Defaults: `autoplay: true`, `takeTurns: true`, `perPerson: 10` (range 1–50, never above `MUSIC_QUEUE_PER_CHANNEL`), `control: 'listeners'`, `voteSkip: true`.
- Votes: `n ≤ 2` listeners → instant; `n ≥ 3` → `ceil(n / 2)` (3 → 2, 4 → 2, 5 → 3). A vote lasts while its voter has control; votes reset on every song change.
- Manage music = `1n << 31n`, label "Manage music", under Voice after Move Members, copy: "Close any music channel, change or clear any queue, and skip without a vote, even when not listening."
- History: last `50` per server voice channel; links are recorded without their URL.
- `music:error` keeps today's shape, `{ reason, channelId? }` with plain-language text (`chatSocket.ts` ~L2206, shown as-is by the client). The spec's reason names map to text: `not-listening` → "Only people listening can change this channel."; `per-person-limit` → "You have 10 songs waiting in Chill." (my call: the codebase sends text, not codes).
- `music:state` field names follow the spec's contract: `shuffle`, `loop`, `fairOrder`, `control`, `vote`; entries `pinned`. (`autoplay`, `autoplaySeed`, `auto` arrive in phase 4; `coverPath` and `kind: 'catalog'` in phase 1.)
- Slash commands are unchanged: `/shuffle` and `/loop` keep acting on your own queue; `/skip` in a channel goes through the vote rule on the server (my call).
- Copy (exact): "Taking turns: Nima, Sam, Bea" · "Nima wants to skip · 1 more vote" · "Skip too" · "Plays when the skip passes" · "Now playing in Chill" · "Skipped by vote · 2 of 4" · "You have 10 songs waiting in Chill." · "Join" · "Listening".
- Motion: only `src/motion` palette names and helpers; no new height/width glides (the glide allow list stays closed); every duration from a token or a `src/motion` constant (`durationTokens.test.ts`).
- Server tests need the CI env (`MONGO_URI`/`TEST_MONGO_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`); see the Skycord local-dev notes. Browser checks run headless or in the app's browser pane only.

## Review Focus

1. **A vote cast for a song that already changed** (two people press Skip as a vote passes) must not count toward the next song. → Task 3 test `ignores a vote for a song that already changed`.
2. **Songs per person lowered below what someone already queued** keeps their songs and refuses only new ones. → Task 2 test `a lower limit keeps queued songs and refuses new ones`.
3. **Loop on a song that cannot play** (a dead link, a removed file) must move on, not refetch forever: the service reports an unplayable song as "ended". → Task 2 test `a failed end never replays or requeues`, Task 5 test `a link that cannot be fetched ends as failed and the call is told`.
4. **A server setting changed mid-call** (control widened or narrowed) reaches the room within one broadcast, and still holds ten minutes later at a natural end. → Task 5 test `changing music settings re-broadcasts that server's rooms`, Task 4 test `a saved setting still applies long after it was loaded`.
5. **A drag or remove naming an entry that just played** gets a clear refusal, not a moved wrong song. → Task 2 test `move and remove refuse an entry that is gone`.

---

### Task 0: Commit the public copy of the spec

**Files:**
- Modify: `docs/superpowers/specs/2026-12-07-music-bot-design.md`
- Copy (outside the repo): the current full spec to `H:\projects\skycord-music-bot-design\spec-full-2026-12-07.md`

- [ ] **Step 1:** Copy the full spec to the private folder unchanged.
- [ ] **Step 2:** In the repo copy, apply the "Spec split checklist" in `H:\projects\skycord-music-bot-design\PRIVATE-NOTES.md`. Replace each removed block with one line: "Details are kept in the private design folder."
- [ ] **Step 3:** Run the checklist's verification command. Expected: every remaining hit is listed with its reason.
- [ ] **Step 4:** Show the owner the diff between the full and the public copy and wait for their yes. The repo is public, so this step is theirs.
- [ ] **Step 5:** Commit `docs/superpowers/specs/2026-12-07-music-bot-design.md` and both plan files: `docs: music bot design (public copy) and plans`.

---

### Task 1: Pure music rules

**Files:**
- Create: `server/sockets/musicRules.ts`
- Test: `server/__tests__/musicRules.test.ts`

**Interfaces:**
- Produces:
  - `type LoopMode = 'off' | 'song' | 'queue'`
  - `interface MusicSettings { autoplay: boolean; takeTurns: boolean; perPerson: number; control: 'listeners' | 'call'; voteSkip: boolean }`
  - `DEFAULT_MUSIC_SETTINGS: MusicSettings` — the Global Constraints defaults.
  - `votesNeeded(listeners: number): number` — `0` means instant.
  - `orderUpNext<T extends { entryId: string; addedBy: string; addedAt: number; pinned: boolean }>(queue: T[], lastPlayed: ReadonlyMap<string, number>): T[]`
  - `canControl(i: { control: 'listeners' | 'call'; listening: boolean; manageMusic: boolean }): boolean` (the caller is already known to be in the call)
  - `decideSkip(i: { listeners: number; voteSkip: boolean; bypass: boolean }): 'now' | 'vote'`
  - `nextLoop(mode: LoopMode): LoopMode` — off → song → queue → off.

- [ ] **Step 1: Write the failing tests**

```ts
it('needs no vote below three listeners, then half rounded up', () => {
  expect([1, 2, 3, 4, 5, 6].map(votesNeeded)).toEqual([0, 0, 2, 2, 3, 3])
})
it('takes turns: whoever played longest ago first, newcomers before anyone who played', () => {
  const q = [e('a1', 'sam', 1), e('a2', 'sam', 2), e('b1', 'nima', 3), e('c1', 'bea', 4)]
  expect(orderUpNext(q, new Map([['sam', 100]])).map(x => x.entryId)).toEqual(['b1', 'c1', 'a1', 'a2'])
})
it('keeps pinned entries in their slots', () => {
  const q = [e('p', 'sam', 9, true), e('a1', 'sam', 1), e('b1', 'nima', 2)]
  expect(orderUpNext(q, new Map()).map(x => x.entryId)).toEqual(['p', 'a1', 'b1'])
})
it('breaks ties between people who never played by who added first', () => {
  const q = [e('b1', 'nima', 5), e('a1', 'sam', 1), e('b2', 'nima', 6)]
  expect(orderUpNext(q, new Map()).map(x => x.entryId)).toEqual(['a1', 'b1', 'b2'])
})
it('control: listeners mode needs listening, call mode does not, Manage music always', () => {
  expect(canControl({ control: 'listeners', listening: false, manageMusic: false })).toBe(false)
  expect(canControl({ control: 'call', listening: false, manageMusic: false })).toBe(true)
  expect(canControl({ control: 'listeners', listening: false, manageMusic: true })).toBe(true)
})
it('skip: instant with bypass, with vote-skip off, or under three listeners', () => {
  expect(decideSkip({ listeners: 4, voteSkip: true, bypass: false })).toBe('vote')
  expect(decideSkip({ listeners: 4, voteSkip: true, bypass: true })).toBe('now')
  expect(decideSkip({ listeners: 4, voteSkip: false, bypass: false })).toBe('now')
  expect(decideSkip({ listeners: 2, voteSkip: true, bypass: false })).toBe('now')
})
it('cycles loop modes', () => {
  expect(['off', 'song', 'queue'].map(m => nextLoop(m as LoopMode))).toEqual(['song', 'queue', 'off'])
})
```

(`e(id, by, at, pinned = false)` builds `{ entryId: id, addedBy: by, addedAt: at, pinned }`.)

- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicRules.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `musicRules.ts`. `orderUpNext`: pinned entries keep their current indices; the rest are grouped by `addedBy` in `addedAt` order; groups are ordered by `lastPlayed` ascending (absent = `-Infinity`), ties by the group's earliest `addedAt`; fill the free slots round-robin across that fixed group order.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): pure rules for turns, votes and control`.

---

### Task 2: Queue editing, pins, turns and playback modes in MusicRooms

**Files:**
- Modify: `server/sockets/musicState.ts`
- Test: `server/__tests__/musicState.test.ts` (new `describe` blocks)

**Interfaces:**
- Consumes: Task 1's `orderUpNext`, `LoopMode`, `MusicSettings`.
- Produces:
  - `Track` gains `pinned: boolean`. `MusicChannel` gains `shuffle: boolean`, `loop: LoopMode`, `votes: Set<string>`, `lastPlayed: Map<string, number>`.
  - Constructor gains a 5th parameter `opts: { random?: () => number; settings?: (room: string) => MusicSettings; onStarted?: (room: string, channelId: string, t: Track) => void } = {}`; settings default to `DEFAULT_MUSIC_SETTINGS` (exported from `musicRules.ts`).
  - `queue(room, channelId, source, by, at: 'end' | 'next' = 'end'): Check`
  - `move(room, channelId, entryId: string, toIndex: number): Check` (clamps `toIndex`, pins the entry)
  - `remove(room, channelId, entryId: string): Check & { addedBy?: string }`
  - `clear(room, channelId): Check`
  - `setShuffle(room, channelId, on: boolean): Check`, `setLoop(room, channelId, mode: unknown): Check`
  - `ended(room, channelId, opts: { failed?: boolean } = {}): Check & { now?: Track | null }` — the service's end report; `musicTrackEnded` switches from `skip` to this. A failed end never replays (loop song) or requeues (loop queue); it advances.
  - `type ChangeWhy = 'start' | 'end' | 'failed' | 'skip' | 'vote' | 'play' | 'previous'`; `MusicChannelView` gains `lastChange: { why: ChangeWhy; votes: number; listeners: number } | null` (`votes`/`listeners` are filled only for `'vote'`, else 0), set by every song change.
  - `MusicChannelView` gains `createdBy: string` (for Close), `shuffle: boolean`, `loop: LoopMode`, `fairOrder: boolean` (the server's Take turns setting), `control: 'listeners' | 'call'`, `vote: { voters: string[]; needed: number } | null`; `MusicEntryView` gains `pinned: boolean`.
  - The per-person limit is `min(settings(room).perPerson, caps.queuePerChannel)`, checked **after** today's queue-full check, so a full queue keeps today's text.
  - Existing tests: `make()` passes `settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false })` so today's order assertions keep plain add order; new blocks pass their own settings.

- [ ] **Step 1: Write the failing tests** (names and the assertions that pin them):
  - `play next stacks at the front, pinned, in the order made` — queue `x`, `y` with `at: 'next'` → view queue ids start `[x, y]`, both `pinned: true`.
  - `takes turns as songs are added` — sam adds 2, nima adds 1 while sam's song plays → view order `[nima, sam]`; with `settings` `takeTurns: false` → plain add order.
  - `move pins the entry at the exact slot and clamps past the end` — move to `99` lands last, `pinned: true`.
  - `move and remove refuse an entry that is gone` — reason `'That song is not in the queue any more.'`.
  - `clear empties up next but not the playing song`.
  - `refuses past songs per person` — `perPerson: 2`, third add by the same person → reason `'You have 2 songs waiting in Chill.'`.
  - `a lower limit keeps queued songs and refuses new ones` — 3 queued, limit becomes 2: queue length stays 3, the next add is refused.
  - `loop song replays on a natural end but skip moves on` — `ended()` keeps the same `entryId` and resets `elapsedMs` to 0; `skip()` advances.
  - `loop queue returns a finished song to its adder's turn` — after `ended()`, the finished song is back in the queue (new `entryId`, same `addedBy`).
  - `loop queue with one song replays it` — single song, `loop: 'queue'`, `ended()` → a song with the same title plays, queue empty.
  - `shuffle plays a random unpinned song but pins still go first` — with `random: () => 0.99` and queue `[p(pinned), a, b, c]`, `skip()` plays `p`; next `skip()` plays `c`.
  - `shuffle suspends turns and they resume when it is off` — with shuffle on, adds are not reordered by turn and the view's `fairOrder` stays true; turning shuffle off reorders Up next by turn again.
  - `a failed end never replays or requeues` — `loop: 'song'`, `ended({ failed: true })` → the next song plays; `loop: 'queue'` → the failed song is not back in the queue; `lastChange.why === 'failed'`.
  - `every song change resets votes and records the adder's turn` — set a vote, `skip()` → view `vote` is `null`, `lastChange.why === 'skip'`; `onStarted` was called with the new track; a natural `ended()` gives `'end'`.
  - `setLoop refuses an unknown mode` — reason `'That is not a loop setting.'`.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicState.test.ts`. Expected: the new tests FAIL; the existing ones still pass.
- [ ] **Step 3:** Implement. Route every song change (`create`, `skip`, `ended`, `previous`, `playNow`, queue-into-silence) through one private `setNow(room, channel, track | null, why: ChangeWhy, tally?: { votes: number; listeners: number })` that sets `now`, `startedAt` and `lastChange`, unpauses, clears `votes`, stamps `lastPlayed.set(track.addedBy, now)` and calls `onStarted`. Re-run `orderUpNext` after every queue change when `takeTurns` is on. Shuffle picks among unpinned entries with `random()` only when no pinned entry is waiting.
- [ ] **Step 4:** Run the file. Expected: PASS (old and new).
- [ ] **Step 5:** Commit: `feat(music): shared queue editing, turns, shuffle and loop`.

---

### Task 3: Votes in MusicRooms

**Files:**
- Modify: `server/sockets/musicState.ts`
- Test: `server/__tests__/musicState.test.ts`

**Interfaces:**
- Consumes: Task 1 `votesNeeded`; Task 2 `votes`, `setNow`.
- Produces:
  - `vote(room, channelId, userId: string, entryId?: string): Check & { voted?: boolean; passed?: boolean; now?: Track | null }` — toggles the vote; when `votes.size >= votesNeeded(listeners)` it skips through `setNow(..., 'vote', { votes, listeners })` and returns `passed: true` with the new `now`. `settleVotes` passing a vote does the same.
  - `pinNext(room, channelId, entryId: string): Check` — moves a queued entry to the front, pinned (Play now under a vote).
  - `pinPrevious(room, channelId): Check` — puts the last history song at the front, pinned (Previous under a vote).
  - `settleVotes(room, eligible: (channelId: string, userId: string) => boolean): { channelId: string; now: Track | null }[]` — drops votes from voters who lost control and skips every channel whose remaining votes reach `max(1, votesNeeded(n))`.

- [ ] **Step 1: Write the failing tests:**
  - `a vote with four listening waits for a second vote` — first vote → `passed: false`, view `vote` = `{ voters: ['ana'], needed: 2 }`; second voter → `passed: true`, `lastChange` = `{ why: 'vote', votes: 2, listeners: 4 }`.
  - `voting again withdraws the vote` — view `vote` back to `null`.
  - `ignores a vote for a song that already changed` — `vote(..., staleEntryId)` → `{ ok: true, voted: false }` and no vote is stored.
  - `a voter who loses control loses their vote and the rest can pass` — 5 listening (`needed` 3); ana and ben vote; ben stops listening → `settleVotes` drops his vote, view `vote` = `{ voters: ['ana'], needed: 2 }`, no skip; two non-voters stop listening → 2 listening, `settleVotes` skips on ana's vote alone.
  - `pinNext and pinPrevious put the song first, pinned, without cutting the playing song`.
- [ ] **Step 2:** Run the file. Expected: new tests FAIL.
- [ ] **Step 3:** Implement on top of `setNow` (which already clears votes).
- [ ] **Step 4:** Run the file. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): vote to skip`.

---

### Task 4: Manage music permission and server music settings

**Files:**
- Modify: `server/permissions.ts` (bit, `PERMISSION_GROUPS` Voice list after `MoveMembers`)
- Modify: `src/composables/permissionMeta.ts` (`PermissionName`, meta entry with the copy above, no `soon` flag)
- Modify: `server/models/Server.ts` (`music` subdocument, all fields optional, `_id: false`)
- Create: `server/utils/musicSettings.ts`
- Create: `server/utils/musicAccess.ts`
- Modify: `server/controllers/serversController.ts` (`updateServer` accepts `music`; `shapeServer` adds `music`)
- Modify: `src/composables/useApi.ts` (`WireServer.music: MusicSettings`)
- Test: `server/__tests__/musicSettings.test.ts`; existing `src/composables/__tests__/permissionMeta.test.ts` must stay green

**Interfaces:**
- Consumes: Task 1 `MusicSettings`, `DEFAULT_MUSIC_SETTINGS`.
- Produces:
  - `parseMusicSettings(raw: unknown, current: MusicSettings, caps: { queuePerChannel: number }): { ok: true; value: MusicSettings } | { ok: false; reason: string }` — partial updates merge into `current`.
  - `loadMusicSettings(room: string): Promise<MusicSettings>` — `voice:<channelId>` reads that channel's server once and caches it per room with **no expiry**; `dm:`/`group:` return defaults.
  - `peekMusicSettings(room: string): MusicSettings` — the cached value, synchronous (feeds `MusicRooms` `opts.settings`); defaults only for a room never loaded.
  - `applyMusicSettings(serverId: string, value: MusicSettings): string[]` — writes the new value into every cached room of that server and returns those rooms (the PATCH calls it; no re-read).
  - `dropMusicSettings(room: string): void` — evicts on room close.
  - `hasManageMusic(room: string, userId: string): Promise<boolean>` — voice rooms: `loadAccess` + `channelBits` + `has(bits, 'ManageMusic')`; other rooms `false`.

- [ ] **Step 1: Write the failing tests:**
  - `defaults when a server has no music settings`.
  - `merges a partial update` — `{ perPerson: 5 }` keeps the other defaults.
  - `refuses out-of-range songs per person` — `0` and `51` → reason `'Songs per person must be between 1 and 50.'`; `40` with `queuePerChannel: 25` → stored as `25`.
  - `refuses an unknown control value` — reason `'Choose who can change a channel.'`.
  - `PATCH /servers/:sid with music needs Manage Server` — a member without it gets 403; the owner gets 200 and `body.server.music.perPerson === 5`.
  - `Manage music is bit 31 and Administrator implies it` — `PERMISSIONS.ManageMusic === 1n << 31n`; `has(ALL_PERMISSIONS, 'ManageMusic')`.
  - `hasManageMusic is false in DM and group calls`.
  - `a saved setting still applies long after it was loaded` — fake timers: load a room with `control: 'call'`, advance 10 minutes, `peekMusicSettings` still returns `'call'`.
  - `applying settings updates every cached room of that server and no other`.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicSettings.test.ts src/composables/__tests__/permissionMeta.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `updateServer` calls `parseMusicSettings`, saves with one `$set` on `music`, then calls `applyMusicSettings(serverId, value)`; Task 5 re-broadcasts the rooms it returns.
- [ ] **Step 4:** Run both files. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): Manage music permission and server music settings`.

---

### Task 5: Socket handlers: control, new events, votes

**Files:**
- Modify: `server/sockets/chatSocket.ts` (music block ~L2193–2345, `musicTrackEnded`, the `MusicRooms` construction ~L79)
- Modify: `server/controllers/serversController.ts` (`updateServer` calls `rebroadcastMusic` for each room `applyMusicSettings` returned)
- Modify: `music/src/server.ts` (`onEnded(room, channelId, failed?: boolean)`; every "nothing to play" path passes `true`), `music/src/index.ts` (posts `failed`), `server/routes/internalMusic.ts` (reads `failed`)
- Test: `server/__tests__/musicSockets.test.ts`, `music/__tests__/server.test.ts`, `server/__tests__/internalMusic.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces (wire contract, envelope `{ conversationId, kind, channelId }` as today):
  - `music:queue` adds `at?: 'end' | 'next' | 'now'`; `music:skip` adds optional `entryId`; new `music:move { entryId, toIndex }`, `music:remove { entryId }`, `music:clear`, `music:shuffle { on }`, `music:loop { mode }`.
  - New `music:error` reasons: `'Only people listening can change this channel.'`, plus Task 2's limit text.
  - Exported `rebroadcastMusic(room: string): void` (the existing `broadcastMusic`, exported for `updateServer`).
  - `musicTrackEnded(room, channelId, failed = false)` calls `ended(room, channelId, { failed })`; when `failed`, it emits `music:error` `{ reason, channelId }` to the call with `"Couldn't play <title>."`, or `"Couldn't play that link."` when the song has no title.

- [ ] **Step 1: Write the failing tests** (against the real socket server, as the file does today):
  - `a member in the call but not listening cannot skip` — `music:error` reason `'Only people listening can change this channel.'`.
  - `with control set to the call, a non-listener can skip`.
  - `Manage music skips without listening or voting`.
  - `with three listening, skip starts a vote; a second voter passes it`.
  - `the adder skips their own song alone, even without control`.
  - `play now under a vote pins the song next and counts as a vote`.
  - `anyone with control can remove any song and clear` (owner's choice).
  - `stopping listening removes your vote and can pass the rest` (via `music:listen` null → `settleVotes`).
  - `changing music settings re-broadcasts that server's rooms` — PATCH `music.control` → the room receives a fresh `music:state` whose channel `control` is `'call'`.
  - `the natural end follows loop song`.
  - `seek, pause and resume need control` — a non-listener gets the not-listening reason.
  - `close is allowed to the creator, to control and to Manage music, and refused otherwise`.
  - `a link that cannot be fetched ends as failed and the call is told` — music service test: `onEnded` gets `failed: true`; internal route test: `failed` reaches `musicTrackEnded`; socket test: the call receives `"Couldn't play that link."` and the next song starts even with loop song on.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicSockets.test.ts server/__tests__/internalMusic.test.ts` and `cd music && npx vitest run __tests__/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement. One helper in the music block: `musicRights(room, channelId, userId): Promise<{ control: boolean; manage: boolean; settings: MusicSettings }>`. Every changing handler checks `control` (remove and skip also pass for the adder). Skip, Play now (`play-now`, `queue at 'now'`) and Previous (before 3 s) call `decideSkip` with `bypass = manage || isAdderOfNow`; on `'vote'` they use `pinNext` / `pinPrevious` / queue-pinned plus `vote`. `listen`, `forget` and call-leave paths call `settleVotes` with `eligible = (cid, uid) => canControl(...)` and start whatever it returns. Construct `MusicRooms` with `settings: peekMusicSettings`, `onStarted: recordPlayed` (Task 6; until it lands pass a no-op), and an `onClosed` that also calls `dropMusicSettings(room)`. `musicRights` awaits `loadMusicSettings(room)` (cached after the first call), so every room that has had a music event has its settings cached before any natural end or broadcast reads them.
- [ ] **Step 4:** Run the file, then `npx vitest run server/__tests__/musicState.test.ts server/__tests__/internalMusic.test.ts`. Expected: PASS.
- [ ] **Step 5:** Run the `socket-event-auditor` agent on the music events; fix any client/server mismatch it reports in the files above.
- [ ] **Step 6:** Commit: `feat(music): control rule, queue events and vote-skip over sockets`.

---

### Task 6: Channel history

**Files:**
- Create: `server/models/MusicHistory.ts`
- Create: `server/utils/musicHistory.ts`
- Create: `server/controllers/musicHistoryController.ts`
- Modify: `server/routes/music.ts` (the route; the router already applies `requireAuth`)
- Modify: `server/sockets/chatSocket.ts` (`onStarted: recordPlayed`)
- Test: `server/__tests__/musicHistory.test.ts`

**Interfaces:**
- Produces:
  - Model `{ serverId: ObjectId, voiceChannelId: ObjectId (unique), entries: [{ kind: 'library' | 'link', ref: string | null, title: string | null, artist: string | null, durationSec: number | null, addedBy: ObjectId, playedAt: Date }] }`.
  - `recordPlayed(room: string, t: Track): Promise<void>` — only `voice:` rooms; one `updateOne(..., { $push: { entries: { $each: [entry], $slice: -50 } } }, { upsert: true })`; a link stores `ref: null`, `title: null`; never throws (logs).
  - `GET /music/history/:voiceChannelId` → `{ entries: HistoryEntry[] }` newest first; 404 for a channel the caller cannot see (ViewChannels), same answer as "no such channel".

- [ ] **Step 1: Write the failing tests:** `keeps the last 50`, `does not record DM or group calls`, `a link is recorded without its URL`, `a member who cannot see the voice channel gets 404`, `returns newest first`.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/musicHistory.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire `onStarted`.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): channel history`.

---

### Task 7: Client state, sends, control helpers and notices

**Files:**
- Modify: `src/composables/useMusic.ts` (types mirror Task 2's view; sends)
- Create: `src/composables/musicControl.ts`
- Create: `src/composables/musicNotices.ts`
- Modify: `src/composables/useToasts.ts`, `src/components/ui/ToastStack.vue` (optional `image` on a toast)
- Test: `src/composables/__tests__/musicControl.test.ts`, `src/composables/__tests__/musicNotices.test.ts`

**Interfaces:**
- Produces:
  - Sends: `queueMusic(channelId, source, at?: 'end' | 'next' | 'now')`, `skipMusic(channelId, entryId?)`, `moveMusic(channelId, entryId, toIndex)`, `removeMusic(channelId, entryId)`, `clearMusic(channelId)`, `setMusicShuffle(channelId, on)`, `setMusicLoop(channelId, mode)`.
  - `canControlMusic(c: MusicChannelView, me: string, manageMusic: boolean): boolean`
  - `voteText(c: MusicChannelView, people: readonly CallPerson[]): string | null` → `'Nima wants to skip · 1 more vote'`; two or more voters → `'Nima and Sam want to skip · 1 more vote'`.
  - `turnsText(c: MusicChannelView, people): string | null` → `'Taking turns: Nima, Sam, Bea'` (null with fewer than two adders, `fairOrder` off, or shuffle on).
  - `musicNotices(prev: MusicChannelView[], next: MusicChannelView[], listeningTo: string | null, people): { text: string; image: string | null }[]` — `'Now playing in Chill · Chera Rafti · Homayoun Shajarian · added by Bea'` when the song in your channel changes; `'Skipped by vote · 2 of 4'` only when the new view's `lastChange.why === 'vote'` (from its `votes` and `listeners`); nothing on the first snapshot.
  - `pushToast(text, { image?: string | null, ... })`.

- [ ] **Step 1: Write the failing tests** with the exact strings above, plus `no notice on the first snapshot`, `no notice for a channel you are not listening to`, `no "Skipped by vote" when the song ended naturally during a vote` (`lastChange.why === 'end'` with a vote open in `prev`) and `no "Skipped by vote" when the adder skipped` (`why === 'skip'`).
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/musicControl.test.ts src/composables/__tests__/musicNotices.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; call `musicNotices` inside `onMusicState` and push each result.
- [ ] **Step 4:** Run them, then `npx vitest run src/composables/__tests__/callMusic.test.ts src/composables/__tests__/musicClient.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): client controls and call notices`.

---

### Task 8: Motion previews the owner must pick (gate)

**Files:**
- Create (outside the repo): `H:\projects\skycord-ux-review\music-previews\index.html`

- [ ] **Step 1:** Build a side-by-side preview with tempo and bounce knobs, using `applying-motion-taste` `assets/primitives.mjs`: (a) **queue drag** — row follows the pointer 1:1, neighbours make way on `tile` 260/28, drop settles on `tile`, versus neighbours on `slide` 200/20; (b) **long title change** — letter swap (`SWAP` 290ms, 58ms apart) versus a blur crossfade (out 150ms, in 300ms) on a 30-letter title.
- [ ] **Step 2:** Show it to the owner (headless screenshot or the app's browser pane) and record their pick in `H:\projects\skycord-ux-review\feedback-log.md`; add any new value to `src/motion/palette.json` and run `node scripts/gen-spring-tokens.mjs`.
- [ ] **Step 3:** Tasks 9 and 10 use the picked behaviour. Until the owner picks, Task 9 ships reorder through the row menu (Move up / Move down) and Task 10 uses the blur crossfade for titles.

---

### Task 9: Queue list component

**Files:**
- Create: `src/components/music/MusicQueueList.vue`
- Test: `src/components/music/__tests__/musicQueueListSource.test.ts`

**Interfaces:**
- Consumes: Task 7 sends and helpers.
- Produces: `<MusicQueueList :channel="c" :people="people" :can-control="bool" :me="id" />`.

- [ ] **Step 1: Write the failing source test** asserting the component: uses `useSharedHighlight` for row hover; joins with `springAnimate` on `PALETTE.slide` and `flipDeltas`; removes with a 160ms squeeze then `closeUpSpring`; calls `removeMusic`, `queueMusic(..., 'next')`, `moveMusic`; renders `turnsText`; contains no `transition: height` and no `glideHeight`; row actions are hidden when `canControl` is false except Remove on your own songs.
- [ ] **Step 2:** Run `npx vitest run src/components/music/__tests__/musicQueueListSource.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per the spec's motion rows "Rows in Up next…", "Row actions", "Song joins Up next", "Song leaves Up next", and Task 8's drag result. Clear asks first with the existing confirm pattern.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): shared queue list`.

---

### Task 10: Channel card (screens B and D)

**Files:**
- Create: `src/components/music/MusicChannelCard.vue`
- Test: `src/components/music/__tests__/musicChannelCardSource.test.ts`

**Interfaces:**
- Consumes: Tasks 7 and 9; `AnimatedTabs`, `SwapText`, `useSharedHighlight`, `springAnimate`, `PALETTE`.
- Produces: `<MusicChannelCard :channel-id="id" :people="people" @back />`.

- [ ] **Step 1: Write the failing source test** asserting: tabs `Up next` and `History` through `AnimatedTabs`; History fetches `/music/history/<voiceChannelId>` only for `kind === 'channel'` calls; the vote banner uses `voteText`, a "Skip too" button, and moves content with FLIP transforms (no height animation); the skip button shows `votes/needed` with the `badge` spring and rolls its digits on `PALETTE.digit`; shuffle and loop buttons call `setMusicShuffle` / `setMusicLoop(nextLoop(...))` and swap their icons through blur (out 150ms, in 300ms); transport buttons use the existing press recipe (`press` 550/30); listener faces join on `slide` with the `lift` hover and one gliding `tooltip`; locked state shows "Join" and disables transport when `canControlMusic` is false (Manage music read with `canInServer(serverId, 'ManageMusic')`); the Listen/Listening label uses `SwapText`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement against Figma frames B and D and the spec's motion table. The heart is not rendered yet (phase 1 adds it). Run `applying-motion-taste`'s pre-flight before Step 4 (reduced motion included).
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): channel card with votes, modes and history`.

---

### Task 11: Wire the card into the flyout, phone sheet and Your music rail

**Files:**
- Modify: `src/components/voice/MusicFlyout.vue` (row tap pushes the card in: list `translateX` 0 → −100%, card 100% → 0 with `springAnimate` on `PALETTE.page`; back reverses as a 240ms ease-out tween (`--dur-3`); reduced motion crossfades. Not `pageIn`/`pageOut`, which are the 12px blur switch.)
- Modify: `src/components/voice/phone/PhoneMusicSheet.vue` (same card inside the sheet)
- Modify: `src/components/music/MusicCallRail.vue` (locked rows follow `canControlMusic`)
- Create: `src/components/voice/__tests__/musicFlyoutSource.test.ts`
- Modify: `src/components/voice/__tests__/phoneMusicSheetSource.test.ts`

- [ ] **Step 1: Write the failing source tests:** the flyout renders `MusicChannelCard` for the opened channel, pushes with `springAnimate` and `PALETTE.page` on `translateX`, and does not call `pageIn`/`pageOut`; the phone sheet renders the same component.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run both plus `npx vitest run src/components/music src/components/voice`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): channel card in the flyout and phone sheet`.

---

### Task 12: Server Settings → Music page

**Files:**
- Create: `src/components/settings/server/MusicPage.vue`
- Modify: `src/components/modals/ServerSettingsModal.vue` (NAV Expression: `{ id: 'music', label: 'Music', ready: true }` after Soundboard; mount the page)
- Test: `src/components/settings/__tests__/musicPageSource.test.ts`

- [ ] **Step 1: Write the failing source test:** rows "Autoplay", "Take turns", "Songs per person", "Who can change a channel" (radios "People listening to it" / "Everyone in the call"), "Vote to skip", and the sources note; saves through `PATCH /servers/:sid` with `{ music: {...} }`; the stepper never goes below 1 or above 50.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement against Figma frame I with the existing settings rows and switch recipe. The Autoplay row is shown and saved now; it takes effect in phase 4.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(music): Server Settings music page`.

---

### Task 13: Supersede notes and whole-feature check

**Files:**
- Modify: `docs/music-phase-2.md`, `docs/music-providers.md`, `docs/superpowers/specs/2026-10-02-music-bot-design.md`, `docs/superpowers/specs/2026-10-26-music-and-stream-batch-design.md` (one line each: "Superseded in part by 2026-12-07-music-bot-design.md — see its Supersedes table.")

- [ ] **Step 1:** Add the four notes.
- [ ] **Step 2:** Run the full suite in the background (`npm test`, ~20 min). Expected: PASS except the known non-regressions listed in the local-dev notes.
- [ ] **Step 3:** Run `npx vue-tsc --noEmit` and `npm run lint`. Expected: no new errors.
- [ ] **Step 4:** Headless browser check against a local stack (API 3001, Vite 4173): two test members in a voice call, one music channel; check frames B (vote with three listeners), D (not listening, History tab) and I. Save screenshots to `H:\projects\skycord-music-bot-design\shots\built\`.
- [ ] **Step 5:** Commit the four doc notes: `docs: mark earlier music positions superseded`.
