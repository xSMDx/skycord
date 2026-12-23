# Call sounds, stream watchers and hover previews: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show who is watching each stream, add three call sounds (with deafen silencing sounds about others), and add a LIVE hover card with a snapshot plus a richer server-rail card.

**Architecture:**
- **Who is watching.** Server-side socket state (`stream:watching` in, `stream:watchers` out to seated sockets only), held in a pure store beside `voiceStates`.
- **Sounds.** Pure cue/rule modules feeding the existing `useSounds` palette, with an "about others" gate wired to deafen.
- **Previews.**
  - The sharer's client uploads a JPEG every 20s to an in-memory API store, and a shared hover-card controller drives the LIVE card and the rail card.
  - All new logic lives in small pure modules tested in node vitest; components stay thin.

**Tech Stack:** Vue 3 + TS, livekit-client 2.20, Express + Socket.IO, vitest (node env, no DOM).

**Spec:** `docs/superpowers/specs/2026-12-13-voice-share-presence-design.md`

## Global Constraints

- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push, merge, tag or deploy.
- Never write the private Iran address (the `ir.` host and its port) anywhere in the repo.
- Server tests:
  - run with the CI env vars;
  - point `VOICE_SERVERS_FILE` at a nonexistent file;
  - use a private DB `sykord_test_sharepresence` on the shared `mongodb` container (never stop or recreate it);
  - remember that `VITEST=1` disables rate limits.
- Motion values come only from `src/motion/palette.json` and the approved tweens in the spec's motion table. Blur goes through `.blurs` / `blurOn()`; JS springs go through `src/motion` (obey `motionMode()`).
- No height or width animation (`glideAllowList.test.ts` stays closed). No literal durations in CSS (`durationTokens.test.ts`): use tokens.
- Watchers cap: 25 per report. Face max on stream tiles: 4. Rail card faces: 6.
- Snapshot:
  - 320px wide, aspect kept, at most 240px tall, JPEG q 0.6;
  - first at 2s, then every 20s;
  - at most 48 KB;
  - one upload per 5s per user;
  - card refresh every 20s.
- Sound guards:
  - watcher re-chime guard 10s;
  - call chat cue at most 1 per 1000ms;
  - Watch intent gives up after 15s.
- Hover cards: open after `TIP_OPEN_DELAY`; close 200ms after the pointer leaves.

## Review Focus

1. **Two devices of one person in the same call, or a takeover.** The newest report wins and the person appears once. Test in Task 1 (`report` by the same watcher twice replaces).
2. **The anchor row disappears while a card is open** (channel folded, server switched, person left). The card closes with no orphan. Test in Task 13 (`anchorGone`).
3. **Fast hover across many LIVE rows.** No snapshot request goes out for a card that never opened, and an open card's fetch is aborted when it closes. Test in Task 13 (no `onOpen` before the delay) and Task 14 (fetcher aborts).
4. **A sharer who stops and restarts.** Watchers of the old share never count for the new one. Test in Task 2 (sharing → false drops watchers) and Task 8 (new share starts the cue from empty).
5. **Deafened while the call's chat gets a mention.** Silence. Test in Task 9.

---

## Part 1: Who is watching

### Task 1: Pure watcher store (server)

**Files:**
- Create: `server/sockets/streamWatchers.ts`
- Test: `server/__tests__/streamWatchersStore.test.ts` (no DB, no sockets)

