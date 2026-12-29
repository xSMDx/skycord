# The conversation on a phone Implementation Plan (slice 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, a chat reads as bubbles and a channel as rows, a message is answered with a swipe to the left, and holding one shows what people do most.

**Architecture:** `MessageItem.vue` keeps one markup and gets a bubble look from a class the list hands it, so attachments, previews, invites and reactions stay one implementation. One gesture handler on the list, not one per message, drives the swipe with the pure rules in `replySwipe.ts`. The message sheet and the attach sheet are the app's own menu with other rows in it.

**Tech Stack:** Vue 3, TypeScript, `src/motion`, `BottomSheet.vue`, vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (picks 1, 2 and 9; "Conversation"; "Attachments"; "Motion")

**Needs:** link previews (in main as `a25c2b0`), slice 4 (the call bar already makes way for the keyboard). Last in the order.

## For the owner to decide or overrule

- **Compact stays compact.** Somebody who chose the single-line look in Appearance gets rows in chats too, not bubbles.
- **Edit happens in the message box.** Today the message itself turns into a field with "esc to cancel", which a phone cannot press. On a phone the text goes back into the box under a strip that says "Editing", with a cross to cancel, as the mock says.
- **A line that says New** where you left off, on phones only for now. Skycord has none today.
- **With reduced motion** the message does not move under the finger; the arrow still shows, and letting go past it still replies.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- The computer does not change by one class, attribute or text: everything here is behind `isMobile` (768px and below). `chat-scroll.e2e.mjs` and the previews' own tests pass as they did before the slice.
- `toClientMessage` in `ChatApp.vue` stays as it is. On the server only the last message's id is added to the two lists (Task 3); a client on an older server keeps the line it has.
- The outer 24px on both sides belong to the back swipe and to Android. No swipe starts there.
- Everything a swipe does is also in the message's sheet.
- Invoke the `applying-motion-taste` skill before writing any of this, and run its pre-flight before handing over.
- Touch targets ≥44px. Text inputs are 16px. Text goes through `renderMessage` as today; no new `v-html`.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Message | drag to the left | follows the finger to 56px, then gives 0.4 of what it is pulled | none while held | none | stays put |
| Arrow | the same drag | opacity 0 → 1 and .6 → 1 by 56px; turns the accent colour at 56px, with one short buzz | none while held | none | shown at once at 56px |
| Message | let go | back to 0 | 500/40 (picked) = `PALETTE.highlight` | none | none |
| New message | arrives | as today | today's | today's | today's |
| Strip over the box (reply, editing) | shows, goes | as the reply strip does today | today's | none | today's |
| Message box | grows to five lines; keyboard | changes at once | none | none | same |

**Taste vs project:** none. The box does not glide its height (the owner's ruling for this redesign).

## Review Focus

1. A bubble that holds only a picture, only a preview, only an invite card, one giant emoji, a code block with long lines, or a 60-letter word: nothing sticks out of the bubble or the screen, and an emoji alone has no bubble. (Task 1)
2. A swipe that starts on a picture, a link, a video's slider, a code block that scrolls sideways, or a reaction: a swipe does not open the thing it started on, and what scrolls or slides itself keeps the finger. (Task 2)
3. A message is deleted, or a new one arrives and the list scrolls, while a finger holds it: no arrow stays on screen and nobody replies to the wrong one. (Task 2)
4. Editing, then swiping another message to reply, or leaving the chat and coming back: the draft that was in the box before the edit is still there. (Task 3)
5. Your own bubble in every built-in theme and with any accent the member picks: text, time and links stay readable (4.5 to 1; the time 3 to 1). (Task 1)

---

### Task 1: Bubbles in chats

**Files:**
- Create: `src/composables/messageLook.ts`
- Modify: `src/components/chat/MessageList.vue` (`rows`), `src/components/chat/MessageItem.vue`, `src/components/chat/AttachmentList.vue` (phone width), `src/composables/useAppearance.ts` (one colour), `src/views/ChatApp.vue` (the prop)
- Test: `src/composables/__tests__/messageLook.test.ts`, `src/components/chat/__tests__/bubbleSource.test.ts`, the contrast test that covers the themes today

**Interfaces:**
- Produces:
  ```ts
  // messageLook.ts — pure
  /** Bubbles in a chat between people on a phone, rows everywhere else and for whoever chose Compact. */
  export const usesBubbles: (o: { phone: boolean; kind: 'dm' | 'group' | 'channel'; layout: MsgLayout }) => boolean
  /** Where a message stands among its neighbours from the same author; the list already groups them by seven minutes. */
  export const bubblePlace: (o: { consecutive: boolean; nextConsecutive: boolean; own: boolean; group: boolean }) => { first: boolean; last: boolean; face: boolean; name: boolean }
  /** What is in the bubble decides its edge: 'media' has no padding, 'bare' has no bubble (emoji alone). */
  export const bubbleFill: (m: { text: string; media: number; files: number; cards: number }) => 'text' | 'media' | 'bare'
  ```
- `MessageItem.vue` gains `bubble?: ReturnType<typeof bubblePlace> | null` (default null: a row, as today). `MessageList.vue` gains `kind: 'dm' | 'group' | 'channel'`.

- [ ] **Step 1: Write the failing tests.** `usesBubbles`: a phone's DM and group → true; a channel, a computer, Compact → false. `bubblePlace`: a face and a name only for others in a group, the name on the first, the face on the last. `bubbleFill`: a photo alone → `media`; a photo with words → `media` for the photo, text under it; 😀 alone → `bare`. Source: without `bubble` the markup and classes are what they were (a snapshot of today's class list); reactions, previews and cards are the same elements in both looks. Contrast: `--bubble-own` against `--text-1`, `--text-link` and the time, for every built-in theme and the accents the contrast test already runs.
- [ ] **Step 2: Run** `npx vitest run src/composables/__tests__/messageLook.test.ts src/components/chat` → FAIL.
- [ ] **Step 3: Implement.** From the mock: 80% of the width at most (75% for media), 7px 11px inside, 12px corners with 4px at the foot of the last one on the author's side, 1.5px between messages and 8px before a new author, 12px at the sides, faces 28px at the foot of a group's last bubble. Others' bubbles `--bg-chatbar`; your own `--bubble-own`, mixed from the accent and `--bg-chatbar` in `useAppearance`, corrected for contrast the way that file corrects the accent. The time stands at the end of the last line, 11px, over the corner of a picture on the scrim the video tiles use; "(edited)" and the pin in front of it. A failed message keeps its red text and says "Not sent". A quoted message is a block inside the bubble. Call lines, joins and day dividers stay full width.
- [ ] **Step 4: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS. **Step 5: Commit** `Show a phone's chats as bubbles`.

