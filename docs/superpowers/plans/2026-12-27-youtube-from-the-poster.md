# YouTube cards from the poster's app: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a server that cannot connect to YouTube, a YouTube link still gets its card, because the server asks the app of whoever posted it.

**Architecture:** The resolver says when YouTube was *unreachable* (not merely unhelpful). The preview service remembers that for the whole site and, for those links only, asks the author's own sockets and takes one answer from the Socket.IO acknowledgement. In the app a small registry knows what was sent from this device, and one module answers the question.

**Tech Stack:** Node 22, Socket.IO 4.8, Mongoose 8, Vue 3, Vitest 4 in node.

**Spec:** `docs/superpowers/specs/2026-12-27-link-previews-design.md`, section 13

## Global constraints

- No new dependency, no `npm install`. `node_modules` is a junction to another checkout.
- Work only in `H:\projects\sykord-wt\link-previews`. Never edit `H:\projects\sykord`. Do not touch `src/components/chat/MessageItem.vue`. `src/views/ChatApp.vue` gets one import and one line, in a commit of its own.
- Commit locally, only your own files (`git add <paths>`, then `git commit -m … -- <paths>`). No push, no branch switch, no stash, no reset.
- The repo is public: made-up hosts end in `.example`; nothing about any real server.
- No test may reach the internet: `fetch` comes in as a parameter.
- Code style: no semicolons, single quotes, two spaces, a short comment at the top of each file on what it is for and why it is shaped that way. Plain words, no em dashes.
- Limits, exact: failed try remembered 5 minutes, doubling to at most 60; 20 s for the whole answer; 20 links a member a minute; the app waits at most 5 s to learn that the message is its own, 5 s for one request, 10 s for one link; pictures of one answer together at most 600 KB.
- Settings copy, exact: `Cards, pictures and GIFs under messages with links. Playing a video connects you to YouTube, and posting a YouTube link may too.`

Test command (one database for you alone):

```bash
bash "$TEMP/vt.sh" <suffix> <files>
```

## Review focus

1. Two links in one message, one of them YouTube: the late card joins the first and wipes nothing, also when the first was removed meanwhile. (Task 1)
2. The author has two devices, or an old app that never answers: the right one answers, nothing hangs, no other card waits. (Tasks 1, 2)
3. A changed app answers with junk: wrong types, 1 MB of text, a picture that is none, more answers than links, twice. (Task 1)
4. The question arrives before the app has the answer to its own send. (Task 2)
5. A server that reaches YouTube and gets 404, 429 or 500: nobody is asked. (Task 1)

## Shared shapes

```ts
// message:previews:ask, server → the author's sockets, answered in the acknowledgement
{ messageId: string, links: { videoId: string | null, listId: string | null }[] }
// the answer; same order and length as `links`
{ links: ({ title: string, author: string | null, picture: ArrayBuffer | null } | null)[] } | null
```

### Task 1: the server asks

**Files:**
- Create: `server/previews/poster.ts`, `server/previews/posterAsk.ts`
- Modify: `server/previews/resolve.ts`, `server/previews/service.ts`
- Test: `server/__tests__/previewsPoster.test.ts` (new), `previewsResolve.test.ts`, `previewsService.test.ts`, `previewsFlow.test.ts`

**Interfaces, produced:**

```ts
// resolve.ts
export type ResolveResult = … | { state: 'failed'; unreachable?: true }
export const CARD_PICTURE_BYTES: number                       // the 4 MB already used by CARD_PICTURE

// poster.ts: what an answer is worth. No socket here.
export interface PosterAnswer { title: string; author: string | null; picture: Buffer | null }
/** Null when nothing in it is usable. Otherwise exactly `count` entries. */
export const readPosterAnswer: (raw: unknown, count: number) => (PosterAnswer | null)[] | null
export const posterPreview: (link: YouTubeLink, answer: PosterAnswer, save: SavePicture) => Promise<ResolvedPreview | null>

// posterAsk.ts: the socket side.
export const askPoster: (msg: SavedMessage, links: readonly YouTubeLink[], ms?: number) => Promise<(PosterAnswer | null)[] | null>

// service.ts, ServiceDeps
poster?: {
  ask: (msg: SavedMessage, links: readonly YouTubeLink[]) => Promise<(PosterAnswer | null)[] | null>
  savePicture: (body: Buffer, author: string) => Promise<PreviewPicture | null>
}
```

