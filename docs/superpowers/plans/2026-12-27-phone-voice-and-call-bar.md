# Live now and the call bar Implementation Plan (slice 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, the call you are in sits at the bottom with its microphone and Leave under your thumb, and the rooms people are talking in stand at the top of Chats with a Join button.

**Architecture:** The bar replaces `ReturnToCallBar` and is shown by the same rule (`returnBarShown`). It is one element at app level that rests on whatever is at the bottom, the tabs or the composer, and both screens keep its height free. While the keyboard is open it is put away and a chip in the conversation's header stands in for it. "Live now" draws the rooms the Voice tab of slice 3 already works out (`voiceRooms`).

**Tech Stack:** Vue 3, TypeScript, `src/motion`, vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (picks 4 and 5; "A call, everywhere"; "Motion")

**Needs:** slice 3 (`PhoneTabBar`, `voiceRooms`, `PhoneVoiceTab`).

## For the owner to decide or overrule

- **Leave on the bar works at once, with no "are you sure".** The call screen's Leave does the same today.
- **How the bar goes away for the keyboard: 315/32** (my pick; the approved list has no value for it).
- **The room you are in is not in "Live now".** The bar already shows it.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Do not touch `src/components/chat/MessageItem.vue`, `server/models/Message.ts` or `server/controllers/messagesController.ts`: the link previews work owns them.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- The phone call screen (`PhoneCallScreen.vue`, 2026-10-25) stays as built. This slice only changes how it is folded away and brought back.
- The bar shows on a touch phone only (`noPushToTalkKey`), as today's does. The computer does not change.
- In a call, back never leaves the app: Android silences the microphone of an app in the background.
- Invoke the `applying-motion-taste` skill before writing the bar, and run its pre-flight before handing over.
- Touch targets ≥44px. The composer never changes height by animation.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Call bar | joining; folding the call screen away | y 100% → 0 | `PALETTE.toast` 280/24 | none | shown at once |
| Call bar | leaving | y 0 → 100% and gone | `PALETTE.toast` 280/24 | none | gone at once |
| Call bar | keyboard opens, closes | down as the chip fades in, and back | 315/32 **(my pick)** | none | swaps |
| Call bar | a conversation is pushed or popped | its resting height follows the pane (`--m`), so it travels with the finger | none of its own | none | jumps |
| Microphone, Leave | press | 1 → .94 at once, then back | `PALETTE.press` 550/30 | none | no scale |
| Speaking dot | someone talks | as today | today's | none | no motion |

**Taste vs project:** none beyond the blur left out on phones (pick 15).

## Review Focus

1. The join fails, or the server refuses it: today's bar turns red and says why. The new one must too, with Leave as the way to dismiss it and no working microphone button. (Task 1)
2. Leave is pressed twice quickly, or the bar leaves while a finger is on it: whatever slides into that place, a tab or Send, must not get the press. (Task 1)
3. A server muted you, or push to talk is on: the microphone button shows the same state as the call screen's and does not pretend to unmute. (Task 1)
4. The keyboard opens in a call: the newest message stays in view, the chip shows time and microphone, and nothing covers the composer. (Task 2)
5. The connection strip, the call bar, the tabs and the safe area at once on a 320px screen, in portrait and on its side: the list still has room, and its last row scrolls clear. (Tasks 2 and 4)

---

### Task 1: The bar

**Files:**
- Create: `src/components/voice/phone/PhoneCallBar.vue`
- Delete: `src/components/voice/phone/ReturnToCallBar.vue`, once Task 2 has moved the last use
- Test: `src/components/voice/__tests__/phoneCallBarSource.test.ts`

**Interfaces:**
- Consumes: `formatElapsed`, `useSelfAudio`, `voice.connectedAt`.
- Produces:
  ```ts
  // PhoneCallBar.vue
  props: {
    name: string; talking: boolean; startedAt: number | null; failure?: string | null
    people: { id: string; name: string; avatar: string }[]   // at most 3 faces, then +N
    muted: boolean; micLocked: boolean                        // locked: the server muted you, or there is no microphone
  }
  emits: { open: []; mic: []; leave: [] }
  ```