**Interfaces:**
- Produces:
  - `class StreamWatchers` with:
    - `report(room: string, watcherId: string, sharers: unknown, seated: ReadonlySet<string>, now: number): boolean` (true when the room's view changed)
    - `dropPerson(room: string, userId: string): boolean`
    - `dropSharer(room: string, sharerId: string): boolean`
    - `forgetRoom(room: string): void`
    - `view(room: string): Record<string, string[]>`
  - `export const STREAM_WATCH_CAP = 25`

- [ ] **Step 1: Write failing tests**, in `describe('StreamWatchers')`:
  - `report` with `sharers` not an array → false, `view` `{}`.
  - Keeps only non-empty strings, de-duplicates, drops the watcher's own id, drops ids not in `seated`, caps at 25 (send 30 seated ids → 25 kept).
  - `view(room)` → `{ [sharerId]: watcherIds[] }` ordered by first-report time. Use `now` 1 then 2 for two watchers of B and expect `[w1, w2]`.
  - Re-reporting the same list → false. Re-reporting with one more sharer keeps the earlier `since` (order unchanged).
  - Report `[]` after watching → true, and the sharer's entry disappears when empty.
  - `dropPerson(room, x)` removes x as a watcher everywhere and x's own sharer entry → true; unknown → false.
  - `dropSharer(room, B)` removes B's entry → true.
  - `forgetRoom` clears the room.
  - Same watcher reporting twice (two devices) → one entry, the latest list wins.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/streamWatchersStore.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement with `Map<room, Map<sharerId, Map<watcherId, since>>>`, computing the diff by comparing `view` JSON before and after.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(server): a store for who is watching each stream`.

### Task 2: `stream:watching` / `stream:watchers` on the socket server

**Files:**
- Modify: `server/sockets/chatSocket.ts`:
  - module scope near `voiceStates` (~409);
  - `forgetEmptyRoom` (~539);
  - `personLeft` (~615);
  - `dropFromCall` (~1101);
  - `voice:state` handler (~1970);
  - `call:join` (~1995);
  - `call:rejoin` (~2063).
- Test: `server/__tests__/streamWatchers.test.ts` (socket harness from `./helpers`, as `voiceMemberState.test.ts`)

**Interfaces:**
- Consumes: Task 1 `StreamWatchers`.
- Produces:
  - wire event in: `stream:watching` `{ sharers: string[] }`;
  - wire event out: `stream:watchers` `{ room: string; streams: Record<string, string[]> }`;
  - module helper `broadcastStreamWatchers(room: string): void`, which emits to every socket id in `callSeats.get(room)`, skipping the `LIVEKIT` holder;
  - export `isSharingIn(room: string, userId: string): boolean`;
  - export `canJoinCall` (it is module-private today; Task 11 needs it).

- [ ] **Step 1: Write failing tests:**
  - Voice channel, A and B joined, B sends `{ sharers: [A] }`. A and B each get `stream:watchers` with `streams: { [A]: [B] }`. A third server member C who is **not** in the call gets nothing within 300ms.
  - B reports `[C]` where C is not seated → `streams: {}` (and no event at all if unchanged from `{}`).
  - Repeating the same report → no second event within 300ms.
  - B hangs up (`call:leave`) → A gets `streams: {}`.
  - A's `voice:state` `sharing: true` → `false` → A gets `streams: {}`.
  - C joins after B is watching → C's own socket receives `stream:watchers` with the current state, right after its `call:join`; same for `call:rejoin` on a new socket.
  - Group call (`kind: 'group'`) and DM call (`kind: 'dm'`): B watching A reaches both sockets.
  - A socket with no seat sending `stream:watching` → nothing is stored (a later join shows `{}`).
- [ ] **Step 2:** Run `npx vitest run server/__tests__/streamWatchers.test.ts` with the CI env vars. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The handler runs through `inOrder`.
  - Room = the `joinedCallRooms` entry this socket holds a seat in (`holdsSeat`), of any kind.
  - `seated` = `activeCalls.get(room)`.
  - Broadcast on change.
  - In `personLeft` and `dropFromCall`: `dropPerson`, then broadcast if the room is still occupied.
  - In `forgetEmptyRoom`: `forgetRoom`.
  - In `voice:state`: when `prev?.sharing && !next.sharing`, call `dropSharer`, then broadcast.
  - After `seatHere` in `call:join` and `call:rejoin`: `socket.emit('stream:watchers', { room, streams: view(room) })`.
- [ ] **Step 4:** Run the same command, plus `npx vitest run server/__tests__/voiceMemberState.test.ts server/__tests__/voiceSeats.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(server): tell a call who is watching each stream`.

### Task 3: Client state and reporting

**Files:**
- Modify: `src/composables/useSocket.ts`:
  - state refs near `voiceStates` (~90);
  - reset (~133);
  - listeners (~475);
  - add an emitter.
- Create: `src/composables/streamWatchers.ts` (pure)
- Modify: `src/composables/useVoice.ts`:
  - report on connect and on a `joinedStreams` change;
  - report again in the socket-reconnect path that calls `reportVoiceState`;
  - clear on `cleanup`.
- Test: `src/composables/__tests__/streamWatchers.test.ts`

**Interfaces:**
- Produces:
  - `useSocket.ts`: `export const streamWatchers = ref<Record<string, Record<string, string[]>>>({})`; `export const emitStreamWatching = (sharers: string[]) => void`.
  - `streamWatchers.ts`: `watchersFor(state: Record<string, Record<string, string[]>>, room: string | null, sharerId: string): string[]`; `applyStreamWatchers(state, payload: unknown): Record<…>` (validates the payload, replaces the room wholesale, deletes it when `streams` is empty).
  - `useVoice.ts`: `export const currentCallRoom = computed<string | null>(…)` (via `voiceRoomName(kind, convId, myId)` while connected).

- [ ] **Step 1: Failing tests:**
  - `applyStreamWatchers` ignores garbage (`null`, no room, non-array lists), replaces a room wholesale, drops a room when `streams` is `{}`.
  - `watchersFor(state, room, id)` → the list, or `[]` for an unknown room, null room, or unknown sharer.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/streamWatchers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Wire the listener with `applyStreamWatchers`.
  - In `useVoice.ts`: `watch([() => voice.connected, () => [...joinedStreams].join()], ([c]) => { if (c) emitStreamWatching([...joinedStreams]) })`.
  - Call it beside `reportVoiceState()` in the reconnect path.
  - Clear `streamWatchers` for the room on `cleanup`.
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/composables/__tests__/useSocket.reconnect.test.ts src/composables/__tests__/voiceSubscriptions.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): report and receive who is watching`.
- [ ] **Step 6:** Dispatch `socket-event-auditor` on `stream:watching` / `stream:watchers` (server handler, fan-out, client emitter, listener, reset on logout). Fix every Critical or High finding and re-run the Task 2–3 tests. Write the report to the shared notes folder as `voice-share-presence-socket-audit.md`.

### Task 4: Avatar group variants

**Files:**
- Modify: `src/components/voice/avatarGroup.ts`, `src/components/voice/VoiceAvatarGroup.vue`
- Test: `src/components/voice/__tests__/avatarGroup.test.ts` (create if missing; else extend)

**Interfaces:**
- Produces:
  - new props on `VoiceAvatarGroup`, all defaulting to today's behaviour:
    - `tipPlacement?: 'above' | 'below'` (default `'above'`);
    - `tipTo?: string | HTMLElement | null` (default `'body'`);
    - `moreMode?: 'expand' | 'emit'` (default `'expand'`).
  - With `'emit'`, the count emits `more: [anchor: HTMLElement, hidden: GroupOccupant[]]` instead of expanding.
  - The ring colour comes from CSS var `--vag-ring` (fallback `var(--bg-raised)`), and the face size from `--vag-size` (fallback 22px).
  - Pure `tipPoint(face: DOMRectLike, group: DOMRectLike, placement: 'above' | 'below', origin?: { left: number; top: number }): [number, number]`. `origin` subtracts the container's offset when the tip renders inside a positioned element instead of `body`. Gap 25px plus 6, as today.
- New emits:
  - `live-hover: [anchor: HTMLElement, o: GroupOccupant]`, on mouse enter of a face whose occupant has `sharing`. The tooltip is not shown for that face, because the LIVE card replaces it (Task 14).
  - `live-leave: []`.

- [ ] **Step 1: Failing tests:**
  - `visibleFaces(['a','b','c','d','e','f'], 4)` → `{ shown: ['a','b','c'], more: 3 }`; four people → all shown, `more: 0`.
  - `tipPoint(…, 'below')` puts the label under the group's bottom edge plus 25 + 6; `'above'` keeps today's value; `origin` is subtracted.
  - A source test (`?raw`) shows `VoiceAvatarGroup.vue` reads `--vag-ring` and has no hard-coded `--bg-raised` ring left.
- [ ] **Step 2:** Run `npx vitest run src/components/voice/__tests__/avatarGroup.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The `showTip` path uses `tipPoint`; `Teleport :to="tipTo"`.
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/motion/__tests__/navMotionSource.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): avatar group can label below, render in place and hand off its count`.

### Task 5: Faces on the desktop stream tile

**Files:**
- Create: `src/components/voice/StreamWatchers.vue` (the pill with the group, plus the "+N" list panel)
- Modify: `src/components/voice/CallStage.vue`:
  - render `StreamWatchers` in `kind === 'video' && source === 'screen'` cells and in `kind === 'stream'` cells;
  - move `.g-leave` to `right: 8px; bottom: 8px`;
  - hide `StreamWatchers` on `.is-thumb`.
- Test: `src/components/voice/__tests__/streamWatchersSource.test.ts`

**Interfaces:**
- Consumes: Task 3 `watchersFor`, `streamWatchers`, `currentCallRoom`; Task 4 props.
- Produces: `StreamWatchers` props `{ watchers: GroupOccupant[]; host: HTMLElement | null }` and emit `open-profile: [e: MouseEvent, o: GroupOccupant]`.
  - `CallStage` resolves ids to `{ id, name, avatar }` from `props.tiles`, and drops ids with no tile.

- [ ] **Step 1: Failing source tests:**
  - `CallStage.vue` renders `<StreamWatchers` inside both screen-cell branches.
  - `.g-leave` rule has `bottom:` and no `top: 8px`.
  - `.is-thumb .sw` is `display: none`.
  - `StreamWatchers.vue` passes `:max="4"`, `tip-placement="below"`, `more-mode="emit"`, `:tip-to="host"`.
  - The list panel uses `blurOn()` or `.blurs`.
  - Clicks inside call `.stop`.
- [ ] **Step 2:** Run `npx vitest run src/components/voice/__tests__/streamWatchersSource.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The pill: `--media-veil-strong` background, `--vag-ring` set to the veil colour, `--vag-size: 24px`.
  - The list panel is a child of the cell (absolute, under the pill). Motion follows the spec rows "+N list" and "+N list close".
  - It closes on pointer leave (200ms), Esc, or an outside pointerdown; rows scroll past 8.
  - Profile opens through the stage's existing `tileCtx`/profile path; if there is none, emit `open-profile` up to `CallBar` and reuse its profile opener.
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/components/voice`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): who is watching, on the stream`.

### Task 6: Faces and the "Watching" sheet on phones

**Files:**
- Modify:
  - `src/components/voice/phone/PhoneStage.vue`: new prop `watchers?: GroupOccupant[]`, emit `watchers: []`. Faces go top-left under `--pcs-top-h` and take the `is-hidden` class with `hidden`.
  - `src/components/voice/phone/PhoneCallScreen.vue`: pass the prop through and re-emit.
  - `src/components/voice/CallBar.vue`: open the sheet.
- Create: `src/components/voice/phone/PhoneWatchersSheet.vue` (a `BottomSheet` titled "Watching"; each row is avatar + name, and tapping a row emits `person`)
- Test: extend `src/components/voice/__tests__/phonePersonSheetSource.test.ts` or create `phoneWatchersSource.test.ts`

- [ ] **Step 1: Failing source tests:**
  - `PhoneStage` renders the group only when `watchers?.length` and the share holds the slot.
  - It uses `is-hidden` with `hidden`.
  - Tapping emits `watchers`.
  - `CallBar` mounts `PhoneWatchersSheet` with the title "Watching".
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement. In `PhoneStage` the group uses `moreMode: 'emit'`, and a tap anywhere on the pill emits `watchers`.
- [ ] **Step 4:** Run `npx vitest run src/components/voice`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): who is watching, on the phone`.

