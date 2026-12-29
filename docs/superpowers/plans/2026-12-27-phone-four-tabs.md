# The four tabs Implementation Plan (slice 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, Skycord opens on Chats with four tabs at the bottom (Chats, Servers, Voice, You), and back always goes one step towards Chats.

**Architecture:** `useMobileNav` learns which tab is showing, next to the one-deep push it already has. On a phone the tab, not `view`, decides which list is mounted, so a conversation can be opened from anywhere and back returns to the tab it was opened from. The bar and the two new pages are their own components; `ChatApp.vue` only mounts them.

**Tech Stack:** Vue 3, TypeScript, the motion layer in `src/motion`, vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (direction A; "Getting around"; "Screens")

## For the owner to decide or overrule

These were shown in the mock but never asked one by one. The plan follows them unless you say otherwise.

- **Friends** moves to the Chats header, with a badge for requests (pick 10).
- **"Join calls with my mic on"** goes in You (pick 11).
- **44px touch targets** on these screens, where DESIGN.md says 40 (pick 14).
- **No blur when a page slides in** (pick 15). Your motion rules want things to come into focus out of a blur; on a cheap phone a full-width blur drops frames.
- **Your music** stays in the server rail and is also listed in You, so nobody has to hunt for it.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Do not touch `src/components/chat/MessageItem.vue`, `server/models/Message.ts` or `server/controllers/messagesController.ts`: the link previews work owns them.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider. In the app it is "private music db".
- The desktop layout does not change: every new branch is behind `isMobile` (768px and below).
- Invoke the `applying-motion-taste` skill before writing any of these components, and run its pre-flight before handing over.
- Touch targets ≥44px. Bars add `env(safe-area-inset-*)`. Text inputs are 16px.
- In a call, back never leaves the app: Android silences the microphone of an app in the background.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Tab pill | tap a tab | one pill glides to it; the screen changes at once | `PALETTE.tabs` 300/30 | none | jumps |
| Tab button | press | 1 → .94 at once, then back | `PALETTE.press` 550/30 (`v-press="0.94"`) | none | no scale |
| Badges | count changes | as `UnreadBadge` does today | `PALETTE.badge` 520/46 | none | changes |
| Tab bar | a conversation is pushed over the list | moves and dims with the list under it (`--m`) | as the push does today | none | fades |

**Taste vs project:** none in this slice beyond the blur and the 44px above.

## Review Focus

1. Someone in no server opens Servers: an empty rail and nothing else would be a dead end. They get Create a server, Join with an invite, Explore. (Task 3)
2. The server you are looking at is deleted, or you are removed from it: today the app pushes Friends over the screen; on a phone you must land in the Servers tab. (Task 3)
3. The app is opened from a notification for a channel: back must lead to Servers with that server open, then Chats, and not out of the app. (Task 2)
4. The keyboard opens, or a long name or a 200% text size meets a 320px screen: the bar gets out of the way of the keyboard, and four labels stay on one line. (Tasks 2 and 5)
5. The window is made wider than 768px while a tab other than Chats is up, and narrow again: the desktop shows its normal columns, with nothing missing. (Task 3)

---

### Task 1: Tabs in the navigation, and where back goes

**Files:**
- Modify: `src/composables/useMobileNav.ts`, `src/composables/androidBack.ts`, `src/views/ChatApp.vue:495-514`
- Test: `src/composables/__tests__/useMobileNav.test.ts` (new), `src/composables/__tests__/androidBack.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // useMobileNav.ts
  export type MobileTab = 'chats' | 'servers' | 'voice' | 'you'
  tab: Readonly<Ref<MobileTab>>
  /** Show a tab's list. Takes a pushed conversation off the screen. */
  selectTab(t: MobileTab): void
  /** For what was not tapped in a tab (a notification, a link): go there with its home tab under it. */
  openConversation(home?: MobileTab): void

  // androidBack.ts
  export type BackAction = 'close-search' | 'escape' | 'to-list' | 'to-chats' | 'stay-in-call' | 'none'
  backAction(s: { searchOpen: boolean; overlayOpen: boolean; onConversation: boolean; onOtherTab: boolean; inCall: boolean }): BackAction
  ```

