# You, settings and the first run Implementation Plan (slice 7)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, every setting is one tap from the You tab, and somebody who has just signed up always sees what to do next.

**Architecture:** The list of settings pages moves out of `SettingsModal.vue` into a small module, so the You tab can show it and open the settings straight at a page; back returns to You. The pages themselves stay as they are. An empty account gets its next steps as buttons on Chats, and a list that is loading shows its own shape.

**Tech Stack:** Vue 3, TypeScript, `src/motion`, vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (pick 11; "You"; "States"; "Motion")

**Needs:** slice 3 (`PhoneYouTab`, `PhoneNoServers`, the tabs).

## For the owner to decide or overrule

- **Log Out asks first, on a phone.** Today it signs out at one tap; in the You tab it sits under a thumb that scrolls.
- **The words on an empty account** (Task 3) are mine.
- **"Join calls with my mic on"** is the microphone button of today's user panel under a name that says what it does (pick 11). Whether it should be kept from one start of the app to the next is not asked here: it is today's behaviour either way.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider. In the app it is "private music db".
- The computer does not change: every new branch is behind `isMobile` (768px and below).
- Invoke the `applying-motion-taste` skill before writing any of this, and run its pre-flight before handing over.
- Touch targets ≥44px. Text inputs are 16px.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| A settings page | tap a row; back; edge swipe | x 100% → 0 and back, over You | `PALETTE.page` 260/30 | none (pick 15) | at once |
| Status sheet | tap Status | as every sheet | `PALETTE.sheet` 315/21 | none | at once |
| Switches | tap | as `ToggleSwitch` does | today's | none | today's |
| Loading rows | list is loading | the sheen `Skeleton` has | today's | none | still |
| Rows that replace them | list is there | at once | none | none | same |

**Taste vs project:** none beyond the blur left out on pages (pick 15).

## Review Focus