### Task 2: Swipe to reply

**Files:**
- Create: `src/composables/replySwipe.ts`
- Modify: `src/components/chat/MessageList.vue`, `src/components/chat/MessageItem.vue` (the arrow and the part that moves)
- Test: `src/composables/__tests__/replySwipe.test.ts`, `src/components/chat/__tests__/replySwipeSource.test.ts`

**Interfaces:**
- Consumes: `CLAIM_AFTER`, `EDGE`, `inDeadEdge` from `rowSwipe.ts`; `createSpring`, `PALETTE.highlight`; the list's `reply` event.
- Produces:
  ```ts
  export const REPLY_AT = 56
  /** Where a message is drawn for a finger that has gone `dx`: never to the right. */
  export const replyAt: (dx: number) => number
  /** 0 → 1 as it nears REPLY_AT: the arrow's opacity, and its size from .6. */
  export const replyReady: (dx: number) => number
  /** Things that want the finger themselves: a slider, a field, anything that scrolls sideways and can. */
  export const keepsFinger: (target: Element) => boolean
  ```

- [ ] **Step 1: Write the failing tests.** `replyAt`: -30 → -30, -56 → -56, -156 → between -56 and -96, +40 → 0. A drag needs more than 10px sideways and more sideways than up and down; to the right it is never claimed, so the back swipe and scrolling are untouched. Released at 55 → nothing, at 56 → one reply; a flick shorter than 56 → nothing (the picked feel counts distance, not speed). `keepsFinger`: `input[type=range]`, `video`, a `pre` wider than its box, not a `pre` that fits. Source: nothing is claimed while a field is open for editing, on a call line, or where `canSend` is false; the click after a swipe is swallowed; `pointercancel`, a second finger and the message leaving the list all put it back.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** One listener set on the list; it finds the message by `data-msg-id`, and holds the element, not the index. `touch-action: pan-y` on the phone's list. `navigator.vibrate?.(8)` once each time 56px is crossed going out. The arrow: 32px, on the right where the message was, `--active-bg`, then `--accent`. Replying goes through today's `reply`, then puts the caret in the box.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Swipe a message to the left to reply`.

### Task 3: Holding a message, and editing it

Also here, from slice 2's review: a last message that was edited or deleted stays on its chat's row until the list is asked for again. The row follows it, on the computer too: both lists carry the last message's id, and an edit or a deletion of that one changes the line (a deletion asks for that chat's last message).

**Files:**
- Modify: `server/controllers/conversationsController.ts` (the id beside the last message), `src/composables/lastLine.ts`
- Modify: `src/composables/contextMenus/messageMenu.ts`, `src/views/ChatApp.vue` (`openCtx`, `handleCtxEdit`, the draft), `src/components/chat/MessageInput.vue` (the strip)
- Create: `src/composables/editInBox.ts`
- Test: `src/composables/contextMenus/__tests__/messageMenu.test.ts`, `src/composables/__tests__/editInBox.test.ts`

**Interfaces:**
- Produces:
  ```ts
  /** The phone's order: Reply, Copy Text, Pin; Edit and Delete on your own; the rest behind More. */
  export const buildPhoneMessageMenu: (s: MessageMenuState, h: MessageMenuHandlers) => MenuItem[]

  // editInBox.ts
  export interface BoxEdit { messageId: string; conv: string; draftBefore: string }
  export const startEdit: (conv: string, m: { id: string; content: string }, draft: string) => { edit: BoxEdit; text: string }
  /** Sent, cancelled, or the message went away: the draft that was there comes back. */
  export const endEdit: (edit: BoxEdit) => string
  ```

- [ ] **Step 1: Write the failing tests.** The menu: a row the server would refuse is left out, as on the computer; Add Reaction is not listed, because the strip of reactions sits above the list; More holds View Reply Chain, Remove previews and Copy Message ID, and is left out when it would be empty; every action of the computer's menu is somewhere in the phone's (compared with `buildMessageMenu`, so a new one cannot be forgotten). Editing: sending goes through today's edit call; an empty text does not delete the message; another chat has its own draft. The row: an edit of the last message changes its text and keeps who wrote it; an edit of an older one changes nothing; deleting the last one shows the one before it; without an id from the server nothing changes.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** The strip says "Editing" where the reply strip says "Replying to", with a 44px cross; Android's back leaves editing before it leaves the chat.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Put a phone's message menu in the order it is used`.

