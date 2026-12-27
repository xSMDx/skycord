# Servers on a phone Implementation Plan (slice 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, a channel with something new says what was said last, and a server's menu, creating, inviting and its members are made for a thumb.

**Architecture:** Channel rows get their second line from the channel list the client already keeps (`channelRows`), which live messages now keep current. The server's name opens a bottom sheet in place of the long menu; Create and Invite are sheets in the same place, and Members is a page pushed over the server. The computer keeps its menus and dialogs.

**Tech Stack:** Vue 3, TypeScript, `src/motion`, `BottomSheet.vue`, vitest (node, no DOM), Playwright headless.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` (picks 6, 12 and 13; "Servers"; "Server menu"; "Motion")

**Needs:** slice 3 (the Servers tab), slice 4 (a voice room's Join button).

## For the owner to decide or overrule

- **Send to a friend** makes a link that works for 24 hours, the same as Copy the link, and sends it as an ordinary message.
- **Members stays reachable in a channel's header too**, not only from the server's menu.
- **Voice Servers, Copy Server ID, and Delete or Leave** sit at the bottom of the sheet, Copy Server ID behind More (pick 12).

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- The computer does not change: every new branch is behind `isMobile` (768px and below).
- A row follows the permission its endpoint checks, as in `serverMenu.ts`: Invite is Create Invite, Create is Manage Channels, Voice Servers is Manage Server, a private channel is Manage Roles. No permission, no button.
- Invoke the `applying-motion-taste` skill before writing any of these components, and run its pre-flight before handing over.
- Touch targets ≥44px. Text inputs are 16px. Text is escaped by Vue, never `v-html`.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Sheets | tap; pull down | y 100% → 0, follows the finger down | `PALETTE.sheet` 315/21, as `BottomSheet` | none | at once |
| Rows in a sheet | sheet opens | x 8px → 0, 33ms apart, first eight | 300ms tween, the recipe the menus use | 4px → 0 | shown at once |
| Text / Voice / Category | tap one | one fill glides to it | `PALETTE.tabs` 300/30 | none | jumps |
| Members page | open, back, edge swipe | as a conversation | `PALETTE.page` 260/30 | none | at once |
| Send → Sent | tapped | `SwapText`, as Copy does | today's | its own | swaps |
| A channel's second line | first new message, read | the row's height changes at once | none | none | same |

**Taste vs project:** none beyond the blur left out on pages (pick 15). The row's height does not glide: channels arrive and are read all day (rule 9).

## Review Focus

1. A channel whose history you may not read: the server leaves it out of the list, so it has no line. It must not say "undefined" or show the line it had before the right was taken away. (Task 1)
2. The last message is deleted or edited while the row shows it. (Task 1)
3. Create is pressed twice, the name is taken, or the connection is gone: one channel, the sheet stays with what was typed and says why. (Task 3)
4. Your right to create or invite is taken away while the sheet is open: the server refuses, the sheet says so, and the button is gone the next time. (Tasks 2 and 3)
5. A server with 2,000 members: the page opens at once, the search finds people by server nickname, name and username, and scrolling stays smooth. (Task 4)

---

### Task 1: A channel says what is new

**Files:**
- Create: `src/composables/channelLine.ts`
- Modify: `src/composables/useServers.ts` (`channelRows` kept current), `src/views/ChatApp.vue` (the channel handler; the phone's channel rows)
- Test: `src/composables/__tests__/channelLine.test.ts`, `src/composables/__tests__/useServers.channelLine.test.ts`, `src/views/__tests__/chatAppPhoneChannels.test.ts`

**Interfaces:**
- Consumes: `ChannelRow` (`channelCounts.ts`), `chatLine` (`chatLine.ts`), `unreadChannels`, `mentionChannels`, `channelMuted`.
- Produces:
  ```ts
  // channelLine.ts — pure
  export interface ChannelMark { line: { who: string; line: string } | null; unread: number; mentioned: boolean; bright: boolean }
  /** What a channel's row adds to its name. Nothing new, or muted: no line. */
  export const channelMark: (o: { row: ChannelRow | undefined; unread: number; mentions: number; muted: boolean; me: string }) => ChannelMark

  // useServers.ts
  /** A message was written, edited or deleted in a channel: its row says the last one that is left. */
  noteChannelLast(channelId: string, last: { id: string; authorId: string; authorName: string; text: string; attachments: AttachmentSummary | null; at: string }): void
  ```

- [ ] **Step 1: Write the failing tests.** `channelMark`: nothing unread → no line, not bright; unread → `Fin: see you there`, bright; your own last line with an older unread → `You: …`; muted with unread → no line, grey count, `mentioned: false` even when the server counts a mention (a muted channel does not alert, `classify` in `notifyRules.ts`); a photo without text → "Sent a photo"; no row → no line and no crash. `noteChannelLast`: newer replaces, older does not; an edit of the last message changes the line, of another one does not. ChatApp's mention count follows the server's rule: `markUnread`'s second argument is "it mentions you", asked with `mentionsMe`, not "it alerted".
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The row: 44px without a line, 58px with one; the name 16px (`--text-2`, or 600 `--text-strong` when bright); the line 13px `--text-3`, one line, cut with an ellipsis; `@` in the accent colour, then `UnreadBadge` capped at 99. A deleted last message: ask for the list again through `createCountAsker`, as a count nobody knows does, rather than guess the one before.
- [ ] **Step 4: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS. **Step 5: Commit** `Say what is new in a phone's channel list`.

