# Link previews in the app, with files and GIFs: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Readers see style A cards under messages with links, GIFs that play without telling another site who reads, and previews of common files, uploaded or linked.

**Architecture:** The server resolver learns three more kinds (`gif`, `audio`, `file`), and an upload gets a short text excerpt. In the app, pure rules live in `src/utils/linkPreviews.ts`, the socket event lands in the message stores through `src/composables/linkPreviewSync.ts`, and two components draw the cards. A file row is one component, used by uploads and by file links.

**Tech Stack:** Node 22, Mongoose 8, Vue 3 `<script setup>`, Web Animations through `src/motion`, Vitest 4 in node (components are checked from source, as `attachmentRenderSource.test.ts` does).

**Spec:** `docs/superpowers/specs/2026-12-27-link-previews-design.md`, sections 2, 3, 11 and 12

## Global constraints

- No new dependency, no `npm install`. `node_modules` is a junction to another checkout.
- Work only in `H:\projects\sykord-wt\link-previews`. Never edit `H:\projects\sykord`. Do not touch `src/views/ChatApp.vue` (Task 9 alone may, in a commit of its own), `src/composables/useMobileNav.ts`, `server/controllers/conversationsController.ts`.
- Commit locally in small steps, only your own files (`git add <paths>`, then `git commit -m … -- <paths>`). No push, no branch switch, no stash, no reset.
- The repo is public: made-up hosts end in `.example`; no server addresses; no names of private services.
- No test may reach the internet.
- Code style: no semicolons, single quotes, two spaces, a short comment at the top of each file on what it is for and why it is shaped that way. Plain words, no em dashes.
- UI copy, exact: `Remove preview`, `Play`, `Pause`, `Watch on YouTube`, `Adult content`, `Show picture`, `Show`, `Show more`, `Show less`, `Show preview`, `Open`, `Download`, `Couldn't remove the preview.`, `Show link previews`.
- Text from a site or a file is drawn with `{{ }}`, never `v-html`. Every `href` and `src` made from a preview is `http:` or `https:` or a path on this server.
- Styles use tokens only. No literal colours, no literal durations in CSS, no transition on a layout property. JS motion goes through `springAnimate` / `tweenAnimate` from `@/motion`.
- Card values: width at most 400 px, `--bg-floor`, `1px solid var(--hover)`, radius `--edge-lg`, 6 px above. Site 12 px `--text-3`; title 15 px 600 `--text-strong`, 2 lines; description 13 px `--text-2`, 2 lines. Touch targets 40 px or larger.

Test command:

```bash
cd /h/projects/sykord-wt/link-previews && MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_previews_X TEST_MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_previews_X JWT_ACCESS_SECRET=test-access-secret JWT_REFRESH_SECRET=test-refresh-secret LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=devsecretdevsecretdevsecretdevsecret VOICE_SERVERS_FILE=none.json npx vitest run <files>
```

## Review focus

1. A message that is only a GIF link, when there is no picture for it: the link must show, never an empty message. (Tasks 5, 7)
2. A card that arrives above someone who has scrolled up: what they read stays where it is. (Task 10)
3. A file named to look like something else, uploaded or linked: the real ending shows. (Tasks 2, 3)
4. Your own message gets its card although it had a temporary id when the event came. (Task 4)
5. A price older than three days, or a preview with every optional part missing: the card still looks whole. (Tasks 5, 7)

## Shared shapes

Server, `server/previews/types.ts`; the app's `LinkPreview` in `src/types/index.ts` is `WirePreview` with `price.at: string`:

```ts
export type PreviewKind = 'youtube' | 'steam' | 'page' | 'image' | 'gif' | 'video' | 'audio' | 'file'
```

| kind | picture | title | media |
|---|---|---|---|
| `image`, `gif` | the stored picture, never null | file name, or the GIF's title | `{ mime, width, height, size }` of the stored bytes |
| `video` | null | file name | `{ mime, width, height, size }` |
| `audio`, `file` | null | clean file name with its ending | `{ mime, width: null, height: null, size }` |