- [ ] **Step 1: Write the failing tests.** Navigation: starts on `chats`; `openConversation()` keeps the tab and `backToList()` returns to it; `openConversation('servers')` changes it; `selectTab` while a conversation is up takes it down. Back: `to-chats` when `onOtherTab` and nothing is above it; a conversation comes first (`to-list`); on another tab in a call → `to-chats`; on Chats in a call → `stay-in-call`; on Chats → `none`.
- [ ] **Step 2: Run** `npx vitest run src/composables/__tests__/useMobileNav.test.ts src/composables/__tests__/androidBack.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Signing out, or a session that ends by itself, puts the phone back on the Chats list: the module outlives the view, so ChatApp's teardown calls `selectTab('chats')` next to the other resets (`signOutLeftovers.test.ts` lists them). In ChatApp pass `onOtherTab: isMobile.value && mobileNav.tab.value !== 'chats'` and answer `to-chats` with `selectTab('chats')`. Update the numbered comment at the top of `androidBack.ts`. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Give the phone's navigation four tabs`.

### Task 2: The bar

**Files:**
- Create: `src/components/phone/PhoneTabBar.vue`, `src/composables/phoneTabs.ts`
- Modify: `src/views/ChatApp.vue` (mount it in `.shell`; the notification path at `:5440-5447` passes the home tab)
- Test: `src/composables/__tests__/phoneTabs.test.ts`, `src/components/phone/__tests__/phoneTabBarSource.test.ts`

**Interfaces:**
- Consumes: `MobileTab`, `selectTab` from Task 1; `serverUnread`, `voiceActivityByServer`, and the unread of `conversations`.
- Produces:
  ```ts
  // phoneTabs.ts
  export interface TabBadges { chats: number; servers: number; voice: number }
  /** chats: chats with something unread that are not muted or closed. servers: servers with an unread, unmuted channel. voice: people in voice you can see. */
  export const tabBadges: (s: {
    chats: readonly { id: string; unread?: number }[]; isMuted: (id: string) => boolean
    servers: readonly { id: string }[]; serverUnread: (id: string) => number
    voice: Record<string, readonly { userIds: readonly string[] }[]>
  }) => TabBadges

  // PhoneTabBar.vue
  props: { tab: MobileTab; badges: TabBadges }   emits: { select: [MobileTab] }
  ```

- [ ] **Step 1: Write the failing tests.** `tabBadges`: counts chats, not messages (two chats with 5 and 1 → 2); a muted chat is left out; a server whose only unread channel is muted is left out; one person in two of your rooms counts once; nothing → zeros. Source: a `<nav aria-label="Main">` of four buttons in the order Chats, Servers, Voice, You with `aria-current="page"` on the one showing; the pill is `useSharedHighlight` with `PALETTE.tabs` and `hover: false`; each button's name includes its count in words ("Chats, 2 unread", "Voice, 6 people").
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Sizes from the mock: 60px plus the safe area, a 56×28 pill behind a 22px icon, a 12px/500 label under it (600 and `--text-strong` when showing). Icons: `MessageCircle`, `Hash`, `Volume2`, `User`. Voice's badge is green, the others `UnreadBadge` capped at 99. The bar is hidden while `keyboardHeight > 0`, moves with the list (`--m`), and labels never wrap (`white-space: nowrap`, clipped, `font-size: min(12px, 3.4vw)`).
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Add the phone's tab bar`.

### Task 3: Chats and Servers as tabs