- [ ] **Step 1: `resolve.ts`.** Tests first, in `previewsResolve.test.ts`: for a YouTube link given directly, an oEmbed request that fails with `dns`, `unreachable`, `timeout` or `blocked` gives `{ state: 'failed', unreachable: true }`; status 404 stays `nothing`; 429 and 500 stay `{ state: 'failed' }` with no `unreachable`; 401 with an unreachable page stays `{ state: 'failed' }`; a link to another site that redirects to YouTube never gives `unreachable`, whatever fails; Steam never does. Then implement: a fourth `Miss`, `'unreachable'`, returned only by `youtube()` when `already` is undefined, turned into the result at the end. `blocked` counts because a network that blocks YouTube often answers its name with a private address.

- [ ] **Step 2: `poster.ts`.** Tests: a good answer gives `kind: 'youtube'`, `site: 'YouTube'`, cleaned title (≤200) and author (≤100), the link's own `videoId`, `start` and `type`, `playable: true`, and no `pictures` key; extra fields in the answer (`url`, `videoId`, `youtube`, `thumbnail_url`, `adult`, `playable`) change nothing; a title of control characters gives null; a title of 900,000 characters comes back cut in well under a second; `picture` counts only when it is a Buffer of 1 to `CARD_PICTURE_BYTES` bytes; bytes that are no picture give a card without one (the real `savePicture` decides); `readPosterAnswer` gives null for `undefined`, `null`, a string, an array, `{}`, `{ links: 'x' }`, `{ links: [] }`, all entries unusable, and a list longer or shorter than `count`. Implement `posterPreview` with `youtubeDraft(link, { title, author_name })`, so the cleaning is the same code; drop `pictures`; raw strings are cut to 2,000 characters before cleaning; `save` failing gives a card without a picture, never a throw.

- [ ] **Step 3: `posterAsk.ts`.** Tests with a real Socket.IO server (`withSocketServer`, `connectSocket` in `helpers`): only the author's sockets get the event, not the other person's; the payload has exactly the two keys and per link exactly `videoId` and `listId`; the first usable answer wins without waiting for a silent second socket; when every socket answers `null` it ends at once; a socket that never answers ends after `ms`; an answer that comes after that changes nothing; no socket at all gives null at once; an answer sent with an `ArrayBuffer` arrives as a Buffer. Implement: the author's sockets through `getIO()!.in('user:' + id).fetchSockets()`, `.timeout(ms).emitWithAck('message:previews:ask', …)` on each, default 20,000 ms, first one that `readPosterAnswer` accepts. It never rejects.

- [ ] **Step 4: `service.ts`.** Tests in `previewsService.test.ts`, with `resolve` and `poster` given by hand:
  - unreachable → `ask` called once with the message and the parsed links, in order; the card is written and sent; `title` and `start` as expected;
  - `found`, `nothing` and plain `failed` → `ask` never called;
  - the answer is not cached: a second message with the same link asks again, and another author's message never shows the first one's title;
  - the site is remembered: after one unreachable link, another YouTube link does not call `resolve`; after 5 minutes it does; a second failure lasts 10, then 20, 40, 60, 60; four links failing together count as one failure; any other result from `resolve` for a YouTube link sets it back to 5 and ends it; a link already waiting in the queue does not start a try of its own once the site is marked;
  - a link to another site is untouched by the mark;
  - the other links' cards are written and sent before the answer, and the answer adds its own without losing them, in the order written; one of the first cards removed in between stays removed;
  - text changed, message deleted, or a newer save while waiting: nothing is written or sent, and the picture is not stored when the wait ended by a newer save;
  - no `poster`, or a link without "Embed links": never asked;
  - the 21st link of one author within a minute is not asked about; another author's is; the same link posted 21 times counts 21;
  - the log line becomes `[previews] could not reach YouTube; the app of whoever posts a link to it is asked instead.`, at most once an hour.
  
  Implement: the check for the mark sits in `lookup` after the cache and again when a fetch gets its turn; an unreachable result is not put in the cache (the mark covers it); the limiter behind `mayAsk` becomes a small factory used twice; in `job`, write and send what was found first, then `Promise.race([poster.ask(…), outdated])`, then the pictures, then the second write. `startPreviews` passes `poster` unless the mode is `off`.

- [ ] **Step 5: whole way.** In `previewsFlow.test.ts`, through `startPreviews()` with the mocked fetcher failing with `timeout`: a DM, a group and a channel message (over REST) each reach the author's socket, which answers; both people get `message:previews` with a picture address on this server; history has it too. With `config.previews.mode = 'off'` nothing is asked; with `known` it is.

- [ ] **Step 6:** `npx tsc -p tsconfig.server.json --noEmit` clean; all `server/__tests__/previews*.test.ts` pass; commit (one or a few commits).

### Task 2: the app answers

