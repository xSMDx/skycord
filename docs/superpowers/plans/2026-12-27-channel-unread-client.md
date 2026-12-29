# Channel unread in the client Implementation Plan (slice 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** What is unread in a channel survives a reload, on a computer and on a phone, and is cleared only when the channel has really been on screen.

**Architecture:** The client fills its existing channel counters from `GET /conversations/channels` (already on this branch) at sign-in and after a reconnect, and tells the server when a channel is read through the same `readSync` direct messages use. One rule, "is this conversation on screen", replaces the copies that forgot the phone's list.

**Tech Stack:** Vue 3, TypeScript, vitest (node environment, no DOM), Playwright headless for the end check.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (section "What the server sends", slice 1)

## For the owner to know

- **It changes the computer too.** Channels and server icons will show counts after a reload, where today they start empty. Counts for servers not opened since the reload show up as well. No new look, only numbers that were missing.
- **It fixes a bug that is live on phones today.** Open a chat, go back to the list, and a new message in that chat gets no badge, and the server marks it as read, so it never gets one. The sounds go by the same rule, so it does not count as a message elsewhere there either. Seen on the running client at 390 wide on 2026-12-27 for a direct message; the code for groups and channels has the same gap.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Do not touch `src/components/chat/MessageItem.vue`, `server/models/Message.ts` or `server/controllers/messagesController.ts`: the link previews work owns them.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- Failure is quiet: if the list cannot be loaded, the client counts in memory as it does today and writes one `console.warn`.
- Counts show "99+" past 99 (`BADGE_CAP`), as chats do. The server stops counting at 100.
- Comments say why, in plain words, as the surrounding files do.

## Review Focus

1. A phone with the list on screen and a channel still selected underneath: a message there is unread, chimes, and stays unread on the server. (Task 3)
2. A message lands while the list is loading: it must not be lost when the answer arrives, and not be counted twice. (Task 2)
3. Opening a server on a phone selects a landing channel nobody has looked at: it stays unread. (Task 3)
4. A muted channel or category in a server that has not been opened: its count stays out of the server icon's badge. (Tasks 1 and 2)
5. The connection drops for an hour and comes back: counts match what was missed, and the channel on screen stays read. (Task 4)

---

### Task 1: The list says which category a channel is in

A category can be muted. For a server that is not loaded, the client only has this list to know where a channel belongs.

**Files:**
- Modify: `server/controllers/channelUnreadController.ts` (`getChannelList`)
- Test: `server/__tests__/channelUnread.test.ts`

**Interfaces:**
- Produces, on the wire: each row of `GET /conversations/channels` gains `category: string | null`.

- [ ] **Step 1: Write the failing test** `each row names its category, or null`: one channel inside a category and one outside → `category` equals the category's id, and `null`.
- [ ] **Step 2: Run** `npx vitest run server/__tests__/channelUnread.test.ts` with the environment block from `docs/superpowers/plans/2026-12-27-phone-chat-list-data.md` → FAIL (`undefined`).
- [ ] **Step 3: Implement** by adding `category: c.categoryId` to the row; `ReadableChannel` already carries it.
- [ ] **Step 4: Run** the same file → PASS. `npx tsc --noEmit -p tsconfig.server.json` → no output.
- [ ] **Step 5: Commit** `Name the category in the channel list`.

### Task 2: Counters that can be filled from the server

**Files:**
- Create: `src/composables/channelCounts.ts`
- Modify: `src/composables/useApi.ts` (beside `markGroupRead`), `src/composables/useServers.ts:69,310,358,428,547-562,578,586,884`
- Test: `src/composables/__tests__/channelCounts.test.ts`, `src/composables/__tests__/useServers.test.ts`

**Interfaces:**
- Consumes: the row from Task 1.
- Produces:
  ```ts
  // channelCounts.ts — pure, no Vue
  export interface ChannelRow {
    id: string; serverId: string; category: string | null
    unread?: number; mentions?: number
    lastMessageAt: string | null; lastMessage: string
    lastAttachments: AttachmentSummary | null
    lastAuthorId: string | null; lastAuthorName: string | null
  }
  export interface Counts { unread: Record<string, number>; mentions: Record<string, number> }
  /**
   * Changed while building: a channel only counted here since the list was asked for takes the higher of
   * the two counts; one cleared here (also when counted again after) keeps what is here; one that is gone
   * gets nothing. A plain set lost the earlier count of any channel a message landed in meanwhile.
   */
  export const mergeCounts: (now: Counts, rows: readonly ChannelRow[], since: ReadonlyMap<string, 'counted' | 'cleared' | 'gone'>) => Counts

  // useApi
  getChannelList(): Promise<{ channels: ChannelRow[] }>
  markChannelRead(channelId: string): Promise<{ ok: true }>
  markServerRead(serverId: string): Promise<{ ok: true }>

  // useServers, beside today's names, which keep their meaning
  mentionChannels: Ref<Record<string, number>>
  channelRows: Ref<Record<string, ChannelRow>>
  loadChannelCounts(): Promise<void>
  markUnread(cid: string, mention?: boolean): void
  serverUnread(sid: string, muted?: (c: { id: string; category?: string | null; serverId: string }) => boolean): number
  ```