**Files:**
- Modify: `src/views/ChatApp.vue`: the rail (`:6126-6230`), both sidebars (`:6239`, `:6386`), the phone rules (`:7889-7991`), and the places that leave a lost server through `openFriends()`
- Create: `src/components/phone/PhoneChatsHeader.vue`, `src/components/phone/PhoneNoServers.vue`
- Test: `src/views/__tests__/chatAppPhoneTabs.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `const listShown = computed<'home' | 'server' | 'none'>()`. On a computer it follows `view` exactly as today; on a phone it is `home` for Chats, `server` for Servers and `none` for the others.
- `PhoneChatsHeader.vue`: props `{ requests: number }`, emits `friends`, `newMessage`, `search`. `PhoneNoServers.vue`: emits `create`, `join`, `explore`.

- [ ] **Step 1: Write the failing tests** (source, as `navMotionSource.test.ts` does): both sidebars are chosen by `listShown`; the rail shows on a phone only in the Servers tab; the logo and the unread faces are not drawn in it there; the user panel is not drawn on a phone; the bar's height is kept free under both lists; joining, creating and picking a server end in the Servers tab; opening a channel from search leaves the tab as it was.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
  - Chats: `PhoneChatsHeader` ("Chats", friends with a badge, new message, a search field that opens the quick switcher) replaces the search button, the Friends row and the "Direct Messages" label. The rows stay as they are; slice 2 changes them. The list takes the full width.
  - Servers: rail and channels as today. Choosing the tab with no server open opens the last one, else the first. No servers → `PhoneNoServers`.
  - `view` follows the tab, so everything that asks for it stays true: choosing Servers goes through `openServer` unless `view` is already `server`; choosing Chats from a server sets `friends` without pushing it over the list. Voice and You leave it alone. The rail marks its server by `listShown` on a phone, not by `view`.
  - `openServer` itself never changes the tab, because a channel opened from search or a notification has its own way back. The places that end on a server's list do: joining by an invite or from Explore, creating one, and picking a server in search call `selectTab('servers')`.
  - A server that went away: on a phone, `openFriends()` as the way out becomes `selectTab('servers')`; on a computer nothing changes.
- [ ] **Step 4: Run** → PASS, with `npx vitest run src` and `npx vue-tsc --noEmit`. **Step 5: Commit** `Put chats and servers in their own tabs`.

### Task 4: Voice and You

**Files:**
- Create: `src/components/phone/PhoneVoiceTab.vue`, `src/components/phone/PhoneYouTab.vue`
- Modify: `src/composables/phoneTabs.ts`, `src/views/ChatApp.vue`
- Test: `src/composables/__tests__/phoneTabs.test.ts`, `src/components/phone/__tests__/phonePagesSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface VoiceRoomRow { id: string; name: string; serverId: string; serverName: string; people: { id: string; name: string; avatar: string }[]; locked: boolean }
  /** Rooms with people first, most people first, then the empty ones in server order. */
  export const voiceRooms: (servers, channelsByServer, occupantsOf) => VoiceRoomRow[]
  ```
- `PhoneVoiceTab.vue`: props `{ rooms: VoiceRoomRow[]; loading: boolean; liveId: string | null }`, emits `join: [id]`, `people: [id]`, `return`.
- `PhoneYouTab.vue`: props `{ name; tag; avatar; status; micOn: boolean; soundOn: boolean; music: boolean }`, emits `profile`, `mic`, `sound`, `settings`, `music`.

- [ ] **Step 1: Write the failing tests.** `voiceRooms`: the order above; a locked room has no people and cannot be joined; a server that is not loaded is left out. Source: Join is its own button of 44px beside the name, and the name does not join; the room you are in says "Return" in place of Join.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The Voice tab loads servers whose channels are not known yet (`loadServerDetail`, four at a time, once), with rows in the final shape while it waits. Tapping a name opens a `BottomSheet` with who is inside. Join goes through today's `joinVoiceChannel`. You shows the face, name and status (opens today's profile popout), "Join calls with my mic on" (`onToggleMute`), "Sound on" (`onToggleDeafen`), Settings, and Your music when it is available.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Add the Voice and You tabs`.

"Live now" in Chats and the call bar at the bottom are slice 4. Until then the call bar stays at the top, as today.

### Task 5: The edge swipe, the connection strip, and the whole thing on a small screen

**Files:**
- Modify: `src/views/ChatApp.vue` (phone rules), `src/components/ui/ConnectionBanner.vue`
- Create: `scripts/phone-tabs.e2e.mjs`, following `scripts/chat-switch.e2e.mjs`

- [ ] **Step 1: Write the script** (about a minute, sizes in parallel): at 320, 360, 390 and 430 wide in Dark and Light, and at 390 with reduced motion:
  - each tab opens and says where it is; nothing scrolls sideways; every tappable thing in the bar and headers is ≥44px; the last row of each list can be scrolled clear of the bar
  - open a chat from Chats, a channel from Servers, a channel from search while on Chats → back returns to the tab it was opened from
  - back (`appBridge` stub) walks: sheet, conversation, tab, Chats, then lets go; in a call it stays on Chats and says why
  - the edge swipe from 24px in goes back when it starts on a message, between two messages and on the header, and a vertical drag there still scrolls. In the mock this failed between messages until the whole conversation had `touch-action: pan-y`. Whether today's app has the same fault is not known: headless Chrome's own back swipe got in the way, so start the page as the first entry in its history.
  - offline: the strip is between the header and the list, covers neither, and the list is still readable
  - a new account sees something to do on Chats, Servers and Voice
  - at 1280×800, screenshots before and after are the same
- [ ] **Step 2: Run** → the swipe and strip lines FAIL or pass as they are today; note which.
- [ ] **Step 3: Implement.** `touch-action: pan-y` and `overscroll-behavior-x: none` on the phone's `.chat` and `.main-content`. On a phone the strip takes a row of its own under the header and pushes the list down; the call screen and the full-screen settings keep reading `--conn-h`.
- [ ] **Step 4: Run** → all `ok`. Then the whole suite in parallel parts, and both typechecks.
- [ ] **Step 5: Commit** `Check the phone's tabs end to end`.
- [ ] **Step 6: On a real Android phone, before any release:** the owner's first look. Android's own back gesture, the keyboard and the notch cannot be proven headless.