**Files:**
- Create: `src/composables/sentHere.ts`, `src/utils/youtubeLookup.ts`, `src/composables/previewAsk.ts`
- Modify: `src/composables/useSocket.ts`, `src/composables/useApi.ts`, `src/views/ChatApp.vue`, `src/components/modals/SettingsModal.vue`, `.env.example`
- Test: `src/composables/__tests__/sentHere.test.ts`, `src/utils/__tests__/youtubeLookup.test.ts`, `src/composables/__tests__/previewAsk.test.ts`

**Interfaces, produced:**

```ts
// sentHere.ts. Imports nothing: useSocket's tests run without a page.
/** Hands the same promise back. `id` when it is known already (an edit). */
export const sentFromHere: <T>(sending: Promise<T>, id?: string) => Promise<T>
export const wasSentHere: (messageId: string, waitMs?: number) => Promise<boolean>   // 5000

// youtubeLookup.ts
export interface VideoFacts { title: string; author: string | null; picture: ArrayBuffer | null }
export const lookUpYouTube: (
  link: { videoId: string | null; listId: string | null }, maxPicture: number, get?: typeof fetch,
) => Promise<VideoFacts | null>

// previewAsk.ts
export const answerPreviewAsk: (event: { ask: unknown; reply: unknown }) => Promise<void>
```

- [ ] **Step 1: `sentHere.ts`.** It learns the id from `message._id` in what the send resolves to. Tests: known at once after a send returned; known when the question comes first and the send returns 50 ms later; `false` at once when nothing is being sent; `false` after `waitMs` when a send never returns; a send that never returns does not keep a later one from being recognised; a rejected send still rejects for the caller and causes no unhandled rejection; an edit is known before it returns; only the newest 100 ids are kept.

- [ ] **Step 2: `youtubeLookup.ts`.** Tests with a made-up `get`: asks `https://www.youtube.com/oembed?format=json&url=<encoded watch or playlist address>` with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`, and the same for pictures; an id that is not `/^[\w-]{11}$/` (video) or `/^[\w-]{2,64}$/` (list) makes no request; not ok (401, 403, 404) → null and no picture request; no title, or a title that is no string → null; pictures tried in the order `hq720`, `maxresdefault`, `mqdefault`, `hqdefault` on `https://i.ytimg.com/vi/<id>/`, the first that is ok, not empty and at most `maxPicture` bytes wins (a 404 there has a body, so `ok` decides); a playlist uses `thumbnail_url` only when it is `https` on `ytimg.com` or below; no picture → facts without one; a request that throws or hangs 5 s is a miss; 10 s in all. Use an `AbortController` with a timer, not `AbortSignal.timeout`, for older web views.

- [ ] **Step 3: `previewAsk.ts`.** Tests (mock `../materialScheme` as `linkPreviewSync.test.ts` does): setting off → `reply(null)`, no request; not sent here → `reply(null)`, no request; setting switched off while waiting → no request; sent here → `{ links: [...] }` in order with null for a miss; all missed → `null`; more than 4 links → only the first 4 are looked up and the answer still has one entry per link; the picture limit is 600 KB divided by the number of links; a broken question (`undefined`, no list, no `reply`) neither throws nor asks. `reply` is called exactly once.

- [ ] **Step 4: wiring.** `useSocket.ts`: `onPreviewAsk` beside `onPreviews` in `_h` (default answers `null`), `_socket.on('message:previews:ask', (ask, reply) => _h.onPreviewAsk({ ask, reply }))` beside `message:previews`, and `sentFromHere(…)` around the calls in `sendDMSocket`, `sendReplySocket`, `sendGroupSocket` and `sendEditSocket` (with the id). `useApi.ts`: around `sendDMRest`, `sendGroupRest`, `sendChannelRest`. `ChatApp.vue`, own commit: the import and `socketOn('onPreviewAsk', answerPreviewAsk)` under the `onPreviews` line. A source test in `previewAsk.test.ts` pins these, as `linkPreviewSync.test.ts` does for its own.

- [ ] **Step 5: words.** The Settings sentence above. In `.env.example`, after the list of the three modes: `# If your server cannot reach YouTube (some networks block it), the app of` / `# whoever posts a YouTube link looks up its title and picture instead.`

- [ ] **Step 6:** `npx vue-tsc --noEmit` clean; the new tests, every `useSocket.*` test, `linkPreviewSync`, `appearanceLinkPreviews` and the design guard tests pass; commit.

### Task 3: proof in the real app

By the lead, outside the repo: a real API process whose connections to YouTube hang, headless Chrome as the poster and as the reader, and the same again with YouTube reachable.
