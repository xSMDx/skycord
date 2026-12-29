# Chat rows on a phone Implementation Plan (slice 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, a row in the chat list says who wrote last, what and when, whether you were mentioned, who is typing and who is in a voice room, and it swipes: left for Mute and Pin, right to mark it read.

**Architecture:** One pure module turns a chat into the line under its name, one pure module decides where a dragged row comes to rest, and one component draws the row. `ChatApp.vue` keeps today's rows for the computer and mounts the new one on a phone. The data is already sent by this branch's server; the client starts keeping it.

**Tech Stack:** Vue 3, TypeScript, `src/motion` (`createSpring`), vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` ("Screens, Chats", picks 3 and 12, "Motion")

## For the owner to decide or overrule

- **Swipe right only works on a chat with something new.** The mock also offered "Unread" on a chat you had read. The server has no way to mark a chat unread, so that half is left out.
- **How the row settles after a swipe: 300/30** (my pick, the same spring the tabs use). It was in the mock you tried, but the page did not ask about it.
- **Typing shows for chats with one person only.** The server sends typing to one person; groups wait for your yes.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Do not touch `src/components/chat/MessageItem.vue`, `server/models/Message.ts` or `server/controllers/messagesController.ts`: the link previews work owns them.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- The computer's rows do not change: the new row is behind `isMobile` (768px and below).
- Invoke the `applying-motion-taste` skill before writing the row, and run its pre-flight before handing over.
- Touch targets ≥44px. Text is escaped by Vue, never `v-html`.
- Everything a swipe does is also in the row's long-press menu, so nothing is hidden behind a gesture.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Row | drag sideways | follows the finger 1:1, resists past -144px and past 84px | none while held | none | same |
| Row | let go | rests at 0 or -144px, taking over the finger's speed | 300/30 **(my pick)** = `PALETTE.tabs` | none | jumps |
| Mute, Pin, Read | shown under the row | uncovered by the row, no motion of their own | none | none | same |
| Row | press | background only, at once | none | none | same |
| Badge | count changes | as `UnreadBadge` does today | `PALETTE.badge` 520/46 | none | changes |

**Taste vs project:** none.

## Review Focus

1. A swipe that starts as a scroll, or a scroll that drifts sideways: the list scrolls and no row moves. (Task 2)
2. A swipe ends on the row: the chat must not open, and the long-press menu must not appear half a second later. (Task 2)
3. The left 24px of the list: nothing on the list owns that edge, but Android's own back does. A row does not start moving from there, or from the last 24px on the right. (Task 2)
4. A row is open and a message arrives that moves it to the top, or it is closed or muted from another device: no row stays open on the wrong chat. (Tasks 2 and 3)
5. The last message is a mention, a photo with no text, a call line, a thousand characters, or from someone who has left the group: the line is one line and reads like a sentence. (Task 1)

---

### Task 1: The line under the name

**Files:**
- Create: `src/composables/chatLine.ts`
- Modify: `src/types/index.ts` (or wherever `DM` and `Group` live), `src/composables/useApi.ts` (the types of the two lists), `src/views/ChatApp.vue` (`mergeDMs`, the DM list loader, `loadMyGroups`, `onDirectMessage`, `onGroupMessage`, and where your own message is sent)
- Test: `src/composables/__tests__/chatLine.test.ts`, `src/views/__tests__/chatAppLastLine.test.ts`

**Interfaces:**
- Consumes: from the server, `lastAuthorId` on `GET /conversations/dms`; `lastMessage`, `lastAttachments`, `lastAuthorId`, `lastAuthorName`, `lastSystem`, `mentions` on `GET /conversations/groups`. `previewText` in `src/utils/attachments.ts`.
- Produces:
  ```ts
  // On DM and Group, all optional:
  lastAuthorId?: string | null
  lastAuthorName?: string | null   // Group only
  lastSystem?: string | null       // Group only: which kind of system line it was (a call, a rename, someone joining)
  mentions?: number                // Group only

  // chatLine.ts — pure
  /** "You: ", "Sam: " or nothing, then the text on one line with mentions drawn as names. */
  export const chatLine: (c: {
    text: string; authorId?: string | null; authorName?: string | null
    me: string; group: boolean; system?: boolean
  }) => { who: string; text: string }
  /** 14:05 today, Yesterday, Tue within six days, then 12 Dec, and 12 Dec 2025 in another year. Empty for 0. */
  export const rowTime: (ts: number, now: number) => string
  ```

- [ ] **Step 1: Write the failing tests** for `chatLine`:
  - `yours starts with You` — author is me → `who: 'You: '`, in a chat and in a group
  - `one person needs no name` — `group: false`, author is not me → `who: ''`
  - `a group names the speaker by first name` — `Sam Vale` → `who: 'Sam: '`
  - `a group speaker nobody can name gets none` — `authorName` null → `who: ''`
  - `a call or a rename has no speaker` — `system: true` → `who: ''`
  - `mentions are names` — `hi <@sam>` → `hi @sam`; `<@&mods>` → `@mods`, bold, code and time tokens as plain text: `stripMarkers` in `src/utils/richText.ts` already does this, use it
  - `line breaks and runs of spaces become one space`
  - and for `rowTime`, with a fixed `now`: today, yesterday across midnight, five days ago, seven days ago, last year, `0`.
- [ ] **Step 2: Write `chatAppLastLine.test.ts`** (reads the source, as its neighbours do): the DM loader and `loadMyGroups` keep the new fields; both live handlers set `lastAuthorId` together with `lastMsg`; sending sets it to your own id; a group message that mentions you while it is not on screen adds to `mentions`, and `readConversation` clears it.
- [ ] **Step 3: Run** both → FAIL. **Step 4: Implement.** One function in ChatApp writes a row's last message, `noteLast(row, payload)`, and every place that sets `lastMsg` today goes through it. **Step 5: Run** both, `npx vitest run src`, `npx vue-tsc --noEmit` → PASS.
- [ ] **Step 6: Commit** `Keep who wrote last in each chat`.

### Task 2: A row that swipes

**Files:**
- Create: `src/composables/rowSwipe.ts`, `src/components/phone/PhoneChatRow.vue`
- Test: `src/composables/__tests__/rowSwipe.test.ts`, `src/components/phone/__tests__/phoneChatRowSource.test.ts`

**Interfaces:**
- Consumes: `project`, `rubber` from `src/composables/sheetDrag.ts`; `createSpring` and `PALETTE.tabs` from `@/motion`; `chatLine`, `rowTime` from Task 1.
- Produces:
  ```ts
  // rowSwipe.ts — pure
  export const REST = -144          // two 72px buttons
  export const READ_AT = 60         // px to the right that mark it read
  export type Claim = 'undecided' | 'row' | 'scroll'
  /** 10px decides. Sideways wins only when it is the larger, and only in a direction this row offers. */
  export interface RowCan { read: boolean; act: boolean }   // act: Mute and Pin are offered
  export const claim: (dx: number, dy: number, open: boolean, can: RowCan) => Claim
  /** Where the row is drawn for a finger that would put it at x. */
  export const rowAt: (x: number, can: RowCan) => number
  /** Where it goes when let go at x with speed v px/s. */
  export const settle: (x: number, v: number, can: RowCan) => { to: 0 | -144; read: boolean }

  // PhoneChatRow.vue
  props: {
    id: string; name: string; time: string; who: string; line: string
    unread: number; mentions: number; muted: boolean; pinned: boolean
    typing: boolean; room: string | null; inCall: boolean; active: boolean; open: boolean
    actions: boolean   // false for a server's own messages: no Mute, no Pin, no swipe to the left
  }
  emits: { select: []; menu: [MouseEvent]; mute: []; pin: []; read: []; open: [boolean] }
  slots: { face }
  ```
  `open` says whether this row's buttons are uncovered. The parent holds which one is, so there is never more than one.

- [ ] **Step 1: Write the failing tests** for `rowSwipe`: 9px decides nothing; 12 across and 8 down is the row's; 8 across and 12 down is a scroll; to the right with nothing unread on a closed row is not the row's; to the right on an open row closes it; past -144 it resists and never passes -220; let go at -80 at rest → open; at -40 at rest → closed; a flick left from -30 → open; at 61 when it can be read → `read: true, to: 0`; at 61 when it cannot → closed and not read; to the left on a row without actions is not the row's, and a flick left there → closed.
- [ ] **Step 2: Write the failing source test:** the row is a real `<button>` with the name first in its accessible name, then what the marks say in words ("3 unread", "mentioned", "muted", "pinned", "in Lounge"); Mute, Pin and Read are buttons, `inert` while covered; `touch-action: pan-y` on the row; the drag ignores a mouse and a start in the outer 24px on either side; a finished drag swallows the click that follows it; every spring is `PALETTE`; a watcher on `open` closes the row when the parent says so.
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement** the look from the mock: 66px high, a 48px face, name 16/600 in `--text-strong`, time 12px, the line 14px in `--text-3` (`--text-1` when unread), one line each, cut with an ellipsis. Unread: the time in the accent colour. Muted: the name in `--text-2`, the count grey (`UnreadBadge` `muted`). Order on the right: room in green with a small speaker, a phone when there is a call in the chat, the pin (only when nothing is unread), `@` when mentioned, the count capped at 99. Typing replaces the line with "typing" and three dots, still under reduced motion. The moving part has an opaque background, so the buttons never shine through.
  A drag that is claimed cancels the pending long press: look at how `useLongPress.ts` gives up at 10px and make sure it still does.
- [ ] **Step 5: Run** both → PASS. **Step 6: Commit** `Add the phone's chat row`.