## Part 2: Call sounds

### Task 7: Palette cues, the "about others" gate, prefs

**Files:**
- Modify:
  - `src/composables/useSounds.ts`;
  - `src/composables/notificationPrefs.ts`;
  - `src/composables/useVoice.ts` (register the deafen source);
  - `src/composables/useSocket.ts` (re-export the new cues).
- Test: `src/composables/__tests__/soundGate.test.ts` (extend)

**Interfaces:**
- Produces:
  - `useSounds.ts`:
    - `setOthersSilenced(get: () => boolean): void`;
    - internal `play(notes, about: 'self' | 'others' = 'self')`;
    - `export const soundShareStart`, `soundStreamWatcher`, each `() => void` and `'others'`;
    - `soundUserJoin`, `soundUserLeave` and `soundMusicOpen` become `'others'`.
  - `notificationPrefs.ts`: keys `shareSound`, `watchSound`, `callChatSound`, all default `true`.
  - `soundShareStart` checks `shareSound` and `soundStreamWatcher` checks `watchSound`. Preview helpers `soundShareStartOnce` / `soundStreamWatcherOnce` play regardless of their switch (still under `allSoundsOff`).
  - `useVoice.ts` registers `setOthersSilenced(() => voice.connected && voice.localDeafened)`.

- [ ] **Step 1: Failing tests:**
  - With `setOthersSilenced(() => true)`: `soundUserJoin`, `soundUserLeave`, `soundShareStart`, `soundStreamWatcher` and `soundMusicOpen` start 0 voices, while `soundMute`, `soundDeafen`, `soundCallJoin`, `soundDisconnect`, `soundMessage` and `soundRingOnce` start > 0.
  - `shareSound: false` silences `soundShareStart` but not `soundShareStartOnce`.
  - `allSoundsOff` silences all of them.
  - Prefs default true and survive a reload from storage.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/soundGate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Notes:
    - `soundShareStart` is my pick, a rising fourth C4 → F4, held 0.30s, vol .10.
    - `soundStreamWatcher` is D4 → F4, short, vol .08.
    - Both are tuned by ear; the owner judges them by Preview.
  - Each cue gets a comment block in the file's style (why these notes).
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/composables/__tests__/voiceSelfAudio.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(sounds): share and watcher cues; deafen silences sounds about others`.

### Task 8: When "share started" and "watching you" play

**Files:**
- Create: `src/composables/shareCues.ts` (pure)
- Modify: `src/composables/useVoice.ts`:
  - `wireRoom`: on `Connected`/`Reconnected` set the baseline; on `TrackPublished` check for a new share;
  - `cleanup`: reset;
  - a watcher on `streamWatchers` and `media.localScreenOn` for the watcher cue.
- Test: `src/composables/__tests__/shareCues.test.ts`

**Interfaces:**
- Produces:
  - `createShareStartCue(play: () => void)` returns:
    - `baseline(sids: Iterable<string>): void`;
    - `published(sid: string, identity: string, opts: { selfId: string; ready: boolean }): void`;
    - `reset(): void`.
    - It plays when `ready`, the identity is not `selfId` and not `MUSIC_IDENTITY`, and the sid was never seen. Before `ready`, it records the sid silently.
  - `createWatcherCue(play: () => void, now: () => number)` returns:
    - `next(watchers: string[], sharing: boolean): void`. Not sharing → clears. It plays at most once per call when at least one id is new, unless that id last chimed less than 10s ago.
    - `reset(): void`.

- [ ] **Step 1: Failing tests:**
  - Baseline sids never play.
  - A new sid plays once, and a second `published` of the same sid doesn't.
  - Own identity and music identity don't play.
  - Not `ready` records silently.
  - After `reset` a sid plays again.
  - Watcher cue:
    - `[]` → `[b]` plays;
    - `[b]` → `[b]` silent;
    - `[b]` → `[b, c]` plays once;
    - `[b, c, d]` from `[b]` plays once;
    - b leaves and is back within 10s → silent; after 10s → plays;
    - `sharing: false` then `[b]` again → plays (a new share starts from empty).
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/shareCues.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then wire it:
  - `ready` = the room fired `Connected` for this `seq`;
  - `baseline` = the screen publication sids of `r.remoteParticipants` on `Connected` and `Reconnected`;
  - the watcher watch feeds `watchersFor(streamWatchers, currentCallRoom, selfId)`.
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/composables/__tests__/voiceSubscriptions.test.ts src/composables/__tests__/streamAudio.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): sounds when a share starts and when someone watches yours`.