Uploads: `EmbeddedAttachment.snippet: string | null` on the server, `Attachment.snippet?: string | null` in the app.

---

### Task 1: GIFs in the resolver

**Files:** Modify `server/previews/types.ts`, `server/previews/resolve.ts`; Create `server/previews/gifs.ts`; Test `server/__tests__/previewsGifs.test.ts`; Modify `.env.example`, `deploy/compose.yaml` (comments only: `known` is YouTube, Steam, Tenor and Giphy)

**Produces:** `isAnimated(body: Buffer): boolean` (a GIF, or a WebP whose `VP8X` chunk has flag bit `0x02` at byte 20); `isGifPage(url: URL): boolean` (host `tenor.com` or `giphy.com` or a subdomain, path starting `/view/`, `/gifs/`, `/stickers/` or `/clips/`); `gifTitle(title: string): string` (cuts ` - Discover & Share GIFs`, ` - Find & Share on GIPHY` and what follows).

- [ ] **Step 1: failing tests**, through `resolveLink` with a made-up fetcher as in `previewsResolve.test.ts`:
  - a link answering `image/gif` gives `kind: 'gif'` with `media.mime === 'image/gif'` and `media.size` the number of bytes; a still PNG stays `kind: 'image'` and now also has `media`; an animated WebP is `gif`, a still WebP is `image`
  - a Tenor page whose `og:image` is a GIF gives `kind: 'gif'`, `site: 'Tenor'`, the cut title, the stored picture, `description: null`
  - its picture may be up to 8 MB (assert `rule('image/gif').maxBytes === 8 * 1024 * 1024` for that request), other page pictures stay at 4 MB
  - a Tenor or Giphy page whose picture cannot be stored answers `{ state: 'nothing' }`, not a card without a picture; if the picture is stored but not animated, the ordinary `page` card
  - `https://tenor.com/` and `https://tenor.com.evil.example/view/x` are ordinary pages
  - with `knownOnly`, a Tenor link is fetched and `media1.tenor.com` allowed; another host is not
- [ ] **Step 2: run, see them fail. Step 3: implement. Step 4: run, plus `previewsResolve`, `previewsProviders`, `previewsService`, `previewsFlow`: all pass. Step 5: commit** `feat: GIF links get the GIF itself, from this server`

### Task 2: Links straight to a file

**Files:** Create `server/previews/files.ts`; Modify `server/previews/resolve.ts`; Test `server/__tests__/previewsFiles.test.ts`

**Produces:** `linkedFile(asked: URL, final: URL, type: string): { name: string; audio: boolean } | null`. The name is the last path part of `asked` if it has a common ending, else of `final` (and of `final` when both have one and they differ), decoded, through `cleanFileName` from `server/utils/attachmentSniff.ts`. Null without a common ending. `audio` when the ending is an audio one, or the type starts `audio/`.

Common endings: `pdf doc docx odt rtf txt md epub pages`, `xls xlsx csv ods tsv numbers`, `ppt pptx odp key`, `zip 7z rar tar gz tgz bz2 xz jar iso dmg`, `mp3 wav flac ogg oga opus m4a aac`, `js ts json css py go rs java c cpp h sh bat ps1 yml yaml xml toml ini log sql lua diff patch`, `exe msi apk deb rpm appimage`.

- [ ] **Step 1: failing tests**
  - `application/pdf` at `/files/Rules%20v2.pdf` gives `{ kind: 'file', title: 'Rules v2.pdf', site: 'files.example', picture: null, media: { mime: 'application/pdf', width: null, height: null, size: 12345 } }`, size from the declared length; no length and a complete body: the body's size; no length and a cut body: `null`
  - a release link `/x/releases/download/v1/tool.zip` redirected to another host with an unreadable path keeps `tool.zip` and the site of the link as written
  - `audio/mpeg` gives `kind: 'audio'`; `application/octet-stream` at `song.mp3` too
  - `application/octet-stream` that is an MP4 inside stays `kind: 'video'`
  - `application/json` at `/api/items` answers `nothing`; HTML at `/x/report.pdf` is an ordinary page
  - a name with a right-to-left override (`invoice%E2%80%AEfdp.exe`) shows as `invoicefdp.exe`
  - the request's rule for these types is `{ maxBytes: 64 * 1024, over: 'cut' }`; with `knownOnly` nothing is fetched
  - nothing of the file is stored: `savePicture` is never called