### Task 3: Rows in the list

**Files:**
- Modify: `src/views/ChatApp.vue` (the conversation list at `:6262-6334`)
- Create: `scripts/phone-chat-rows.e2e.mjs`, following `scripts/chat-switch.e2e.mjs`
- Test: `src/views/__tests__/chatAppPhoneRows.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `convActions.setMute`, `convActions.setPinned`, `readConversation`, `readNotices`, `openConversationMenu`, `typingUsers`, `convHasCall`, `voiceActivityByServer`.
- Produces: `const roomOf = (userId: string): string | null`, the name of the voice room a person is in, when it is one you can see and its server is loaded.

- [ ] **Step 1: Write the failing source test:** a phone draws `PhoneChatRow` for all three kinds of chat (person, group, a server's own messages) and a computer draws none; one `openRow` ref, cleared when the list is left, when the row's chat goes away and when another is opened; tapping anywhere else while a row is open only closes it; Mute on the swipe is `'forever'`, and on a muted chat it unmutes; a server's own messages offer neither Mute nor Pin, so they only swipe right.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** The list's order, pins and hidden chats stay as `conversations` has them. **Step 4: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS.
- [ ] **Step 5: Write the script** (about a minute; 360, 390 and 430 wide in Dark and Light, side by side), with real touch events: a swipe left rests at 144 and shows Mute and Pin; each works and survives a reload; a swipe right on an unread chat clears it on the server too; a vertical drag scrolls and moves no row; a swipe does not open the chat; a tap does; a long press opens the menu and nothing else; a second row's swipe closes the first; the line says "You:" after sending from a second window; a very long name and a very long line stay on one line each; nothing scrolls sideways; at 1280 the list is as before.
- [ ] **Step 6: Run** it → all `ok`, look at the six screenshots, then the whole suite in parallel parts and both typechecks.
- [ ] **Step 7: Commit** `Use the new rows in the phone's chat list`.

## Not in this plan

Typing in groups and marking a chat unread both need the server. "Live now" at the top of the list is slice 4. The long-press sheet's new look comes with slice 5; until then a long press opens today's menu.