### Task 9: The call's chat chime

**Files:**
- Modify:
  - `src/composables/notifyRules.ts`: `RuleState.call`, and `chime()`;
  - `src/views/ChatApp.vue`: `ruleState()` ~4648 and `consider()` ~4659.
- Test: `src/composables/__tests__/notifyRules.test.ts` (extend)

**Interfaces:**
- Produces:
  - `RuleState.call?: { chats: ConvRef[]; deafened: boolean; sound: boolean } | null`.
  - `export const callChats(args: { kind: 'dm' | 'group' | 'channel' | null; convId: string | null; viewServerId: string | null; voiceServerId: string | null; activeChannelId: string | null; partnerFor?: (convId: string) => string }): ConvRef[]`.
    - DM call → `[{ kind: 'dm', id }]`;
    - group call → `[{ kind: 'group', id }]`;
    - voice channel → `[{ kind: 'channel', id: voiceChannelId }]`, plus `{ kind: 'channel', id: activeChannelId }` when `viewServerId === voiceServerId`.
  - `export const createRateGate(ms: number, now: () => number): () => boolean` (true when allowed).
  - `chime()` order of checks:
    1. If the event is in `call.chats`: null under DND, when muted, when `deafened`, or when `!sound`; otherwise `'notification'` for a mention, else `'message'`, **ignoring focus and `reading`**.
    2. Otherwise today's logic, unchanged.