- [ ] **Step 2 to 5** as in Task 1. Commit `feat: a link to a file gets its name, type and size`

### Task 3: The first lines of an uploaded file, and audio types

**Files:** Create `server/utils/textSnippet.ts`; Modify `server/utils/attachmentSniff.ts`, `server/models/Attachment.ts`, `server/models/Message.ts` (attachment sub-schema only), `server/services/attachments.ts`, `server/utils/attachmentStore.ts`, `server/controllers/attachmentsController.ts`; Test `server/__tests__/textSnippet.test.ts`, additions to `attachmentSniff.test.ts`, `attachments.test.ts`, `attachmentSends.test.ts`

**Produces:** `textSnippet(buf: Buffer, name: string): string | null`. Null unless the ending is one of `txt md log csv tsv json js ts jsx tsx vue css scss html xml svg yml yaml toml ini cfg conf env py go rs java kt c cpp h hpp cs sh bat ps1 sql lua srt vtt diff patch`, and the first 8 KB are valid UTF-8 (a byte order mark is dropped, a character cut at 8 KB is not an error) without a NUL. Result: `\r\n` becomes `\n`; control characters except `\n` and `\t` and all direction-changing and zero-width marks are removed; at most 200 characters a line, 12 lines, 1,000 characters in all, never half a character; no empty lines at the end; empty becomes null.

- [ ] **Step 1: failing tests** for each rule above, plus: an upload of `notes.txt` answers with `snippet`, the sent message and history carry it; `photo.png` and `data.bin` have `snippet: null`; a message saved without the field reads `null` and still sends
- [ ] **Step 2: failing tests for the type of audio**: `sniff` answers `{ kind: 'file', mime }` with `audio/mpeg` (`ID3`, or a valid MPEG layer III frame header), `audio/ogg` (`OggS`), `audio/flac` (`fLaC`), `audio/wav` (`RIFF….WAVE`), `audio/mp4` (`ftyp` with `M4A `). They are still served with `content-disposition: attachment`, `nosniff` and the sandbox policy. Text, HTML and SVG stay `application/octet-stream`
- [ ] **Step 3: implement** (`snippet` is made in `uploadAttachment` for `kind === 'file'`; `claimAttachments` and `toWire` pass it on). **Step 4: run** the five attachment test files and `messageSends` or its like. **Step 5: commit** `feat: an uploaded text file carries its first lines`

### Task 4: Previews reach the messages

**Files:** Modify `src/types/index.ts`, `src/composables/useMessageAdapter.ts`, `src/composables/useSocket.ts` (one import, one `_socket.on`), `src/composables/useApi.ts`; Create `src/composables/linkPreviewSync.ts`; Test `src/composables/__tests__/linkPreviewSync.test.ts`, addition to `useMessageAdapter.test.ts`

**Produces:** `Message.previews?: LinkPreview[]` (absent when empty), `Attachment.snippet?: string | null`; `receivePreviews(event: unknown): void`; `useApi().removePreview(messageId: string, previewId: string)` → `DELETE /messages/:id/previews/:pid`.

`receivePreviews` looks for `dbId === messageId` in all three stores of `useMessages()` (`dmMessages`, `groupMessages`, `serverMessages`) and sets `previews` on every copy. Not found: tried again every 250 ms for 10 s. A newer event for the same message replaces the waiting one. Anything that is not `{ messageId: string, previews: array }` is ignored.