### Task 2: The server's sheet

**Files:**
- Create: `src/components/phone/PhoneServerSheet.vue`, `src/composables/phoneServer.ts`
- Modify: `src/composables/contextMenus/serverMenu.ts` (export the rows below the buttons), `src/views/ChatApp.vue` (`openServerMenu` on a phone)
- Test: `src/composables/__tests__/phoneServer.test.ts`, `src/components/phone/__tests__/phoneServerSheetSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // phoneServer.ts
  export type QuickAction = 'invite' | 'create' | 'members' | 'settings'
  /** The large buttons somebody with these rights gets, always in this order. */
  export const quickActions: (can: ServerMenuAccess) => QuickAction[]
  /** "9 people, you run this server" */
  export const serverSub: (members: number, isOwner: boolean) => string

  // PhoneServerSheet.vue
  props: { open: boolean; server: MenuServer & { icon?: string }; members: number; isOwner: boolean; can: ServerMenuAccess; rows: MenuItem[] }
  emits: { close: []; invite: []; create: []; members: []; settings: [] }
  ```

- [ ] **Step 1: Write the failing tests.** Everybody gets Members and Settings; Invite and Create only with the right; one person → "1 person"; the rows below never repeat what a large button does; Mute, Notification Settings and Hide Muted Channels come from `notifyRows` as they are, so a change there reaches both; Copy Server ID is behind More; Delete or Leave is last and red.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `BottomSheet` with `height="fit"`; the name 20/700 and the sub-line 13px `--text-3`; the buttons in a row of equal columns, 8px apart, at least 68px high, 12px corners, `--active-bg`, a 22px icon over a 12/500 word; rows 50px. The action runs after the sheet has begun to close, so the next sheet does not open behind it. Back closes it (`data-overlay` comes with `BottomSheet`; check). A long press on a server in the rail opens the same sheet for that server without opening the server: every row acts on the id it was built for, and Invite, Create and Members open the server first.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Give a phone's server menu four large buttons`.

### Task 3: Create and Invite as sheets

**Files:**
- Create: `src/components/phone/PhoneCreateSheet.vue`, `src/components/phone/PhoneInviteSheet.vue`, `src/composables/serverInvite.ts`
- Modify: `src/components/modals/InviteServerModal.vue` (its link and copy code moves to `serverInvite.ts`, behaviour unchanged), `src/views/ChatApp.vue`
- Test: `src/composables/__tests__/serverInvite.test.ts`, `src/components/phone/__tests__/phoneCreateInviteSource.test.ts`