- [ ] **Step 1: Failing tests:**
  - A message from someone else in the call's DM, on screen and focused, with `reading` off → `'message'`.
  - The same while `deafened` → null; under `dnd` → null; muted conversation → null; `sound: false` → null.
  - A mention in the call's channel → `'notification'`.
  - Your own message → null.
  - A message in another conversation → today's result.
  - `callChats` for each kind, and the `viewServerId` mismatch case.
  - `createRateGate(1000)` allows, then blocks within 1000ms, then allows after.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/notifyRules.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement, then wire it in `ChatApp`:
  - `ruleState().call` comes from `voice` (`activeKind`, `activeConvId`), `liveVoiceChannel`, `activeServerId`, `activeChannelId`, `voice.localDeafened` and `notificationPrefs.callChatSound`.
  - `consider()` passes call-chat chimes through one module-level gate (1000ms).
  - In a DM call the conv id is the partner id, matching `onScreen()`.
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/composables/__tests__/notifyLevels.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(notify): messages in your call's chat always chime, unless you're deafened`.

### Task 10: Settings rows

**Files:**
- Modify: `src/components/settings/NotificationsPage.vue` (a sub-heading "In calls" inside the Sounds card, before "Disable all notification sounds")
- Test: `src/components/settings/__tests__/notificationsSoundsSource.test.ts` (create)

- [ ] **Step 1: Failing source test:** three `.nt-pair` rows with these labels, Preview buttons calling the `…Once` / `soundMessage` helpers, `ToggleSwitch` bound to `shareSound` / `watchSound` / `callChatSound`, and `nt-off` with `allSoundsOff`.
  - "Someone starts sharing their screen", hint: "When someone in your call starts a screen share."
  - "Someone starts watching your stream", hint: "Only while you share."
  - "Messages in your call's chat", hint: "Even while it's on screen. Not while you're deafened."
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/components/settings`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(settings): switches for the call sounds`.

## Part 3: Hover previews

### Task 11: Snapshot store and routes (server)

**Files:**
- Create: `server/utils/streamPreviews.ts` (pure store and gate)
- Modify:
  - `server/controllers/voiceController.ts`: `putStreamPreview`, `getStreamPreview`;
  - `server/routes/voice.ts`: `router.put('/stream-preview', express.raw({ type: 'image/jpeg', limit: '48kb' }), putStreamPreview)` and `router.get('/stream-preview/:channelId/:userId', getStreamPreview)`;
  - `server/sockets/chatSocket.ts`: drop previews in `personLeft`, `dropFromCall` and `forgetEmptyRoom`, and on `voice:state` sharing → false.
- Test: `server/__tests__/streamPreviewStore.test.ts` (pure), `server/__tests__/streamPreview.test.ts` (HTTP + sockets)

**Interfaces:**
- Produces:
  - `class StreamPreviews` with:
    - `put(room: string, userId: string, bytes: Buffer, now: number): void`;
    - `get(room: string, userId: string): { bytes: Buffer; at: number } | null`;
    - `drop(room: string, userId: string): void`;
    - `forgetRoom(room: string): void`;
    - `allowUpload(userId: string, now: number): boolean` (5s gate, its own state, so it is testable under `VITEST=1`).
  - `isJpeg(buf: Buffer): boolean` (`FF D8 FF`).
  - `export const streamPreviews` singleton.
  - `PREVIEW_MAX_BYTES = 48 * 1024`, `PREVIEW_MIN_GAP_MS = 5000`.

- [ ] **Step 1: Failing tests.**
  - Pure:
    - `isJpeg` true/false;
    - `allowUpload` true, false within 5s, true at 5s;
    - put/get/drop/forgetRoom.
  - HTTP:
    - PUT without a seat → 403;
    - seated but `sharing: false` → 403;
    - non-JPEG → 415;
    - more than 48 KB → 413;
    - ok → 204.
    - GET by a member → 200, `image/jpeg`, `cache-control: no-store`, `x-content-type-options: nosniff`, same bytes.
    - GET by a non-member → 404. No snapshot → 404.
    - After `voice:state` sharing → false, GET → 404. After `call:leave` → 404.
- [ ] **Step 2:** Run `npx vitest run server/__tests__/streamPreviewStore.test.ts server/__tests__/streamPreview.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The PUT finds the room with `voiceRoomOfUser(userId)`. The GET builds `voice:${channelId}` and checks `await canJoinCall('channel', channelId, viewer)`. Mount `express.raw` on the route only: the global `express.json` ignores `image/jpeg`, so verify and keep it so.
- [ ] **Step 4:** Run the same command, plus `npx vitest run server/__tests__/voice server/__tests__/call`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(server): keep each sharer's latest preview picture, in memory`.