### Task 4: The box, attaching, and where you left off

**Files:**
- Modify: `src/components/chat/MessageInput.vue`, `src/components/chat/AttachmentTray.vue`, `src/components/chat/MessageList.vue` (`rows`, the jump pill), `src/views/ChatApp.vue`
- Create: `src/composables/newLine.ts`
- Test: `src/composables/__tests__/newLine.test.ts`, `src/components/chat/__tests__/phoneComposerSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  /** The first message you had not read when you opened the chat: `unread` back from the newest, your own not counted. Null when nothing was unread or it is older than what is loaded. */
  export const newLineAt: (messages: readonly { id: string; authorId: string; kind?: string }[], unread: number, me: string) => string | null
  ```

- [ ] **Step 1: Write the failing tests.** `newLineAt`: three unread → before the third from the end; your own and call lines are skipped as the server's count skips them; more unread than loaded → null until the older page is there. The line stays where it is while you read, goes when you send or leave, and does not move for a message that arrives. Source: the box is 16px text in a 44px field with 22px corners, five lines at most, then it scrolls; Send is 48px.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The unread count is taken in `openDM`, `openGroup` and `selectChannel` before the chat is marked read. The clip opens a `BottomSheet`: Photos and videos (`accept="image/*,video/*"`), Camera (`capture="environment"`), File, and one line with the limits from `attachLimits`; the files go to today's `pickFiles` path. The strip of picked files keeps its controls. The jump pill is 44px, 12px from the right, above the box, with the count of what arrived.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Make the message box and attaching fit a thumb`.

### Task 5: The whole thing in the real app

**Files:**
- Create: `scripts/phone-conversation.e2e.mjs`, on `scripts/lib/e2eApp.mjs`

- [ ] **Step 1: Write the script** (about a minute; 360, 390 and 430 wide in both themes side by side, 390 with reduced motion): a chat of each kind of message from Review Focus 1, none wider than 80% and nothing scrolling sideways; a channel still in rows; a swipe of 40px does nothing, of 70px replies to that message, from the first and last 24px does nothing, up and down scrolls; a swipe on a picture does not open it; hold → react, reply, edit, delete; editing keeps the draft; the New line after three messages from somebody else, gone after sending; attach by each way in with a stubbed picker; the keyboard (a stubbed `visualViewport`) with the newest message in view and nothing covered; opening a chat still lands at the newest message or where it was left; at 1280, screenshots before and after are the same.
- [ ] **Step 2: Run** it, with `chat-scroll.e2e.mjs` and `channel-unread.e2e.mjs`; look at the pictures; then the whole suite in parallel parts and both typechecks.
- [ ] **Step 3: Commit** `Check a phone's conversation end to end`.
- [ ] **Step 4: On a real Android phone, before any release:** the owner tries the swipe, the buzz, the camera, and the keyboard's own picture button. None of them can be proven headless.

## Not in this plan

Pulling a picture down to close the viewer (the viewer is shared with the computer and has its own motion), voice messages, and bubbles on the computer.