- [ ] **Step 1: failing tests** with fake timers: known message in each store; a message whose `dbId` is set 2 s after the event; given up after 10 s with no timer left; the newer of two waiting events wins; an empty list removes the field; junk is ignored
- [ ] **Step 2 to 5.** Commit `feat: link previews reach the message they belong to`

### Task 5: The rules, without a component

**Files:** Create `src/utils/linkPreviews.ts`; Modify `src/utils/attachments.ts`; Test `src/utils/__tests__/linkPreviews.test.ts`, additions to `src/utils/__tests__/attachments.test.ts`

**Produces:**

```ts
export type CardShape = 'gif' | 'photo' | 'video' | 'game' | 'tile' | 'file' | 'row'
export const cardShape = (p: LinkPreview, many: boolean): CardShape
export const safeLink = (url: string): string | null
export const hidesText = (content: string, previews: readonly LinkPreview[] | undefined): boolean
export const steamLine = (s: SteamInfo, now?: number): { off: string | null; before: string | null; now: string | null; platforms: string }
export const videoChip = (y: YouTubeInfo): string | null
export const playerUrl = (y: YouTubeInfo): string | null
export const cardName = (p: LinkPreview): string
export const fitBox = (w: number, h: number, maxW: number, maxH: number): { width: string; aspectRatio: string }
// src/utils/attachments.ts
export const loadsGifDirectly = (content: string, beforePreviews?: boolean): boolean
export type FilePreview = 'text' | 'audio' | 'pdf' | null
export const filePreviewFor = (name: string): FilePreview
```

- [ ] **Step 1: failing tests**
  - `cardShape`: `gif` → `gif` and `image` → `photo` always; `file` and `audio` → `file` always; `page` → `row` always; `youtube`, `steam`, `video` → `video`, `game`, `tile` alone and `row` when `many`; `gif` or `image` without a picture → `row`
  - `safeLink`: `http` and `https` pass; `javascript:`, `data:` and nonsense give null
  - `hidesText`: true only when the trimmed content is exactly one link, that link is the `url` of a `gif` preview with a picture; false for an `image`, for other words, for two links, for no previews
  - `steamLine`: a price up to 3 days old shows (`-60%`, before, now), one millisecond older does not; free shows `Free`; not out yet shows `Coming 14 Mar, 2027` when the date has a digit, else `Coming soon`; platforms `Windows, Mac, Linux`
  - `videoChip`: `Playlist`; not playable `Plays on YouTube`; start 72 `Starts at 1:12`, 3672 `Starts at 1:01:12`; a Short `Short`; otherwise null
  - `playerUrl`: `https://www.youtube-nocookie.com/embed/<id>?autoplay=1&rel=0&start=72`; a list `…/embed/videoseries?list=<id>&autoplay=1&rel=0`; a video in a list keeps the video and adds `list`; null when not playable or an id does not match `/^[\w-]+$/`
  - `cardName`: `Title, on Site`; without a title the host of the link
  - `fitBox(1600, 900, 400, 300)` → `{ width: '400px', aspectRatio: '1600 / 900' }`; smaller pictures are not enlarged
  - `loadsGifDirectly`: a KLIPY `https` link always; any other lone `.gif` link only in a message from before link previews (the server sends `previews: null` for those, the adapter sets `beforePreviews`); longer text never
  - `filePreviewFor`: text for the endings of Task 3 without `svg`, audio for `mp3 wav ogg oga opus flac m4a aac`, `pdf`, else null
- [ ] **Step 2 to 5.** Commit `feat: rules for how a link preview is drawn`

### Task 6: `<link>` and the setting

**Files:** Modify `src/utils/richText.ts` (+ its test), `src/composables/useAppearance.ts` (+ a test), `src/components/modals/SettingsModal.vue`