### Task 12: The sharer's snapshot uploader

**Files:**
- Create:
  - `src/composables/streamSnapshot.ts`: the scheduler (pure, injected timers);
  - `src/composables/captureFrame.ts`: DOM-bound and thin, not unit-tested.
- Modify:
  - `src/composables/useVoice.ts`: a watch on `[voice.connected, voice.activeKind, media.localScreenOn]`, starting only for `'channel'`;
  - `src/composables/useApi.ts`: `putStreamPreview(blob: Blob): Promise<void>`.
- Test: `src/composables/__tests__/streamSnapshot.test.ts`

**Interfaces:**
- Produces:
  - `createSnapshotScheduler(deps: { capture: () => Promise<Blob | null>; upload: (b: Blob) => Promise<void>; setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (t: unknown) => void }, opts = { firstMs: 2000, everyMs: 20000 })` returns `{ start(): void; stop(): void; running(): boolean }`.
  - `captureFrame(track: MediaStreamTrack): Promise<Blob | null>`:
    - `ImageCapture.grabFrame()` when present, else a temporary `<video>` from `new MediaStream([track])`;
    - a canvas with width `min(320, w)` and height capped at 240 (aspect kept);
    - `toBlob('image/jpeg', 0.6)`;
    - null on any failure.

- [ ] **Step 1: Failing tests:**
  - `start` → capture at 2000, then every 20000.
  - A null capture uploads nothing.
  - A rejected upload keeps the schedule.
  - `stop` clears the timer, and a capture in flight at stop doesn't upload.
  - A second `start` doesn't double the timers.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/streamSnapshot.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire it. The capture source is the local screen publication's `track.mediaStreamTrack`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): a sharer's app sends a small preview every 20 seconds`.

