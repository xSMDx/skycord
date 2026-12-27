# Online from a phone, the camera switch, no camera preview Implementation Plan (slice 8, roadmap row 6b)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Someone who is online only from their phone shows a small green phone in place of the dot, everywhere; and in a call on a phone the camera goes on at once, starting with the front one, with a button to switch.

**Architecture:** The presence registry remembers which connections are phones, and what others are told gains one optional flag, `phone`. `StatusDot` draws it. The camera work stays in `useVoiceMedia.ts` and the phone's call sheet.

**Tech Stack:** Express, Socket.IO, Vue 3, TypeScript, livekit-client, vitest, Playwright headless with fake devices.

**Spec:** `docs/superpowers/specs/2026-12-27-phone-redesign-design.md` ("Row 6b", picks 7 and 8)

**Needs:** nothing from the other slices in code. It is built after slice 4, as agreed.

## For the owner to decide or overrule

- **The green phone stands for Online only.** Someone on their phone who is Idle or on Do Not Disturb keeps today's shapes, because those say more than the device does.
- **What counts as a phone:** a touch screen whose shorter side is under 600px. A tablet or a narrow window on a computer keeps the dot.
- **Someone running an older Skycord on a phone shows the dot** until they update, since old versions do not say what they are.
- **The camera switch flips your own picture only for you.** Others see the back camera the right way round, and the front one as today.

## Global Constraints

- Never edit `H:\projects\sykord` itself. Work in `H:\projects\sykord-wt\phone-redesign`, branch `phone-redesign`. `node_modules` there is a junction: never run `npm install` through it.
- Do not touch `src/components/chat/MessageItem.vue`, `server/models/Message.ts` or `server/controllers/messagesController.ts`: the link previews work owns them.
- Tests use API port 3961, web port 4511 and databases starting `sykord_e2e_phone`. Browsers headless, no visible windows.
- Commit locally in small steps. Do not push, open a pull request, merge, tag or deploy.
- The repo is public: nothing about where the live server is hosted, and no name of the private music provider.
- Nothing released apps read may change: `phone` is an extra field, `status` keeps its four values.
- Clients and servers of different versions meet after a release. An old client ignores the new field and shows the dot as today; a new client on an old server gets no field and shows the plain dot, never an error or a blank.
- Nobody may learn from `phone` that an invisible person is there: it is sent only beside `status: 'online'`.
- The Android app's background connection never counts as online, so it never counts as a phone either.
- Look up livekit-client's current docs (Context7) before writing the camera code; the installed version is in `package.json`.
- Invoke the `applying-motion-taste` skill before the dot and the fifth circle, and run its pre-flight before handing over.

## Motion

| Element | Trigger | Motion (from → to) | Spring | Blur | Reduced motion |
|---|---|---|---|---|---|
| Dot to phone | the device changes | the two shapes swap as the dot's shapes do today | `--spring-status-dot`, `--dur-status` | none | swaps |
| Fifth circle | camera on, off | fades in and out in place; the row closes up at once | `--dur-2` | none | shown at once |
| Camera circle | press | 1 → .94 at once, then back | `PALETTE.press` 550/30 | none | no scale |

**Taste vs project:** none.

## Review Focus

1. Someone has Skycord open on a computer and a phone, and closes the computer: friends see the dot turn into a phone, and back when it opens again. Today only the first and last connection are announced. (Task 1)
2. An invisible person signs in on a phone: nothing any friend receives, live or in a list, differs from being offline. (Task 1)
3. The phone has one camera, or the camera is taken by another app while switching: no circle in the first case; in the second the picture you had comes back, with a line that says why. (Task 3)
4. The camera stops by itself, or the server takes the right to use it away, as a finger lands where the switch was: the press must not reach Leave. (Task 3)
5. A 9px phone next to a name on the lightest theme: it has to read as a phone and be told from the dot without colour. (Task 2)

---

### Task 1: The server knows a phone

**Files:**
- Modify: `server/state/presence.ts`, `server/sockets/chatSocket.ts:1593-1609, 2857-2876, 2919, 2948-2953, 3039-3047`, every caller of `effectiveStatus` that builds a payload (`conversationsController.ts`, `invitesController.ts`, `serversController.ts`, `usersController.ts`, `models/User.ts`)
- Test: `server/__tests__/presencePhone.test.ts`, and the existing presence tests

**Interfaces:**
- Produces:
  ```ts
  // presence.ts
  addSocket(userId: string, socketId: string, phone?: boolean): boolean
  /** Every live connection is a phone. False when there is none. */
  onPhone(userId: string): boolean
  /** What goes on the wire for a third party: `phone` only beside 'online'. */
  shownPresence(chosen, userId, until): { status: EffectiveStatus; phone?: true }
  // handshake: auth.phone === true
  // 'presence' event: { userId, status, phone?: true }; REST rows gain `phone?: true` beside `status`
  ```