- [ ] **Step 1: Write the failing tests** for `mergeCounts`:
  - `takes the server's numbers` — now `{a: 9}`, rows `a: 2, b: 1` → `{a: 2, b: 1}`
  - `a channel the server calls read loses its count` — now `{a: 3}`, row `a` without `unread` → no key `a`
  - `a channel that is not in the list any more loses its count`
  - `one that changed while the list was on its way keeps what is here` — now `{a: 1}`, row `a: 0`, touched `a` → `{a: 1}`; now `{}`, row `a: 4`, touched `a` (it was read meanwhile) → no key `a`
  - `mentions follow the same rules`
- [ ] **Step 2: Write the failing tests** for `useServers`:
  - `a server that was never opened still has a count` — `channelRows` holds two rows of server `s`, `channelsByServer` is empty → `serverUnread('s')` is their sum
  - `a loaded server counts each channel once` — both sources present → not doubled
  - `the muted rule sees the category of a channel that is not loaded`
  - `removing a server or a channel drops its row too`, and so does losing access to a channel (the clean-up near line 884)
  - `an answer that arrives after signing out is thrown away` — `reset` while `getChannelList` is out → everything stays empty
  - `only the newest answer counts` — two loads, the first answers last → the second one's numbers stand
  - `a list that cannot be loaded changes nothing` — it rejects → counts as before, one `console.warn`, no throw
- [ ] **Step 3: Run** both files → FAIL.
- [ ] **Step 4: Implement.** `loadChannelCounts` starts a new `touched` set, awaits `getChannelList`, then merges. `markUnread` and `clearUnread` add to the set while a request is out. A second call while one is out replaces it: only the newest answer is applied. `serverUnread` sums the union of ids from `channelsByServer[sid]` and `channelRows` of that server; a loaded channel's own `category` wins over the row's. The function that empties the state at sign-out (line 310) empties the new refs too and makes an answer still on its way worthless. Leave `selectLanding` and `openChannel` as they are: Task 3 changes them together with what replaces them.
- [ ] **Step 5: Run** both files → PASS.
- [ ] **Step 6: Commit** `Fill channel counts from the server`.

### Task 3: One rule for "on screen", and reading tells the server

**Files:**
- Create: `src/composables/onScreen.ts`
- Modify: `src/composables/readSync.ts`, `src/composables/useServers.ts` (`selectLanding`, `openChannel`), `src/views/ChatApp.vue:2679-2696, 3027, 3376, 3620, 3674, 3690, 3705, 4145, 4176, 4187, 4381, 5357, 5453, 5692-5712`
- Test: `src/composables/__tests__/onScreen.test.ts`, `src/composables/__tests__/readSync.test.ts`, `src/views/__tests__/chatAppChannelRead.test.ts`

**Interfaces:**
- Consumes: `api.markChannelRead`, `api.markServerRead`, `clearUnread`, `markUnread` from Task 2.
- Produces:
  ```ts
  // onScreen.ts
  export interface ScreenState {
    view: string; isMobile: boolean; onConversation: boolean; voiceStageOpen: boolean
    dmId: string | null; groupId: string | null; channelId: string | null
  }
  /** The conversation the person can see. On a phone, none while the list is up. */
  export const conversationOnScreen: (s: ScreenState) => { kind: 'dm' | 'group' | 'channel'; id: string } | null

  // readSync.ts
  export type ReadKind = 'dm' | 'group' | 'channel'

  // ChatApp.vue
  const readChannel: (cid: string) => void   // clears the count and the alert, then readSync.now('channel', cid)
  ```