### Task 13: Hover card controller

**Files:**
- Create: `src/composables/hoverCard.ts` (pure)
- Test: `src/composables/__tests__/hoverCard.test.ts`

**Interfaces:**
- Produces:
  - `createHoverCard<K>(deps: { openDelay: number; closeGrace: number; setTimer; clearTimer; onChange: (s: { key: K | null; open: boolean }) => void })` returns:
    - `enterAnchor(key: K): void`;
    - `leaveAnchor(): void`;
    - `enterCard(): void`;
    - `leaveCard(): void`;
    - `close(): void`;
    - `anchorGone(key: K): void`;
    - `state(): { key: K | null; open: boolean }`.
  - Rules:
    - closed + `enterAnchor` → opens after `openDelay`;
    - open + `enterAnchor(other)` → moves at once (no delay);
    - `leaveAnchor` / `leaveCard` → closes after `closeGrace` unless re-entered;
    - `close()` and `anchorGone(current)` → close at once;
    - `anchorGone(other)` → nothing.

- [ ] **Step 1: Failing tests** for each rule, plus: no `onChange` with `open: true` before the delay elapses (Review Focus 3); leave then enter the card within the grace → stays open.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/hoverCard.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(ui): one hover-card controller for the LIVE and rail cards`.

### Task 14: The LIVE card

**Files:**
- Create:
  - `src/components/voice/LiveStreamCard.vue`;
  - `src/composables/streamPreviewFetch.ts` (pure-ish fetcher with injected `fetch`);
  - `src/composables/pendingWatch.ts` (pure).
- Modify:
  - `src/components/voice/VoiceOccupantList.vue`: emit `live-hover: [anchor, o]` / `live-leave` on a sharing row (mouse enter/leave and `focus-visible`/blur);
  - `src/views/ChatApp.vue`: one card instance; wire both lists, the controller and Watch;
  - `src/composables/useApi.ts`: `streamPreviewUrl(channelId: string, userId: string): string`.
- Test:
  - `src/composables/__tests__/streamPreviewFetch.test.ts`;
  - `src/composables/__tests__/pendingWatch.test.ts`;
  - `src/components/voice/__tests__/liveStreamCardSource.test.ts`.

**Interfaces:**
- Consumes: Task 13 `createHoverCard`; Task 4 `live-hover`; Task 3 `watchersFor`.
- Produces:
  - `createPreviewFetcher(deps: { fetch: typeof fetch; token: () => string | null; setTimer; clearTimer; toUrl: (b: Blob) => string; revoke: (u: string) => void }, everyMs = 20000)` returns `{ open(channelId: string, userId: string, onImage: (url: string | null) => void): void; close(): void }`. It aborts the request in flight and revokes the previous URL on close or on the next image.
  - `createPendingWatch(now: () => number, limitMs = 15000)` returns:
    - `want(userId: string): void`;
    - `check(available: ReadonlySet<string>): string | null` (the id to join now, once, else null; expired → cleared);
    - `clear(): void`.
- Card props:
  - `{ anchor: HTMLElement | null; name: string; avatar: string; color: string; image: string | null; loading: boolean; watchers: GroupOccupant[]; watching: boolean }`;
  - emits `watch`, `enter`, `leave`.

- [ ] **Step 1: Failing tests:**
  - Fetcher:
    - `open` fetches once with `Authorization: Bearer …`;
    - a 404 → `onImage(null)`;
    - it refetches at 20000;
    - `close` aborts (the signal is aborted) and revokes the URL;
    - a second `open` for another user aborts the first.
  - `pendingWatch`:
    - `check` → null until the id is available, then the id once, then null;
    - after 15000 → null and cleared.
  - Card source:
    - the LIVE pill and "Streaming now";
    - `Skeleton` while `loading`;
    - "No preview yet" fallback;
    - button text "Watch stream" / "Go to stream";
    - `v-press`;
    - motion classes using `blurOn`/`.blurs`;
    - `transform-origin` on the left;
    - no `height`/`width` transitions.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/streamPreviewFetch.test.ts src/composables/__tests__/pendingWatch.test.ts src/components/voice/__tests__/liveStreamCardSource.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire it in `ChatApp`:
  - Key = `${channelId}:${userId}`. Your own id never opens.
  - Watch:
    - in that call → `joinStream(id)`, then open the stage (the same path the stage uses when viewing your live voice channel);
    - otherwise → `joinVoiceChannel(ch)` and `pending.want(id)`, with a watch on `media.streamsAvailable` calling `check`, then `joinStream`.
  - `anchorGone` fires when the occupant stops sharing, leaves, or the row unmounts; the sidebar's scroll → `close()`.
  - The card glides between anchors on `PALETTE.tooltip` via `createSpring`, and content swaps with a keyed `Transition` (150ms out, 300ms in).
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/components/voice src/composables`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): a LIVE card with a preview and a Watch button`.

### Task 15: Server rail card with who is streaming

**Files:**
- Create: `src/composables/railSummary.ts` (pure)
- Modify: `src/views/ChatApp.vue`:
  - `railPreview` (~1128);
  - its template (~5201);
  - `.rvp*` styles (~6569);
  - hover handlers (~1104–1121), moved onto `createHoverCard`.
- Test: `src/composables/__tests__/railSummary.test.ts`, `src/views/__tests__/railCardSource.test.ts`

**Interfaces:**
- Produces: `railSummary(channels: { userIds: string[]; sharing: string[] }[]): string`.
  - Examples: `"4 in voice · 1 streaming"`, `"1 in voice"`, `"2 in voice · 2 streaming"`.
  - `''` when nobody is in voice.

- [ ] **Step 1: Failing tests:**
  - `railSummary` for those cases.
  - Source:
    - each channel renders a `VoiceAvatarGroup` with `:max="6"` and `:tabbable="false"`;
    - a LIVE row renders only when `ch.sharers.length`;
    - the rail item's `aria-label` includes the summary;
    - the `.rvp` enter uses scale .9 with `transform-origin` left and blur via `.blurs`;
    - the leave is 150ms into blur via tokens.
- [ ] **Step 2:** Run `npx vitest run src/composables/__tests__/railSummary.test.ts src/views/__tests__/railCardSource.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `sharers` comes from `voiceStates[room]` with `sharing: true`.
  - The sub line is unread → "You are in voice" → summary, in that order.
  - Moving to another server icon while the card is open moves it (glide `top` on `PALETTE.tooltip`, content swap).