1. The settings are opened at a page from somewhere else (a server's "voice settings", a notice, a theme link) while another tab is up: back returns to where the person was, not to You. (Task 1)
2. The window is made wider than 768px while a settings page is open, and narrow again: the computer shows its card with the same page, the phone shows the page with a way back. (Task 1)
3. Profile saves by itself 600ms after the last letter: leaving a page by back or by the edge swipe within that time must not lose what was typed. See what the close button does with it today; if it loses it too, say so and save it on the way out. (Task 1)
4. The first load fails: the list says so and offers Try again. It must not show "Nobody here yet" to somebody with fifty chats. (Task 3)
5. A person with friends but no chats, one with only a server, one with only a request waiting: each sees the step that fits, not the empty account's. (Task 3)

---

### Task 1: Settings from the You tab

**Files:**
- Create: `src/composables/settingsNav.ts`
- Modify: `src/components/modals/SettingsModal.vue` (its `navSections`; the phone's list and header), `src/components/phone/PhoneYouTab.vue`, `src/views/ChatApp.vue` (`openSettings`)
- Test: `src/composables/__tests__/settingsNav.test.ts`, `src/components/modals/__tests__/settingsPhoneSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // settingsNav.ts — what is in SettingsModal's `navSections` today, moved
  export type SettingsPage = 'account' | 'profile' | 'devices' | 'appearance' | 'voice' | 'notifications' | 'performance' | 'keybinds' | 'servers' | 'network' | 'updates' | 'debug' | 'about' | 'legal'
  export interface NavSection { label: string; items: { id: SettingsPage; label: string }[] }
  /** The pages there are here: Keybinds not on a phone; Servers and Updates only in an app; Network where the app can steer its connections; Debug once unlocked. */
  export const settingsNav: (o: { phone: boolean; app: boolean; network: boolean; debug: boolean }) => NavSection[]
  ```
- `SettingsModal.vue` gains `single: boolean` (default false): a phone opened it at one page. The page is the whole screen, its back button and Android's back close the settings, and there is no list behind it.
- `PhoneYouTab.vue` gains `sections: NavSection[]` and emits `page: [SettingsPage]`, `logOut`.

- [ ] **Step 1: Write the failing tests.** `settingsNav`: the same pages in the same order as today for a browser on a computer, the Windows app, the Android app and a phone's browser (write today's answers down first, as the expected values). Source: You draws one row for each page with an icon and a chevron, in groups; Log Out is last, red, and opens a `ConfirmModal`; with `single` the settings have no list, and closing them goes through `requestClose` like every other way out. `initialPage` takes any `SettingsPage`, not only today's four.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The look from the mock: the face at 64px with name and number, then groups on `--bg-panel` with 12px corners and 12px at the sides, rows 50px with a 20px icon and 14px between, "Status" with today's status in words on the right. `openSettings(page, from)` on a phone passes `single: true` when it is asked for one page, and keeps the list when it is not (the gear in the user panel is gone on a phone since slice 3; nothing else asks without a page). Page sections (`PAGE_SUBSECTIONS`) are not listed on a phone, as today.
- [ ] **Step 4: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS. **Step 5: Commit** `Open a phone's settings from the You tab`.

### Task 2: Status in a sheet, and the Friends page

**Files:**
- Create: `src/components/phone/PhoneStatusSheet.vue`
- Modify: `src/components/phone/PhoneYouTab.vue`, `src/views/ChatApp.vue` (the friends view's phone rules)
- Test: `src/components/phone/__tests__/phoneStatusSource.test.ts`, `src/views/__tests__/chatAppPhoneFriends.test.ts`

**Interfaces:**
- Consumes: `setChosenStatus`, `chosenStatus`, `chosenUntil`, `statusLabel` (`usePresence.ts`); `shownFriends`, `pendingReqs`, `friendsTab`.
- Produces: `PhoneStatusSheet.vue`: props `{ open: boolean; status: ChosenStatus; until: Date | null }`, emits `close`, `pick: [ChosenStatus, until?: Date]`.

- [ ] **Step 1: Write the failing tests:** the sheet offers the statuses `ProfilePopout` offers, from the same list, with the same lengths of time, and marks the one in force; picking closes it. Friends: waiting requests stand above the friends with Accept and Decline of 44px each; Message and Call are buttons in the row; the tabs (Online, All, Pending) fit one line at 320px.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** If the list of statuses is written inside `ProfilePopout.vue`, move it out for both to read, unchanged.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Set your status from the You tab`.

### Task 3: The first run, loading, and a load that failed

**Files:**
- Create: `src/components/phone/PhoneFirstRun.vue`, `src/composables/firstRun.ts`
- Modify: `src/views/ChatApp.vue`
- Test: `src/composables/__tests__/firstRun.test.ts`, `src/components/phone/__tests__/phoneFirstRunSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ChatsState = 'loading' | 'failed' | 'empty' | 'no-chats' | 'chats'
  /** What Chats shows. `empty`: no friends, no servers, no request. `no-chats`: there is somebody to write to, or a place to be. */
  export const chatsState: (o: { loaded: boolean; failed: boolean; chats: number; friends: number; servers: number; requests: number }) => ChatsState
  ```
- `PhoneFirstRun.vue`: props `{ requests: number }`, emits `addFriend`, `join`, `create`, `requests`.

- [ ] **Step 1: Write the failing tests.** `chatsState`: not loaded → `loading`; failed with nothing on screen → `failed`, failed with chats on screen → `chats`; each of friends, servers and requests alone → `no-chats`. Source: loading rows are as high as the real ones (66px) and hidden from a screen reader, which hears "Loading" once.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Empty: "Nobody here yet", "Skycord is for the people you already know. Add one, or open an invite they sent you.", then Add a friend (the accent), Join with an invite, Create a server, each 48px; a waiting request stands above them ("1 friend request"). No chats: "Your chats will be here", and one button, Message a friend, that opens today's new message box. Failed: "Could not load your chats", Try again. Servers and Voice use `PhoneNoServers` from slice 3.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Show a new account what to do first`.

### Task 4: The whole thing in the real app

**Files:**
- Create: `scripts/phone-you.e2e.mjs`, on `scripts/lib/e2eApp.mjs`

- [ ] **Step 1: Write the script** (about a minute, 360, 390 and 430 wide in both themes side by side, and 390 with reduced motion): each settings page opens from You and back returns there, by the arrow, by Android's back and by the edge swipe; a page opened from a call returns to the call; status set for an hour shows on another device; the microphone switch and the call screen agree; Log Out asks, and signing in as somebody else starts on Chats; a new account's Chats, Servers and Voice each have a next step that works; a slow list shows its shape and does not jump when it comes; a list that fails offers Try again, and that works; the keyboard on Profile covers neither the field nor Save; nothing scrolls sideways; at 1280 the settings card is as before.
- [ ] **Step 2: Run** it, look at the pictures, then the whole suite in parallel parts and both typechecks.
- [ ] **Step 3: Commit** `Check You and the first run end to end`.

## Not in this plan

The settings pages themselves, the sign-in page, and Explore: they fill a phone's screen already and nobody has asked for them to change.
