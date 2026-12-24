# Channel Access Rules (slice 1) Implementation Plan

> Executed in the session that wrote it, test-first (superpowers:executing-plans), with one
> Sonnet review of the whole branch at the end.

**Goal:** access to a channel is enforced for as long as something is happening.

**Architecture:** two small server modules hold the rules (`utils/voiceAccess.ts`,
`utils/messageAccess.ts`); `sockets/callAccess.ts` applies the voice rule to live calls and is
called from `refreshChannelAccess`, the delete handlers and the roster sweep.

**Spec:** `docs/superpowers/specs/2026-12-23-channel-access-design.md`

## Global constraints

- Tests first; LiveKit is faked, the database is real (`sykord_test_access`).
- Voice rule: `view && (connect || movedIn)`. Token `ttl`: `'10m'`.
- A failed lookup never removes anybody. Only 24-hex identities are people.
- The person removed is told on their own room (`user:<id>`), before LiveKit removes them.

## Review focus

- The music participant in a swept room: left alone.
- A database error during the sweep: nobody removed.
- The owner and an Administrator: never removed, whatever the overwrites say.
- A person in another server's voice channel when this server's roles change: untouched.
- Server mute or deafen already imposed, then an unrelated role change: stays imposed.

## Task 1: messages

**Files:** create `server/utils/messageAccess.ts`, `server/__tests__/messageAccess.test.ts`;
modify `server/sockets/chatSocket.ts` (edit, delete, pin, react),
`server/controllers/messagesController.ts` (PATCH, DELETE).

**Produces:** `messageAccessFor(msg: { conversationId: string; kind: string }, userId: string):
Promise<{ open: boolean; bits: bigint | null }>` (`bits` null outside channels).

- Tests: no View: react, pin, edit, delete (socket) and PATCH, DELETE refused; no Send: edit
  refused, delete allowed; kicked member: edit and delete refused; group leaver: edit refused;
  a member with access: all still work.

## Task 2: live calls on a permission change

**Files:** create `server/utils/voiceAccess.ts`, `server/sockets/callAccess.ts`,
`server/__tests__/callAccessLive.test.ts`; modify `server/sockets/visibility.ts`,
`server/controllers/voiceModerationController.ts`, `server/utils/voiceModeration.ts`,
`server/sockets/chatSocket.ts` (`canJoinCall`).

**Produces:**
- `voiceAccessFor(channelId: string, userId: string): Promise<VoiceAccess | null>` with
  `VoiceAccess = { allowed: boolean; permits: VoicePermits; restriction: VoiceRestriction;
  channel; server }`; null means "could not tell".
- `mayStayInVoice(a: { view: boolean; connect: boolean }, movedIn: boolean): boolean`
- `enforceCallAccess(serverId: string, only?: string[]): Promise<void>`

- Tests, one per trigger: member role removed, role permissions edited, role deleted, channel
  overwrite, category overwrite, move into a private category. Negatives: owner, administrator,
  another server, unaffected member. Speak and Video lost: `updateParticipant` with the narrowed
  sources, microphone muted, screen-share audio left.

## Task 3: deletes, sweep, token

**Files:** modify `server/controllers/channelsController.ts` (deleteChannel),
`server/controllers/serversController.ts` (deleteServer), `server/sockets/chatSocket.ts`
(`reconcileRoom`), `server/controllers/voiceController.ts` (ttl); extend the test file.

- Tests: delete channel and delete server remove the people in the call; the sweep removes a
  listed identity who may not be there (lost access, kicked, banned) and leaves `svc:music` and
  people who may; a failing lookup removes nobody; token `exp - nbf` is 600.

## Task 4: invite and missed

**Files:** modify `server/controllers/invitesController.ts`,
`server/controllers/missedController.ts`; tests in `invites.test.ts`, `missed.test.ts`.

## Task 5: the app

**Files:** create `src/composables/voiceEviction.ts` and its test; modify
`src/views/ChatApp.vue` (`onVoiceDisconnected`), `src/composables/useVoice.ts`
(`onLocalPermissionsChanged`).

**Produces:** `endsMyCall(p: { userId: string; channelId: string }, me: { id?: string; kind:
string | null; convId: string | null }): boolean`; `videoWasTaken(before: boolean, after:
boolean): boolean`.

## Task 6: verification

Full server and client suites, `npm run typecheck`, `npm run build`, one Sonnet review.
No push without the owner's word.