- [ ] **Step 4:** Run the same command, plus `npx vitest run src/views`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(rail): who is in voice and who is streaming, as faces`.

### Task 16: Share button privacy line

**Files:**
- Modify: `src/components/voice/CallBar.vue:688` (tooltip text)
- Test: extend `src/components/voice/__tests__/callStageStreamSource.test.ts`

- [ ] **Step 1:** Failing source test: in a voice channel the Share tooltip reads `'Share your screen · people who can see this channel see a small preview'`; DM and group calls keep `'Share your screen'`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement. `CallBar` knows the call kind via `voice.activeKind`.
- [ ] **Step 4:** Run `npx vitest run src/components/voice`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(voice): say that a channel share shows a preview`.

## Finish

- [ ] Run `npx vitest run src` (whole client suite). Expected: all pass.
- [ ] Run `npx vue-tsc --noEmit -p tsconfig.json`. Expected: no errors.
- [ ] Run the server tests touched, plus `server/__tests__/voice*`, `server/__tests__/call*` and `server/__tests__/permissions.test.ts` with the CI env vars. Expected: pass.
- [ ] Run `node ~/.claude/skills/impeccable/scripts/detect.mjs --json` on the changed `.vue` files. Fix real findings.
- [ ] Run the `applying-motion-taste` pre-flight checklist against the motion table.
- [ ] Headless harness screenshots:
  - desktop 1440×900 and phone 390×844, with and without reduced motion;
  - the tile with watchers, the +N list, the LIVE card with a snapshot, the rail card with a streamer, the phone "Watching" sheet, and the Settings rows.
  - Save them under the shared notes folder `voice-share-presence-shots/`.
- [ ] Remove any containers and test databases this work created.