- [ ] **Step 1: failing tests**: `renderMessage('<https://a.example/x>')` draws the link without the brackets, and so does `stripMarkers`; `<@Name>`, `<t:1:R>` and `a < b https://a.example >` are unchanged; the address is still escaped; `appearance.linkPreviews` is `true` by default, a saved `false` is kept, a saved `'no'` is ignored, and it is **not** in `THEME_FIELDS`
- [ ] **Step 2: implement.** Settings: a row after "Always underline links": label `Show link previews`, text `Cards, pictures and GIFs under messages with links. Playing a video connects you to YouTube.` with a `ToggleSwitch`. If the settings search has an index, add it there
- [ ] **Step 3: run, commit** `feat: a setting for link previews, and brackets that hide them`

### Task 7: The cards

**Files:** Create `src/components/chat/LinkPreviews.vue`, `src/components/chat/LinkCard.vue`; Modify `src/components/chat/MessageItem.vue`, `src/components/chat/MessageList.vue` (one prop), `src/components/chat/GifImage.vue` (emit `error`); Test `src/components/chat/__tests__/linkPreviewSource.test.ts`, and change the two GIF lines of `attachmentRenderSource.test.ts`

**Consumes:** Tasks 4 and 5; `FileRow.vue` from Task 8.

`LinkPreviews.vue`: props `{ previews: LinkPreview[] | undefined; messageId: string | undefined; author: string; canRemove: boolean }`, emits `gone: [previewId: string]` when a GIF's picture will not load. Always mounted while the setting is on, so the first card animates; cards there at mount do not. Keyed by `id`.

`LinkCard.vue`: props `{ p: LinkPreview; many: boolean; author: string; canRemove: boolean; busy: boolean }`, emits `remove`, `broken`.

- `MessageItem`: the text is hidden when `hidesText(...)` and the GIF has not failed; `GifImage` straight from the link only when `loadsGifDirectly(content, beforePreviews)` and there is no preview for it. `canRemove` is `isOwn || canModerate`; `MessageList` gives `canModerate` from `useServers().canInChannel(serverId, conversation, 'ManageMessages')`, false without a server.
- Shapes as in the review page: `video` 16:9 picture, play button, chip, then site and channel, title; `game` 460:215 art, then site, title, description, price line; `tile` 16:9 `--media-ground` with a play button, then site, title; `row` text left, 80 px square right (none without a picture), for a game the price line instead of the description; `photo` in `fitBox(…, 400, 300)`, opens `MediaViewer`; `gif` in `fitBox(…, 320, 240)` with `GifImage`.
- The title's link covers the card (`::after`). Play, X and "Show picture" lie above it. A playing row turns into the full shape.
- YouTube frame: `referrerpolicy="strict-origin-when-cross-origin"`, `allow="autoplay; encrypted-media; fullscreen; picture-in-picture"`, a `title`. The picture stays until the frame has loaded. Not playable: the play button is a link to YouTube with an "open" icon.
- A linked video or audio plays here only if its address is `https` (or the page itself is `http`); otherwise the card is just the link.
- Adult: the picture's `src` is not set until "Show picture".
- X: 28 px, hit area 40 px, `Remove preview`; on hover and keyboard focus. Not drawn with `@media (hover: none)`: a stray tap would remove a card for everyone, so a phone has it in the long-press menu (Task 9). A failed removal shows the toast and the card stays.

Motion spec (all through `@/motion`):

| Element | Trigger | Motion | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Card | arrives after mount | opacity 0 → 1, y 6 → 0 | 300 ms `EASE_CONTENT` | 4 → 0 | there at once |
| Card | removed | scale 1 → .92, opacity 1 → 0, then its height and margin close | 160 ms, then `glideHeight` on `closeUp` 200/16 | 0 → 4 | fade, closes at once |
| Play, X, "Show picture" | press | `v-press` .94, .94, .97 | `press` 550/30 | none | `v-press` rules |
| Thumbnail → player | frame loaded | opacity 1 → 0 | 200 ms ease-out | none | at once |
| Adult cover | "Show picture" | opacity 1 → 0 | 150 ms | 0 → 4 | there at once |
| X | hover, focus | opacity 0 → 1 | `--dur-1` | none | same |