**Interfaces:**
- Consumes: `createChannelApi` and the category call `openCreateCategory` uses, `knowsPrivacy`, `canInServer`, `createServerInvite`, `inviteBase`, `formatChannelName`, the friends list.
- Produces:
  ```ts
  // serverInvite.ts
  export type InviteLife = '24h' | '7d' | 'never'
  /** One link for a server and a length of time. Asked for once, however many buttons want it at the same moment; a failure is not kept. */
  export const createInviteMinter: (mint: (life: InviteLife) => Promise<string>) => (life: InviteLife) => Promise<string>
  export const copyText: (text: string) => Promise<boolean>

  // PhoneCreateSheet.vue  props: { open; serverId; serverName; category: string | null; canBePrivate: boolean }  emits: { close; created: [WireChannel]; category: [id: string] }
  // PhoneInviteSheet.vue  props: { open; serverId; serverName; friends: readonly { id: string; name: string; avatar: string; status: EffectiveStatus; member: boolean }[] }  emits: { close; send: [friendId: string, url: string] }
  ```

- [ ] **Step 1: Write the failing tests.** Minter: two calls at once → one request, one link; a new length → a new link; a refused one can be tried again. Create: Text, Voice, Category as a radio group; the name is written the way the server keeps it (`formatChannelName`) for text and left alone for voice and category; Private is not offered for a category nor without Manage Roles; Create is off while the name is empty or the request runs. Invite: friends who are in the server already are not offered; the button says Sent after it went, Try again after it did not; the link's life is named in the first line and can be changed.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The field is 48px, 16px text, and takes the focus when the sheet has come up, so the keyboard does not fight the spring. The sheet stays above the keyboard (`keyboardHeight`). A created text channel opens; a voice room does not join. Sending a link goes through the app's own way of sending a direct message, so it shows in the chat and in the list.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Create and invite from a sheet on a phone`.

### Task 4: Members as a page

**Files:**
- Create: `src/components/phone/PhoneMembersPage.vue`
- Modify: `src/views/ChatApp.vue` (the members column stays for the computer), `src/composables/androidBack.ts` only if a page needs its own step
- Test: `src/components/phone/__tests__/phoneMembersSource.test.ts`, `src/composables/__tests__/androidBack.test.ts`

**Interfaces:**
- Consumes: `activeMembers`, `shownMembers`, `memberQuery`, `openProfilePopout`, `openMemberMenu`; a group's members.
- Produces: `PhoneMembersPage.vue`: props `{ open; title: string; sections: { label: string; people: Member[] }[]; canInvite: boolean }`, emits `back`, `invite`, `person: [event, Member]`, `menu: [event, Member]`; `v-model:query`.

- [ ] **Step 1: Write the failing tests:** the page says how many people there are; Online first, then Offline, no heading over nothing; the search is 16px and clearing it brings everybody back; back closes the page, then the conversation or the sheet it came from; with more than 100 people only the rows near the screen are drawn.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Rows 56px with a 40px face. The same page serves a group.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `Show a server's members on a page of their own`.

### Task 5: The whole thing in the real app

**Files:**
- Create: `scripts/phone-servers.e2e.mjs`, on `scripts/lib/e2eApp.mjs`

- [ ] **Step 1: Write the script** (about a minute, 360, 390 and 430 wide in both themes side by side): a new message puts a line under a channel and reading takes it away; a deleted one does not stay; a muted channel stays plain; the sheet of an owner and of an ordinary member; create one of each kind, with a private channel the member does not see; a name that is refused; copy a link and open it as somebody else; send it to a friend and find it in the chat; members with search; back through sheet, page, conversation and tab; nothing scrolls sideways, every target ≥44px, the keyboard covers no button; at 1280 the menus and dialogs are as before.
- [ ] **Step 2: Run** it, look at the pictures, then the whole suite in parallel parts and both typechecks.
- [ ] **Step 3: Commit** `Check servers on a phone end to end`.

## Not in this plan

The server's own settings screens (they fill the screen on a phone already), making a new server, and Explore. A list of who read what does not exist.
