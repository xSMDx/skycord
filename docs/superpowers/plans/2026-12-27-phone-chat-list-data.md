# Phone chat list data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The API tells a client, for every chat a person can open, what was said last, by whom, and how much of it is unread or mentions them, including server channels.

**Architecture:** Channel read state reuses the `ReadMark` rows that DMs and groups already use, plus one baseline row per server. A new endpoint returns one small row per readable text channel; the DM and group lists gain fields. Everything is additive, and nothing today's client calls gets slower.

**Tech Stack:** Express, Mongoose 8 on MongoDB 4.4, vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md`

## What exists and what is missing

| The screens need | Today | Work |
|---|---|---|
| DM row: last message, time, unread | `GET /conversations/dms` | add who sent it, so a row can say "You: …" |
| Group row: last message | only `lastMessageAt`; the row says "5 Members" | Task 3 |
| Group row: a mention apart from plain unread | nothing | Task 3 |
| Channel: unread that survives a reload | counted in the tab's memory, gone on reload | Task 2 |
| Channel: mentions apart from plain unread | nothing | Task 2 |
| Channel: last message | nothing | Task 2 |
| Mark a channel, or a whole server, read | in the tab's memory only | Task 2 |
| Pinned, muted, notification level | `/users/me/conversations` | none |
| Who is in a voice channel, since when | `call:state` over the socket | none |
| Create channel or category, invites, members | `/servers/:sid/…` | none |

Left for the owner's pick or a later slice: a history of calls (only a direction with a calls list needs it), typing in groups and channels (`typing:start` is DM-only), clearing a badge on one device when another reads, `@everyone` in a group (groups do not store it), and the row 6b phone presence.

## Global Constraints

- Do not touch `server/models/Message.ts`, `server/controllers/messagesController.ts`, `server/sockets/chatSocket.ts` or `src/components/chat/MessageItem.vue`: another session owns them. Importing from them is fine.
- No new index and no migration. The indexes `{conversationId, createdAt}`, `{conversationId, mentions, createdAt}` and `{conversationId, mentionsEveryone, createdAt}` cover every query here.
- Additive only: no existing response field changes name, type or meaning.
- MongoDB 4.4 standalone: no transactions, no operators newer than 4.4.
- A channel the caller may not read never appears in a response, not even as an id. "May read" is View Channels and Read Message History, resolved through category and channel overwrites.
- Tests run on the database `sykord_e2e_phone_test`, never on `sykord_e2e_phone` (the lab is using it).
- Comments say why, in plain words, as the surrounding files do.
- Commit after each task. Never push.

Test command, from the worktree root (Git Bash), called `T` below:

```bash
export MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_phone_test TEST_MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_phone_test JWT_ACCESS_SECRET=ci-access-secret-not-a-real-one JWT_REFRESH_SECRET=ci-refresh-secret-not-a-real-one LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=ci-livekit-key LIVEKIT_API_SECRET=ci-livekit-secret-not-a-real-one
npx vitest run <files>
```

## Review Focus

1. An account that has had a `*` baseline for weeks opens the new list for the first time: every channel must read as read, not 99+. (Task 2)
2. Someone joins a server with years of history: nothing in it is unread. (Task 2)
3. A channel is hidden from someone after messages arrived: it disappears from the list, and marking it read answers exactly as a channel that does not exist. (Task 2)
4. Two devices ask for the list at the same moment for the first time: neither fails on the unique index. (Task 2)
5. The last thing in a group is a system line ("Mika started a call"): the row shows it as a system line, not as something Mika said. (Task 3)

---

### Task 1: One rule for "text channels this person may read"

**Files:**
- Create: `server/utils/readableChannels.ts`
- Modify: `server/controllers/missedController.ts` (its private `readableChannels`)
- Test: `server/__tests__/missed.test.ts` (existing, must stay green unchanged), `server/__tests__/readableChannels.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ReadableChannel { id: string; serverId: string; categoryId: string | null }
  /** Text channels in the caller's servers where they hold View Channels and Read Message History. */
  export const readableTextChannels: (userId: string) => Promise<ReadableChannel[]>
  ```

- [ ] **Step 1: Write the failing test** `readableChannels.test.ts`, using `world()`-style setup from `missed.test.ts`:
  - `lists the text channels of every server the person is in, and no voice channel`
  - `leaves out a channel hidden from them, one hidden by its category, a locked one (hideWhenDenied: false), and one whose history they may not read` — the owner, who is not bound by overwrites, still gets all of them.
  - `is empty for someone in no server`
- [ ] **Step 2: Run it.** `T server/__tests__/readableChannels.test.ts` → FAIL, module not found.
- [ ] **Step 3: Move the logic.** Move the server, channel, category and access loading and the two-permission check out of `missedController.ts` into `readableTextChannels`. Keep its query shape: one query each for servers, channels and categories, and `loadAccess` once per server. `missedController`'s `readableChannels(userId, prefs)` keeps its signature and builds its `Map<string, ChannelInfo>` from the new function plus `levelAt`.
- [ ] **Step 4: Run both files.** `T server/__tests__/readableChannels.test.ts server/__tests__/missed.test.ts` → PASS.
- [ ] **Step 5: Commit** `Share the rule for which text channels someone may read`.

### Task 2: Unread, mentions and the last message, per channel

**Files:**
- Modify: `server/utils/unread.ts`, `server/routes/conversations.ts`
- Create: `server/controllers/channelUnreadController.ts`
- Test: `server/__tests__/channelUnread.test.ts`

**Interfaces:**
- Consumes: `readableTextChannels(userId)` from Task 1; `toReplyPreview` from `messagesController` (its `content` is the 80-character snippet, its `attachments` the summary); `markRead`, `readLine`, `inBatches`, `UNREAD_CAP` from `utils/unread.ts`.
- Produces, in `server/utils/unread.ts`:
  ```ts
  export interface UnreadAsk {
    conversationId: string
    kind: 'dm' | 'group' | 'channel'
    since: Date
    /** Count only messages that mention the person by name or role, or (channels) @everyone. */
    mentionsOnly?: boolean
  }
  /** Reserved conversationId of a server's baseline marker. */
  export const serverBaseline: (serverId: string) => string          // `s:${serverId}`
  /** The line for each channel: its own marker, or its server's baseline, whichever is later. */
  export const channelLines: (userId: string, channels: readonly { id: string; serverId: string }[]) => Promise<Map<string, Date>>
  ```
- Produces, on the wire:
  - `GET /conversations/channels` → `{ channels: ChannelRow[] }`
    ```ts
    interface ChannelRow {
      id: string; serverId: string
      unread?: number; mentions?: number      // absent when zero, capped at UNREAD_CAP
      lastMessageAt: string | null            // null when nothing has been said
      lastMessage: string                     // '' when null
      lastAttachments: AttachmentSummary | null
      lastAuthorId: string | null; lastAuthorName: string | null
    }
    ```
  - `PUT /conversations/channels/:channelId/read` → `{ ok: true }`; 400 for a malformed id; 404 `Channel not found` for a channel that does not exist, is a voice channel, is in a server the caller is not in, or is not visible to them (`channelViewOf` is not `'full'`), all four alike.
  - `PUT /conversations/servers/:serverId/read` → `{ ok: true }`; 400 malformed; 404 `Server not found` when it does not exist or the caller is not a member.

The baseline is per server, not one for all channels, and is made the first time the person's list includes that server (`$setOnInsert`, value now). That is what makes both an old account and a newly joined server start as read. Marking a whole server read moves that same row forward: one write, however many channels.

- [ ] **Step 1: Write the failing tests** in `channelUnread.test.ts`. Insert messages with the raw `put()` helper pattern from `missed.test.ts` (exact `createdAt`). `beforeAll` also awaits `ReadMark.init()`.
  - `an account with an old baseline sees nothing unread the first time` — insert a `ReadMark` `{conversationId:'*', readAt: 7 days ago}` and 3 channel messages from yesterday; first GET: no `unread` key, `lastMessage` present.
  - `counts what others wrote after the first look, and not your own` → `unread: 2` after two from B and one from A.
  - `a server joined later starts as read` — GET once, join a second server holding old messages, GET: no `unread` there; then one new message → `unread: 1`.
  - `mentions counts a name, a role ping and @everyone, apart from plain unread` — 4 messages: plain, `mentions:[me]`, `mentionsEveryone:true`, plain → `unread: 4, mentions: 2`. A second case sends through `POST /servers/:sid/channels/:cid/messages` with a pingable role the person holds → `mentions: 1`.
  - `stops at the cap` — 105 messages, 105 of them mentions → `unread: 100, mentions: 100`.
  - `says what was said last and by whom` — text; a 4000-character message comes back as its first 80; a files-only message gives `lastMessage: ''` and an attachment summary; your own last message has `lastAuthorId` equal to you.
  - `a channel with nothing in it has nulls and no counts`
  - `never mentions a channel the caller may not read` — hidden, hidden by category, locked stub, history denied: after messages with `mentionsEveryone`, the id is nowhere in `JSON.stringify(res.body)` and neither is the text; the owner sees all of them.
  - `drops a channel hidden after messages arrived`
  - `marking a channel read clears it and only it, and it stays cleared` ; `a message after that counts again`
  - `marking a server read clears every channel in it and no other server`
  - `a late, older mark never moves a marker back` — `markRead(u, cid, now)`, then `markRead(u, cid, an hour ago)`.
  - `answers alike for a hidden channel and one that does not exist` — same status and same body.
  - `refuses a malformed id`, `refuses a server you are not in`, `needs a sign-in (401)` for all three routes.
  - `two first looks at once both succeed` — `Promise.all` of 6 GETs → every status 200, one baseline row per server.
  - `a quiet channel costs one read` — count `messages` operations with `mongoose.set('debug', fn)` (turn it off in `finally`): with 6 channels of which 1 is unread, exactly 6 `findOne`/`find` and 2 count operations.
- [ ] **Step 2: Run.** `T server/__tests__/channelUnread.test.ts` → FAIL (404s).
- [ ] **Step 3: Implement `serverBaseline`, `channelLines` and `mentionsOnly` in `unread.ts`.** `channelLines` reads only the rows it needs (`conversationId: { $in: [...] }`), makes missing server baselines with one unordered `bulkWrite` of upserts, ignores duplicate-key errors, and reads back what it did not find. `mentionsOnly` adds `$or: [{ mentions: me }, { mentionsEveryone: true }]`.
- [ ] **Step 4: Implement the controller and routes.** For each readable channel, one `Message.findOne({ conversationId, kind: 'channel' }).sort({ createdAt: -1 })` in batches of 20: it is both the preview and the test for whether a count is needed (`mayBeUnread`). Count unread only for channels that pass, and mentions only for channels with an unread count. Register the routes beside `/dms` and `/groups`.
- [ ] **Step 5: Run.** `T server/__tests__/channelUnread.test.ts server/__tests__/unreadMarks.test.ts server/__tests__/unreadLine.test.ts server/__tests__/missed.test.ts` → PASS.
- [ ] **Step 6: Typecheck.** `npx tsc --noEmit -p tsconfig.server.json` → no output.
- [ ] **Step 7: Commit** `Keep channel unread and mention counts on the server`.

### Task 3: Who spoke last, in DMs and groups

**Files:**
- Modify: `server/controllers/conversationsController.ts` (`getMyDMs`, `getMyConversations`)
- Test: `server/__tests__/listPreviews.test.ts`

**Interfaces:**
- Consumes: `UnreadAsk.mentionsOnly` from Task 2; `toReplyPreview`.
- Produces, on the wire (added fields only):
  - each DM: `lastAuthorId: string | null`
  - each group: `lastMessage: string`, `lastAttachments: AttachmentSummary | null`, `lastAuthorId: string | null`, `lastAuthorName: string | null`, `lastSystem: SystemType | null`, `mentions?: number`

- [ ] **Step 1: Write the failing tests:**
  - DM: `says which of you wrote last` — both ways round.
  - Group: `carries its last message, who wrote it, and the first 80 characters of it`
  - Group: `a call or rename line is marked as a system line` → `lastSystem: 'call'`, `lastMessage` is the line's text.
  - Group: `a files-only message gives a summary and no text`
  - Group: `with nothing said yet` → `lastMessage: ''`, the rest null.
  - Group: `counts your mentions apart from plain unread` — 3 from others, 1 of them mentioning you → `unread: 3, mentions: 1`; after `PUT …/read` neither key is there.
  - `the fields today's client reads are unchanged` — the group row still has exactly the old keys plus the new ones: assert `id,type,name,avatar,owner,memberCount,members,lastMessageAt,createdAt` with their old values.
- [ ] **Step 2: Run.** `T server/__tests__/listPreviews.test.ts` → FAIL, fields undefined.
- [ ] **Step 3: Implement.** DMs: `lastAuthorId: { $first: '$authorId' }` in the existing `$group`, sent as a string. Groups: one newest-message read per group (`kind: { $in: ['group', 'system'] }`), in batches of 20. The unread count for a group stays as it is, counted whether or not `lastMessageAt` moved. Mentions are counted only for groups with an unread count.
- [ ] **Step 4: Run.** `T server/__tests__/listPreviews.test.ts server/__tests__/unreadMarks.test.ts server/__tests__/groupMessages.test.ts server/__tests__/dmMessages.test.ts` → PASS, then the typecheck from Task 2 Step 6.
- [ ] **Step 5: Commit** `Say who spoke last in DM and group lists`.