**Taste vs project, settled:** the closing gap is a height glide. The owner took the recommended picks on 2026-12-27, this one among them, so it becomes the fourth named exception: DESIGN.md (motion rule 9 says "three"), the comment in `noLayoutAnimation.test.ts`, and the list in `src/motion/__tests__/glideAllowList.test.ts`.

- [ ] **Step 1: failing source tests** for: the frame's `referrerpolicy`; no `v-html`; no `src` on an adult picture before it is asked for; the container after `AttachmentList` and before `GroupInviteCard`; the text shown when a GIF is gone; every `href` through `safeLink`; `aria-label`s
- [ ] **Step 2: implement. Step 3: run** the chat, style and motion source tests and `npx vue-tsc --noEmit -p tsconfig.json`. **Step 4: commit** `feat: link previews in chat, by kind`

### Task 8: File rows

**Files:** Create `src/components/chat/FileRow.vue`, `src/components/chat/TextPreview.vue`, `src/composables/useAudioRow.ts`; Modify `src/components/chat/AttachmentList.vue`; Test `src/components/chat/__tests__/fileRowSource.test.ts`, `src/composables/__tests__/useAudioRow.test.ts`

**Produces:** `FileRow.vue` props `{ name: string; meta: string; href: string; download?: boolean; audio?: string | null; open?: boolean }`, default slot under the row, slot `actions` at its end; emits `open`. The look is today's `.file` card, moved, unchanged for a file without a preview.

- `useAudioRow(src: () => string | null)` → `{ state: 'idle' | 'loading' | 'playing' | 'paused' | 'failed', at, length, toggle(), seek(seconds) }`. Nothing loads before the first press. Starting one pauses the other. A file that cannot play becomes an ordinary row. Stops when the row goes away.
- Audio: the icon tile becomes the play button (`Play` / `Pause`, 40 px); once started, a seek bar (`<input type="range">` with a name, `--accent` fill) and `0:42 / 3:15` with tabular figures take the place of the type and size.
- `TextPreview.vue` props `{ url: string; size: number; snippet: string | null }`: a `--font-mono` 12.5 px block on `--bg-input`, long lines wrap. "Show more" only when there is more; it loads `Range: bytes=0-102399` once and shows it in a box at most 400 px high that scrolls; past 100 KB it says `First 100 KB. Download the file for the rest.` Without a snippet, `Show preview`.
- PDF: `Open` only when `appBridge() === null` and `navigator.pdfViewerEnabled`. It opens a blank tab at once, fetches the file, and points the tab at a blob of type `application/pdf`; on failure it closes the tab and downloads instead.

- [ ] **Step 1: failing tests** (the audio composable with a stand-in for `Audio`; source tests for the rest). **Step 2: implement. Step 3: run** as in Task 7. **Step 4: commit** `feat: previews for text, audio and PDF files`

### Task 9: "Remove preview" in the message menu

**Files:** Modify `src/composables/contextMenus/messageMenu.ts` (+ its test), and in a commit of its own the few lines of `openCtx` in `src/views/ChatApp.vue`; Create `src/composables/removePreviews.ts`

**Produces:** `MessageMenuState.previews: number`, `MessageMenuHandlers.removePreviews`; `removePreview(messageId, previewId): Promise<boolean>` and `removePreviewsOf(msg: Message): Promise<void>` (one after the other, one toast if any fails). `LinkPreviews.vue` uses the first.

- [ ] The item stands just before "Delete Message", label `Remove preview`, or `Remove previews` with two or more, only for `isOwn || can.deleteOthers`

### Task 10: In a real browser

Run by the lead, headless: a real server on port 3951 with two accounts, desktop and 390 px, dark and light. Each shape, several links, adult, removal by author and moderator, GIF-only with and without a picture, a card arriving at the bottom and above a scrolled-up reader, text, audio and PDF uploads, no request to another site before a press. Also: reduced motion; a card inside a chat bubble (a narrow parent); the YouTube player in Electron with a hidden window.