- [ ] **Step 1: Write the failing tests** for `conversationOnScreen`: a DM, a group and a channel on a computer; `null` for each on a phone with `onConversation: false`; the same three with `onConversation: true`; a channel under an open voice stage → `null`; `friends` → `null`.
- [ ] **Step 2: Extend `readSync.test.ts`:** `a channel is sent as a channel`, and `now` cancels a waiting `soon` for it.
- [ ] **Step 3: Write `chatAppChannelRead.test.ts`** in the style of `chatAppMembersSheet.test.ts` (reads the source): `lookingAt`, the channel handler's `looking` and `onScreen()` all go through `conversationOnScreen`; `clearUnread(` appears in ChatApp only inside `readChannel` and the server-wide mark; the server menu's `markRead` calls `api.markServerRead`.
  Also: `openDM` and `openGroup` no longer call `readConversation` themselves; every place that reads server notices because they are open asks whether the conversation pane is showing.
  In `useServers.test.ts`: `choosing where to land does not mark it read` and `opening a channel does not mark it read by itself`; the second replaces today's `opening a channel clears its unread count`.
- [ ] **Step 4: Run** the files → FAIL.
- [ ] **Step 5: Implement.** `selectLanding` and `openChannel` stop calling `clearUnread`. `onScreen()` returns `conversationOnScreen(...)`; `lookingAt(kind, id)` and the channel handler ask it, with `appFocused`. One watcher on the conversation on screen while the window is in front (a string key, `immediate`) reads it: `readChannel` for a channel, `readConversation` for a chat. It is the only place that reads by looking: it replaces the "an alert is seen" watcher, the chat and channel branches of the `appFocused` watcher, and the explicit calls in `openDM` and `openGroup`, so one opening is one request. A channel message that lands on screen calls `readSync.soon('channel', id)`; elsewhere `markUnread(id, mention)`, where `mention` comes from the classification already made there. Server notices have no `ConvRef`, so they keep their own calls, each with `(!isMobile.value || mobileNav.onConversation.value)` added. "Has unread" for the two server menus becomes `serverUnread(sid) > 0`, so the entry works for a server not opened yet. Mark as read on a category reads each of its channels; on a server it calls `markServerRead` once and clears the counts here.
- [ ] **Step 6: Run** the three files and `npx vitest run src` → PASS. `npx vue-tsc --noEmit` → no output.
- [ ] **Step 7: Commit** `Mark channels read on the server, and only when they are on screen`.

### Task 4: When the list is asked for, and the 99+

**Files:**
- Modify: `src/views/ChatApp.vue:3508, 5263, 6211, 6522`, and one watcher on `useSocket().connState`
- Test: `src/views/__tests__/chatAppChannelRead.test.ts`

**Interfaces:**
- Consumes: `loadChannelCounts` from Task 2.

- [ ] **Step 1: Write the failing tests** (source): the list is asked for after `loadServers()` settles at sign-in, when `connState` goes back to `'connected'` after having been connected once, and after `refreshServerAccess` and a join; both badges for channels and servers pass `:cap="BADGE_CAP"`.
  `the list never puts a count on the channel you are reading`: ChatApp calls `loadChannelCounts` from one function only, which reads the channel on screen again after the answer (window in front).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `refreshChannelCounts(): Promise<void>` in ChatApp as that one function. After a reconnect wait a random 0 to 3 s before asking, so a server restart does not bring everybody's list at once. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Ask for channel counts at sign-in and after a reconnect`.

### Task 5: See it work

**Files:**
- Create: `scripts/channel-unread.e2e.mjs`, following `scripts/chat-switch.e2e.mjs` for how it starts, seeds and signs in; two browsers, at 1280×800 and 390×844, at the same time.

- [ ] **Step 1: Write the script.** At both sizes: a message in a channel of a server that was never opened puts a count on its icon; reload → the count is still there; open the channel → gone; reload → still gone. A second signed-in window of the same account shows it gone after its own reload. At 390 only: open a direct message, a group and a channel in turn, go back, let someone write there → a count each time, and the server says 1. Opening a server without tapping a channel leaves the landing channel's count.
- [ ] **Step 2: Run** it on the finished code → all lines `ok`. To know the script can fail, take the phone condition out of `conversationOnScreen` for one run: the 390 lines about going back must say FAIL. Put it back.
- [ ] **Step 3: Run the whole suite** in parallel parts on separate `sykord_e2e_phone_*` databases, plus both typechecks → no failures other than `music/__tests__/publisher.live.test.ts`, which needs a package this PC does not have.
- [ ] **Step 4: Commit** `Check channel counts end to end`.

## Not in this plan

Clearing a badge on your other devices at once, `@everyone` in a group counting as a mention, and unread marks for the chat inside a voice channel. All three wait for the owner's yes or no.