- [ ] **Step 1: Write the failing tests:** phone only → `phone: true`; phone and computer → no flag; computer leaves → a `presence` event with the flag; computer comes back → one without; two phones → flag; a background connection with `phone: true` → not online; invisible, idle and Do Not Disturb on a phone → no flag in the event or in any list; a handshake with a non-boolean → treated as no phone; a client that sends nothing (an old one) → no flag for it, and the events it receives keep `userId` and `status` exactly as they are today. Each list endpoint that sends `status` sends `phone` beside it for a friend on a phone.
- [ ] **Step 2: Run** with the environment block of `docs/superpowers/plans/2026-12-27-phone-chat-list-data.md` → FAIL.
- [ ] **Step 3: Implement.** Announce when `onPhone` changes, not only on the first and last connection, and only then, so a third tab says nothing new. A reconnect of the same phone within the grace time announces nothing.
- [ ] **Step 4: Run** the presence, friends, groups and servers tests and `npx tsc --noEmit -p tsconfig.server.json` → PASS. **Step 5: Commit** `Say when someone is online from a phone`.

### Task 2: A small green phone

**Files:**
- Modify: `src/composables/useSocket.ts:356`, `src/composables/usePresence.ts` (`applyPresence`, `livePresence`), `src/components/ui/StatusDot.vue`, `src/components/ui/statusShape.ts`, the nine places that draw a `StatusDot`
- Create: `src/utils/phoneDevice.ts`
- Test: `src/composables/__tests__/usePresence.test.ts`, `src/components/ui/__tests__/statusShape.test.ts`, `src/utils/__tests__/phoneDevice.test.ts`

**Interfaces:**
- Consumes: Task 1's wire shape.
- Produces:
  ```ts
  export const isPhoneDevice = (w?: Window): boolean      // coarse pointer, no hover, shorter screen side < 600
  export const livePhone = (userId: string, fallback?: boolean): boolean
  export type StatusShape = 'filled' | 'crescent' | 'bar' | 'ring' | 'phone'
  export const statusShape: (s: string | null | undefined, phone?: boolean) => StatusShape
  // StatusDot: prop `phone?: boolean`; its name becomes "Online on their phone"
  ```

- [ ] **Step 1: Write the failing tests:** the phone shape only for `online`; an event or a row without `phone` (an old server) draws the plain dot; a live event without the flag clears one from a list; the handshake carries `phone` from `isPhoneDevice()`, read again on every attempt; a sideways phone is still a phone; a touch laptop is not; each place that passes a `status` to `StatusDot` passes `phone` with it (source test over all of them).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** The phone is a rounded upright shape with its screen cut out by the same kind of mask, taller than the dot by a third, and keeps the dot's ring of background colour. **Step 4: Run** → PASS.
- [ ] **Step 5: Look at it** at 9, 10 and 14px in every theme, enlarged, beside the four other shapes. The green must reach 3:1 against its surface.
- [ ] **Step 6: Commit** `Show a phone for people online from one`.

### Task 3: The camera on a phone

**Files:**
- Modify: `src/composables/useVoiceMedia.ts` (`toggleCamera`), `src/components/voice/CallBar.vue:107`, `src/components/voice/VoiceConnectedPanel.vue:83`, `src/components/voice/phone/PhoneCallSheet.vue`, wherever "Preview Camera" is offered on a phone
- Test: `src/composables/__tests__/useVoiceMedia.test.ts`, `src/components/voice/__tests__/phoneSheetSource.test.ts`

**Interfaces:**
- Produces:
  ```ts
  media.facing: 'user' | 'environment'
  media.canFlip: boolean                         // on a phone, camera on, two or more cameras
  flipCamera(): Promise<string | null>           // null, or what to tell the person
  ```

- [ ] **Step 1: Write the failing tests:** on a phone the camera starts with `facingMode: 'user'` and no preview, whatever `alwaysPreviewVideo` says, and the setting itself is not changed; on a computer nothing is different; `flipCamera` keeps the same published track; when the other camera fails, the first is asked for again and the person is told; a second press while one is under way does nothing; leaving the call resets to the front.
- [ ] **Step 2: Write the failing source test:** a fifth circle between the camera and Leave, only while `media.canFlip`; the row's gap is 12px with five circles and circles are 48px below 360px; Leave ignores a press for 300ms after the number of circles changes; the circle's name is "Switch to the back camera" or "Switch to the front camera"; it fades with the others.
- [ ] **Step 3: Run** both → FAIL. **Step 4: Implement. Step 5: Run** with `npx vitest run src` and `npx vue-tsc --noEmit` → PASS.
- [ ] **Step 6: Commit** `Switch cameras in a call on a phone, and skip the preview there`.

### Task 4: See it work

**Files:**
- Create: `scripts/phone-status-camera.e2e.mjs`

- [ ] **Step 1: Write the script:** two accounts; one signs in at 390 wide with touch, then also at 1280; the other sees phone, dot, phone. In a call with two fake cameras at 320, 360 and 390: the row fits with five circles, measured; switching keeps the other side's video running, with no gap longer than the switch; double presses do nothing twice.
- [ ] **Step 2: Run** → all `ok`, then the whole suite in parallel parts and both typechecks. Update row 6b in `docs/ROADMAP.md` now that it is built. **Step 3: Commit** `Check phone status and the camera switch end to end`.
- [ ] **Step 4: For the owner, on a real phone, since fake cameras prove little:** the front camera comes first; the switch turns it round; the other person's picture does not freeze for long; back to the front; the same with a headset on and with the call screen on its side.