- [ ] **Step 1: Write the failing source test.** Three buttons side by side, none inside another: the name part (opens the call screen, "Return to call: Lounge, 12:04"), the microphone (`aria-pressed`, "Mute" or "Unmute"; disabled with the reason when `micLocked`), and Leave ("Leave call"). Each ≥44px. On `failure` the bar is `role="status"`, red as today, with the reason in place of the time and no microphone. After Leave is pressed the bar ignores presses until it is gone, and what lies under it cannot be pressed for 300ms.
- [ ] **Step 2: Run** `npx vitest run src/components/voice` → FAIL.
- [ ] **Step 3: Implement** the mock's look: 52px, a green-tinted ground in both themes (contrast of name and time ≥4.5:1, measured), faces, name 14/600, time 12px in `--green-text` with tabular figures, the mic and Leave 44px each at the right.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Add the phone's call bar`.

### Task 2: At the bottom, and out of the way of the keyboard

**Files:**
- Modify: `src/views/ChatApp.vue:915, 5729, 6105-6115, 7347-7360`, the phone's conversation header
- Create: `src/composables/callBarPlace.ts`
- Test: `src/composables/__tests__/callBarPlace.test.ts`, `src/views/__tests__/chatAppCallBar.test.ts`

**Interfaces:**
- Consumes: Task 1; `returnBarShown`, `showPhoneCall`, `vLeave`, `useSelfAudio`, `keyboardOpen`, `mobileNav.progress`.
- Produces:
  ```ts
  // callBarPlace.ts — pure
  /** How far above the bottom edge the bar rests: on the tabs at m = 0, on the composer at m = 1, and in between while the pane is dragged. */
  export const callBarBottom: (m: number, tabs: number, composer: number) => number
  /** Which of the two stands in for the call. */
  export const callPlace: (s: { shown: boolean; keyboard: boolean; onConversation: boolean }) => 'bar' | 'chip' | 'none'
  ```

- [ ] **Step 1: Write the failing tests.** `callBarBottom`: 0 → tabs, 1 → composer, .5 → halfway, clamped outside 0..1. `callPlace`: the keyboard up in a conversation → `chip`; the keyboard up on a list (search) → `none`; otherwise the bar. Source: `.app` no longer steps down by `--call-bar-h`; both lists and the thread keep the bar's height free below them; the composer's height is measured with a `ResizeObserver`, since it grows with the text; the chip is a button with the time and the microphone's state that opens the call screen.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** The thread stays at its newest message when the bar comes or goes, by the same path that holds it for the keyboard today. **Step 4: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS. Delete `ReturnToCallBar.vue` and move what its tests pinned.
- [ ] **Step 5: Commit** `Move the running call to the bottom on phones`.

### Task 3: Live now

**Files:**
- Create: `src/components/phone/PhoneLiveNow.vue`
- Modify: `src/views/ChatApp.vue` (under the Chats header), `src/components/phone/PhoneVoiceTab.vue` if both need one piece
- Test: `src/components/phone/__tests__/phoneLiveNowSource.test.ts`

**Interfaces:**
- Consumes: `VoiceRoomRow`, `voiceRooms` from `phoneTabs.ts` (slice 3).
- Produces: `PhoneLiveNow.vue`, props `{ rooms: VoiceRoomRow[]; liveId: string | null }`, emits `join: [id]`, `people: [id]`.

- [ ] **Step 1: Write the failing test:** nothing is drawn when no room has people, so the list does not start with an empty heading; your own room is left out; the row scrolls sideways by itself and does not start a chat row's swipe or the edge swipe; a room's name opens who is inside, Join joins; a locked room is not shown.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the mock's cards: 12px corners, faces 30px, room name 14/600 and the server's name 12px, Join 44px high. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Show the rooms people are in above the chats`.

### Task 4: See it work

**Files:**
- Create: `scripts/phone-call-bar.e2e.mjs`, following the headless call harness in `scripts/` (fake devices) and `scripts/chat-switch.e2e.mjs`

- [ ] **Step 1: Write the script** (about a minute; 320, 360, 390 and 430 wide in Dark and Light, side by side; one at 844×390):
  - join from Live now, fold the call screen: the bar rests on the tabs; open a chat: it rests on the composer; drag the pane halfway: it is in between
  - the microphone on the bar and on the call screen always agree; Leave ends the call for the other person too, and a second press right after does nothing to what is under it
  - open the keyboard (a stubbed `visualViewport`): the chip is there, the bar is not, and the newest message is in view
  - a join that fails shows why, and Leave clears it
  - back in a call on Chats stays and says why
  - with the connection strip up nothing overlaps, and the last row of every list scrolls clear
- [ ] **Step 2: Run** → all `ok`; look at the screenshots. Then the whole suite in parallel parts and both typechecks.
- [ ] **Step 3: Commit** `Check the call bar end to end`.
- [ ] **Step 4: On a real phone, before any release:** the owner's first look at a call with the keyboard open, and at the bar with Android's gesture strip under it.
