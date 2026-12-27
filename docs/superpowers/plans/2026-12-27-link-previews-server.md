# Link previews, server side: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A message with links gets preview data from the server, a moment after it is sent, without slowing the send and without letting a link reach anything private.

**Architecture:** One folder, `server/previews/`, does everything. Pure parts (link picking, page reading, YouTube and Steam parsing) have no network and no database. One fetcher owns every outgoing connection. A service listens to a hook in the `Message` model, resolves links through a cache, writes the result to the message conditionally and sends `message:previews`.

**Tech Stack:** Node 22 `http`/`https`/`dns`, Express 4, Mongoose 8 on MongoDB 4.4 standalone, Socket.io 4, Vitest 4, Supertest.

**Spec:** `docs/superpowers/specs/2026-12-27-link-previews-design.md`

## Global constraints

- No new dependency. No `npm install`. `node_modules` is a junction to another checkout.
- Work only in `H:\projects\sykord-wt\link-previews`. Never edit `H:\projects\sykord`. Do not touch `server/controllers/conversationsController.ts`, `src/views/ChatApp.vue`, `src/composables/useMobileNav.ts` or anything else in `src/`.
- Commit locally in small steps, only your own files (`git add <paths>`, then `git commit -m … -- <paths>`). No push, no branch switch, no stash, no reset.
- The repo is public: made-up hosts end in `.example`, no real saved answers from YouTube or Steam, no server addresses, no names of private services.
- No test may reach the internet. Every test passes its own fetcher or resolver.
- `server/` compiles with lib ES2020 (`npx tsc --noEmit -p tsconfig.server.json` must stay clean).
- Code style of the repo: no semicolons, single quotes, two spaces, a short comment at the top of each file saying what it is for and why it is shaped that way. Plain words.
- Values, exact: ports 80 and 443; 3 redirects; 5 s per request; 10 s per link; page 512 KB; JSON 512 KB; card picture 4 MB; linked picture 8 MB; video probe 64 KB; picture sides ≤ 8192 px and ≤ 40,000,000 px in total; 4 links per message; 4 fetches at once; 100 waiting; 20 new fetches per member per minute; cache 500 entries, 6 h found, 1 h Steam, 30 min nothing, 5 min failed; first send of an event ≥ 300 ms after the save; title 200, description 350, site 60, author 100 characters.

Test command (each worker uses its own database name, so runs do not wipe each other):

```bash
cd /h/projects/sykord-wt/link-previews && MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_previews_X TEST_MONGO_URI=mongodb://127.0.0.1:27017/sykord_e2e_previews_X JWT_ACCESS_SECRET=test-access-secret JWT_REFRESH_SECRET=test-refresh-secret LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=devsecretdevsecretdevsecretdevsecret VOICE_SERVERS_FILE=none.json npx vitest run server/__tests__/<file>
```

## Review focus

1. A Wikipedia-style link with brackets in it, `https://en.wiki.example/wiki/Foo_(bar)`: the closing bracket belongs to the link. (Task 3)
2. A page in Persian or Arabic, or in an old character set: the title arrives readable, joiners kept. (Task 3)
3. Someone edits the message twice quickly while the first link is still loading: the card for the first link never appears. (Task 6)
4. The database write for a preview must not make a message look edited or newer (`updatedAt`, `edited` unchanged). (Task 6)
5. One very slow site must not hold up other people's previews for long: 4 at once, each at most 10 s. (Task 6)

## Files

| File | Job |
|---|---|
| `server/previews/types.ts` | Shared types: `LinkPreview`, `WirePreview`, `Draft` |
| `server/previews/urlGuard.ts` | Which addresses may be contacted |
| `server/previews/safeFetch.ts` | The only place that opens a connection |
| `server/previews/text.ts` | Cleaning text that came from a site |
| `server/previews/links.ts` | Picking links out of a message |
| `server/previews/pageMeta.ts` | Reading a page's `<head>` |
| `server/previews/youtube.ts`, `steam.ts` | Addresses and answers of the two known sites |
| `server/previews/resolve.ts` | One link in, one preview (without id) out |
| `server/models/LinkPicture.ts`, `server/previews/pictures.ts` | Storing, serving and clearing pictures |
| `server/previews/hook.ts` | The one-line seam between the `Message` model and the service |
| `server/previews/service.ts` | Cache, queue, limits, writing to the message |
| `server/previews/broadcast.ts` | Sending `message:previews` to the right rooms |
| `server/controllers/previewsController.ts`, `server/routes/previews.ts` | `GET` picture, `DELETE` preview |

Shared types. `server/previews/types.ts` already exists, with these and the fetch types of Task 2 (`FetchFail`, `ReadRule`, `FetchRequest`, `FetchOutcome`, `Fetcher`). Import them; do not redeclare them:

```ts
export type PreviewKind = 'youtube' | 'steam' | 'page' | 'image' | 'video'
export interface PreviewPicture { key: string; width: number; height: number }
export interface YouTubeInfo { type: 'video' | 'short' | 'playlist'; videoId: string | null; listId: string | null; start: number; playable: boolean }
export interface SteamPrice { now: string; before: string | null; discount: number; at: Date }
export interface SteamInfo {
  appId: number; type: string; free: boolean; ageLimit: number
  price: SteamPrice | null
  platforms: ('windows' | 'mac' | 'linux')[]
  release: { soon: boolean; date: string | null }
}
export interface MediaInfo { mime: string; width: number | null; height: number | null; size: number | null }

/** What a link turned out to be, before it belongs to a message. */
export interface ResolvedPreview {
  kind: PreviewKind
  site: string | null; title: string | null; description: string | null; author: string | null
  picture: PreviewPicture | null
  adult: boolean
  youtube?: YouTubeInfo; steam?: SteamInfo; media?: MediaInfo
}
/** The same, before its picture has been fetched: addresses to try, best first. */
export interface Draft extends Omit<ResolvedPreview, 'picture'> { pictures: string[] }
/** As stored on a message. */
export interface LinkPreview extends ResolvedPreview { id: string; url: string }
/** As sent to the app. */
export interface WirePreview extends Omit<LinkPreview, 'picture'> { picture: { url: string; width: number; height: number } | null }

export const wirePreviews = (list: readonly LinkPreview[] | null | undefined): WirePreview[]
// picture → { url: `/messages/previews/${key}`, width, height }
```

---

### Task 1: Address guard

**Files:** Create `server/previews/urlGuard.ts`. Test `server/__tests__/previewsUrlGuard.test.ts`. Read first: `music/src/urlGuard.ts` (same idea; do not import from it).

**Interfaces, produces:**

```ts
export const addressBlocked = (address: string, own?: ReadonlySet<string>): string | null   // null = public
export interface Approved { url: URL; addresses: { address: string; family: 4 | 6 }[] }      // IPv4 first
export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>
export const approve = (raw: string | URL, opts?: { resolve?: Resolver; own?: ReadonlySet<string> }):
  Promise<{ ok: true; value: Approved } | { ok: false; reason: 'url' | 'blocked' | 'dns' }>
```

Rules: `http:`/`https:`; port empty, 80 or 443; no username or password; hostname literal or resolved with `dns.promises.lookup(host, { all: true, verbatim: true })`; every answer must pass `addressBlocked`, else `blocked`. IPv4 list as in the music guard. IPv6: parse to eight 16-bit groups (accept dotted tail, zone index stripped, uppercase); `::ffff:0:0/96` is judged as its IPv4; everything outside `2000::/3` is blocked; inside it `2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20` are blocked. Anything that does not parse is blocked. `own` defaults to this machine's addresses from `os.networkInterfaces()`, read on each call.

- [ ] **Step 1: Failing tests.** `it.each` over blocked: `0.0.0.0`, `10.0.0.0`, `10.255.255.255`, `100.64.0.1`, `100.127.255.255`, `127.0.0.1`, `127.255.255.255`, `169.254.169.254`, `172.16.0.0`, `172.31.255.255`, `192.0.0.8`, `192.0.2.1`, `192.88.99.1`, `192.168.0.1`, `198.18.0.1`, `198.19.255.255`, `198.51.100.1`, `203.0.113.1`, `224.0.0.1`, `240.0.0.1`, `255.255.255.255`, `::`, `::1`, `::127.0.0.1`, `::ffff:127.0.0.1`, `::ffff:7f00:1`, `::ffff:10.0.0.1`, `::ffff:0:127.0.0.1`, `64:ff9b::7f00:1`, `64:ff9b:1::1`, `100::1`, `fc00::1`, `fd12::1`, `fe80::1`, `fe80::1%eth0`, `fec0::1`, `ff02::1`, `2001::1`, `2001:20::1`, `2001:db8::1`, `2002:7f00:1::1`, `3fff::1`, `not-an-ip`, `''`. Over allowed: `1.1.1.1`, `9.255.255.255`, `11.0.0.0`, `100.63.255.255`, `100.128.0.0`, `172.15.255.255`, `172.32.0.0`, `192.167.255.255`, `198.17.255.255`, `198.20.0.0`, `223.255.255.255`, `2606:4700::1111`, `2A00:1450:4001::1`, `::ffff:1.1.1.1`. `own` containing `1.2.3.4` blocks it.
- [ ] For `approve`, with a fake resolver: blocked for `http://2130706433/`, `http://0x7f.0.0.1/`, `http://0177.0.0.1/`, `http://127.1/`, `http://[::1]/`, `http://[::ffff:10.0.0.1]/`, `http://localhost/` (resolver answers `127.0.0.1`), a name with one public and one private answer, a name with no answers (`dns`), a resolver that throws (`dns`). `url` for `ftp://a.example/`, `file:///etc/passwd`, `http://a.example:8080/`, `https://a.example:22/`, `http://u:p@a.example/`, `not a url`. Ok for `https://a.example:443/x?y#z` and `http://a.example/`, with IPv4 answers before IPv6 ones.
- [ ] **Step 2:** Run, see them fail. **Step 3:** Implement. **Step 4:** Run, see them pass; `npx tsc --noEmit -p tsconfig.server.json` clean.
- [ ] **Step 5:** Commit `feat: guard for addresses a link preview may contact`.

### Task 2: Fetcher

**Files:** Create `server/previews/safeFetch.ts`. Test `server/__tests__/previewsSafeFetch.test.ts`. Read first: `music/src/safeFetch.ts` and its comments.

**Interfaces, consumes:** `approve`, `Approved` from Task 1. **Produces:**

```ts
export type FetchFail = 'url' | 'blocked' | 'dns' | 'unreachable' | 'timeout' | 'status' | 'type' | 'too-big' | 'encoding' | 'redirects'
export interface ReadRule { maxBytes: number; over: 'cut' | 'fail'; stopAtHeadEnd?: boolean }
export interface FetchRequest {
  accept: string
  /** Chosen from the answer's type (lower case, no parameters); null = not wanted. */
  rule: (contentType: string) => ReadRule | null
  /** Epoch ms. Nothing runs past it. */
  deadline: number
  /** Checked for the first address and every redirect. */
  allowHost?: (hostname: string) => boolean
}
export type FetchOutcome =
  | { ok: true; url: string; type: string; charset: string | null; length: number | null; body: Buffer; complete: boolean }
  | { ok: false; reason: FetchFail; status?: number }
export type Fetcher = (url: string, req: FetchRequest) => Promise<FetchOutcome>
export const createFetcher = (opts?: { approve?: typeof approve; requestMs?: number; ca?: string }): Fetcher
export const fetchPublic: Fetcher   // = createFetcher()
```

Behaviour: `GET` only, `agent: false`, `host` = an approved address, `Host` header = `url.host`, `servername` = hostname for https (none when it is a literal address). On connect failure try the next approved address, at most two. On `connect` compare `socket.remoteAddress` (with `::ffff:` removed) with the address asked for; destroy and answer `blocked` when it differs. Headers sent: `Host`, `User-Agent: Skycord/<config.version> (+link preview)`, `Accept`, `Accept-Language: en`, `Accept-Encoding: identity`; nothing else. Redirects 301, 302, 303, 307, 308 with `Location`: resolve against the current URL, drop the hash, run `allowHost` and `approve` again, at most 3. Any other non-2xx: `status`. 204 or missing content type: `type`. `Content-Encoding` other than empty or `identity`: `encoding`. Bytes are counted as they come; past `maxBytes`, `cut` ends with `complete: false` and `fail` answers `too-big`; a `Content-Length` above `maxBytes` with `fail` answers `too-big` without reading. `stopAtHeadEnd` stops once `</head` or `<body` has been seen (case-insensitive, also when split across chunks). One hard timer per request, `min(requestMs = 5000, deadline - now)`, covers look-up, connecting and reading. The socket is always destroyed when done, and the promise settles exactly once and never rejects.

- [ ] **Step 1: Failing tests** against `http.createServer` on `127.0.0.1:0`, with an injected `approve` that returns the local address and rewrites the port (`new URL` with the test port), so the guard's port rule is covered by Task 1 and not here. Names: "reads a small page"; "stops at the end of head" (body 5 MB after `</head>`, asserts `body.length < 100_000`); "stops when </head is split over two chunks"; "cuts a page over the cap"; "fails a picture over the cap"; "refuses by declared length without reading"; "gives up on a server that never answers" (`requestMs: 200`, settles < 1000 ms); "gives up on a server that drips one byte at a time" (`requestMs: 300`); "never runs past the deadline"; "follows three redirects, not four"; "judges every redirect again" (second hop: injected `approve` answers blocked; asserts the second server saw no request); "checks allowHost on a redirect"; "relative redirect"; "403 page is not a result"; "refuses an unwanted type and closes the connection"; "refuses a compressed answer"; "sends no cookie, referrer or authorization" (asserts the exact header names received, lower case, are a subset of `host, user-agent, accept, accept-language, accept-encoding, connection`); "a socket that is not where it should be" (inject an `approve` that names `127.0.0.2` while the server is reached at `127.0.0.1` is not possible, so export and test `sameAddress(a: string | undefined, b: string): boolean` with `::ffff:1.2.3.4` = `1.2.3.4`, case and IPv6 zero compression ignored, `undefined` false); "tries the second address when the first refuses"; "hangs up half way" gives `unreachable`; "asks by name over https" (self-signed certificate for `a.example` generated in the test with `openssl` is not available: use `https.createServer` with a certificate made once by the implementer for `a.example`, valid 100 years, stored in `server/__tests__/fixtures/previews-tls.ts`, trusted through `ca`; also assert that a certificate for another name fails with `unreachable`).
- [ ] **Step 2:** Run, see them fail. **Step 3:** Implement. **Step 4:** Pass, types clean. **Step 5:** Commit `feat: fetcher for link previews`.

### Task 3: Text, links and page reading

**Files:** Create `server/previews/text.ts`, `links.ts`, `pageMeta.ts`. Test `server/__tests__/previewsLinks.test.ts`, `previewsPageMeta.test.ts`.

**Interfaces, produces:**

```ts
// text.ts
export const cleanText = (raw: string | null | undefined, max: number): string | null
export const decodeEntities = (s: string): string
// links.ts
export const MAX_LINKS = 4
export const previewLinks = (content: string, opts?: { ownHosts?: readonly string[] }): string[]
export const cacheKey = (url: string): string           // href without the hash
// pageMeta.ts
export interface PageMeta { title: string | null; description: string | null; site: string | null; image: string | null; adult: boolean; declared: boolean }
export const decodeHtml = (body: Buffer, charset: string | null): string
export const readMeta = (html: string, baseUrl: string): PageMeta
```

`cleanText`: `wellFormed`, remove C0/C1 control characters (tab and line breaks become spaces), remove `U+202A–202E`, `U+2066–2069`, `U+FEFF`; keep `U+200C`, `U+200D`; collapse white space; trim; empty → null; longer than `max` is cut on a whole code point and ends in `…` with the total ≤ `max`. `decodeEntities`: numeric decimal and hex, and `amp lt gt quot apos nbsp hellip mdash ndash lsquo rsquo ldquo rdquo copy reg trade eacute` only; one pass; invalid numbers become `U+FFFD`.

`previewLinks`: remove ``` blocks and inline code with the same two patterns as `src/utils/richText.ts`; remove `<https://…>` spans; then scan for `[label](url)` and bare `https?://[^\s<>"']+`. From a bare link strip trailing `.,!?:;` and any `)` that has no `(` before it in the link, repeating. Keep only parseable http(s) links, without credentials, whose host has a dot and is not one of `ownHosts` (exact host, any port) and not `klipy.com` or under it, and which do not match `CARD_LINK_RE` (export it from `server/utils/searchFields.ts`). First occurrence of each `cacheKey` wins. At most 4.

`readMeta`: a hand-written scanner over `<meta …>`, `<title>`, `<base>` is not read. It must be linear: no regular expression with nested or adjacent unbounded repeats over page text; `indexOf` based. Skips `<!-- -->`, `<script>…</script>`, `<style>…</style>`, `<noscript>`. Attribute values quoted with `"`, `'` or bare; names case-insensitive; `property` or `name` as the key. First non-empty wins, in this order: title `og:title`, `twitter:title`, `<title>`; description `og:description`, `twitter:description`, `description`; site `og:site_name`, `application-name`; image `og:image:secure_url`, `og:image:url`, `og:image`, `twitter:image`, `twitter:image:src`. Image resolved against `baseUrl`, http(s) only. `adult`: `rating` is `adult`, `mature`, `restricted` or contains `RTA-5042-1996-1400-1577-RTA`. `declared`: an `og:` or `twitter:` title, or a description, or an image was found (a bare `<title>` alone is not enough for a card). Text is passed through `decodeEntities` twice at most when the first pass still leaves `&…;` (Steam escapes twice) and `cleanText`. `decodeHtml`: byte order mark, then `charset`, then `<meta charset>` or `http-equiv` in the first 1024 bytes, then UTF-8; unknown names fall back to UTF-8.

- [ ] **Step 1: Failing tests.** Links: plain; two links in order; duplicate once; 5 links → 4; `` `https://a.example` `` and fenced code → none; `<https://a.example/x>` → none; `[read](https://a.example/x)` → the link; `https://en.wiki.example/wiki/Foo_(bar)` kept whole and `(see https://a.example/x)` without the bracket; `https://a.example/x.` without the dot; own host; `https://any.example/join/AbCdEf12` → none; `https://static.klipy.com/x.gif` → none; `http://localhost/x`, `https://u:p@a.example/` → none; same page with two hashes → one; 4000 characters of `(((` + `https://a.example/` + `)))` in under 50 ms.
- [ ] Page: og over twitter over title; attributes in either order, single quotes, no quotes, upper case; double-escaped `&amp;quot;`; relative image; `javascript:` image → null; title inside a comment or script ignored; page cut in the middle of a tag; `rating` values; `declared` false for a bare title; windows-1256 and shift_jis bodies; Persian title keeps `U+200C`; direction override removed; cut at the limit with an emoji on the edge; 512 KB of `<meta ` and of `<` and of `<!--` each under 200 ms.
- [ ] **Step 2–4:** fail, implement, pass, types clean. Existing `server/__tests__/searchFields.test.ts` still passes. **Step 5:** Commit `feat: find links and read page details for previews`.

### Task 4: YouTube, Steam and resolving a link

**Files:** Create `server/previews/youtube.ts`, `steam.ts`, `resolve.ts`. Test `server/__tests__/previewsProviders.test.ts`, `previewsResolve.test.ts`.

**Interfaces, consumes:** `Fetcher`, `FetchOutcome` (Task 2, types as written there; tests use fakes), Task 3 functions, `sniff` from `server/utils/attachmentSniff.ts`. **Produces:**

```ts
// youtube.ts
export interface YouTubeLink { type: 'video' | 'short' | 'playlist'; videoId: string | null; listId: string | null; start: number }
export const parseYouTube = (url: URL): YouTubeLink | null
export const youtubeAnswerUrl = (link: YouTubeLink): string       // https://www.youtube.com/oembed?format=json&url=<watch or playlist address, encoded>
export const youtubeDraft = (link: YouTubeLink, answer: unknown): Draft | null
// steam.ts
export const parseSteam = (url: URL): number | null
export const steamAnswerUrl = (appId: number, country: string): string   // https://store.steampowered.com/api/appdetails?appids=<id>&cc=<country>&l=english
export const steamDraft = (appId: number, answer: unknown, now: Date): Draft | null
// resolve.ts
export type SavePicture = (body: Buffer) => Promise<PreviewPicture | null>
export interface ResolveDeps { fetch: Fetcher; savePicture: SavePicture; steamCountry: string; knownOnly: boolean; now?: () => number }
export type ResolveResult = { state: 'found'; preview: ResolvedPreview } | { state: 'nothing' } | { state: 'failed' }
export const resolveLink = (url: string, deps: ResolveDeps): Promise<ResolveResult>
```

YouTube hosts: `youtube.com`, `www.`, `m.`, `music.`, `youtu.be`, `youtube-nocookie.com`, `www.youtube-nocookie.com`. Video id `[A-Za-z0-9_-]{11}`, list id `[A-Za-z0-9_-]{2,64}`. Paths `/watch?v=`, `/shorts/`, `/live/`, `/embed/`, `/v/`, `youtu.be/<id>`, `/playlist?list=`. A video with `list=` is a video, `listId: null`. Start from `t` or `start`: `72`, `72s`, `1m12s`, `1h2m3s`; nonsense or above 360000 → 0. Pictures for a video, in order: `https://i.ytimg.com/vi/<id>/` + `hq720.jpg`, `maxresdefault.jpg`, `mqdefault.jpg`, `hqdefault.jpg`; for a list the answer's `thumbnail_url` only if its host is under `ytimg.com`. Draft: site `YouTube`, title and `author_name` cleaned, `playable: true`.

Steam: hosts `store.steampowered.com` `/app/<digits>` and `/agecheck/app/<digits>`, `s.team/a/<digits>`; id 1 to 4294967295. Answer `{ "<id>": { success, data } }`; not success or no name → null. Site `Steam`, title `name`, description `short_description` (entities decoded), author first of `developers`, picture `header_image`. `free` = `is_free`. `ageLimit` = `required_age` as a whole number whether it is a number or text, else 0. Price from `price_overview`: `now: final_formatted`, `before: initial_formatted` only when `discount_percent > 0`, `at: now`; null when free or missing. Platforms in the order windows, mac, linux. Release `{ soon: coming_soon === true, date }`. `adult` when `content_descriptors.ids` has 3 or 4. Every field is checked for its type; a wrong type becomes the empty value, never a throw.

`resolveLink`, all within one 10 s deadline: a YouTube or Steam link asks for its answer (JSON, 512 KB, `over: 'fail'`, type `application/json`), then a picture. If YouTube answers 401 or 403, or Steam says not successful, the page itself is read, and a YouTube card made that way has `playable: false`; it counts only when the final address is still on the same site and the title is not just the site's name (`YouTube`), with a trailing ` - YouTube` cut. Other links are read once with a rule by type: `text/html` or `application/xhtml+xml` 512 KB cut at the end of head; `image/*` 8 MB fail; `video/*` 64 KB cut; anything else null. If the final address is a YouTube or Steam one, that provider takes over. An HTML page needs `declared` and a title, otherwise `nothing`. Kind `page`: site = `og:site_name`, else the host without `www.`; `Steam Workshop::X` → site `Steam Workshop`, title `X`; `Steam Community :: X` → site `Steam Community`, title `X`. Kind `image`: the bytes go to `savePicture`; no picture → `nothing`; title = last part of the path, decoded and cleaned. Kind `video`: `sniff(prefix).kind` must be `video`; `media` from the sniff, `size` from `length`. Card pictures: up to 4 candidates, `image/*`, 4 MB fail; none works → card without picture. `knownOnly`: only YouTube and Steam hosts are contacted, enforced with `allowHost` on every request including pictures, for hosts equal to or under `youtube.com`, `youtu.be`, `ytimg.com`, `steampowered.com`, `s.team`, `steamcommunity.com`, `steamstatic.com`, `steamusercontent.com`; other links give `nothing` without a request. Fetch reasons `status`, `type`, `encoding`, `too-big`, `blocked`, `url` → `nothing`; `dns`, `unreachable`, `timeout`, `redirects`, and any status ≥ 500 or 429 → `failed`. Never throws: an unexpected error is `failed`.

- [ ] **Step 1: Failing tests**, with invented answers in the real shape ("Lanternwake", "Copperhill Crew"), one test per sentence above. Include: `required_age` as `0`, `"17"`, `17`; free game without price; discount 0 and 60; answer `null`, `[]`, `"text"`, `{}`; a link to `https://youtube.com.evil.example/watch?v=…` is not YouTube; a short link that ends on YouTube becomes a YouTube card; first picture 404, second works; `knownOnly` makes no request for `https://blog.example/`; a page answered with 403 gives `nothing`; a fetcher that throws gives `failed`.
- [ ] **Step 2–4:** fail, implement, pass, types clean. **Step 5:** Commit `feat: turn a link into preview details`.

### Task 5: Pictures

**Files:** Create `server/models/LinkPicture.ts`, `server/previews/pictures.ts`, `server/previews/config.ts`, `server/controllers/previewsController.ts`, `server/routes/previews.ts`. Modify `server/config/env.ts`, `server/app.ts` (mount), `server/middleware/rateLimit.ts`, `server/index.ts` (hourly sweep), `.env.example`, `vitest.config.mts` (`LINK_PREVIEWS: 'off'`). Test `server/__tests__/previewsPictures.test.ts`.

**Interfaces, produces:**

```ts
// config.ts, pure
export type PreviewMode = 'on' | 'known' | 'off'
export const previewsFromEnv = (env: NodeJS.ProcessEnv): { mode: PreviewMode; steamCountry: string; storageBytes: number }
// env.ts: config.previews = previewsFromEnv(process.env), mutable for tests like config.attachments
// pictures.ts
export const savePicture = (body: Buffer): Promise<PreviewPicture | null>
export const sweepPictures = (now?: Date): Promise<{ unused: number; evicted: number }>
```

`LINK_PREVIEWS`: unset or empty → `on`; `on`, `known`, `off` in any case with spaces trimmed; anything else → `off`. `LINK_PREVIEWS_STEAM_COUNTRY`: two letters, lower-cased, else `us`. `LINK_PREVIEWS_STORAGE_MB`: whole number ≥ 1, else 512.

Model `LinkPicture` (collection `linkpictures`): `key` (unique, `randomBytes(16).toString('base64url')`), `bytes` Buffer, `mime`, `size`, `width`, `height`, `usedAt`, timestamps. `savePicture`: `sniff` must say image with mime png, jpeg, gif or webp and known width and height, sides ≤ 8192, product ≤ 40,000,000; else null. Before storing, if stored total + size is above `config.previews.storageBytes`, delete the ones with the oldest `usedAt` until it fits in 90 % of the cap; a picture bigger than the cap is refused. The total is summed from the database when first needed, kept in memory after that, and corrected by each sweep. Saves run one at a time (`keyedLock`).

`GET /messages/previews/:key`, own router mounted in `app.ts` right after `/messages/attachments`, limiter `previewReadLimit = make(60_000, 600, 'Slow down a moment')`, no sign-in. Headers: `content-type` from the stored mime, `content-length`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`, `cache-control: private, max-age=31536000, immutable`, `content-disposition: inline`. Unknown key: 404 with `cache-control: no-store`. `usedAt` is moved forward only when it is more than a day old. Never contacts another site.

`sweepPictures`: deletes pictures older than 24 h whose key is on no message (`Message.distinct('previews.picture.key')`; the field exists from Task 6, the query is valid before it), then evicts down to the cap.

- [ ] **Step 1: Failing tests:** settings table; saves a 1×1 PNG and gives it back byte for byte with the exact headers; SVG, HTML, MP4, PNG header without size, 9000×10 and 8000×8000 → null; 404 for unknown key and for `/messages/previews/__proto__`; eviction order with a cap of three pictures; sweep keeps a new unused picture, removes a 25 h old one, keeps a 25 h old one that a message uses (insert the message straight into the collection); no sign-in needed; `apiPrefixes.test.ts` still passes.
- [ ] **Step 2–4:** fail, implement, pass, types clean. **Step 5:** Commit `feat: keep preview pictures on the server`.

`.env.example` gets a section "Link previews" after "Chat attachments" saying in plain words: what it does; that the server opens links members post, so a linked site sees the server's address; `on`, `known`, `off`; the country; the storage; that everything is optional.

### Task 6: From message to preview

**Files:** Create `server/previews/hook.ts`, `service.ts`, `broadcast.ts`. Modify `server/models/Message.ts`, `server/controllers/messagesController.ts` (`resolveMessages`), `server/controllers/previewsController.ts` and `server/routes/messages.ts` (`DELETE`), `server/index.ts` (start). Test `server/__tests__/previewsService.test.ts`, `previewsFlow.test.ts`.

**Interfaces, consumes:** everything above. **Produces:**

```ts
// hook.ts, imports nothing but types
export type SavedMessage = Pick<IMessage, '_id' | 'conversationId' | 'kind' | 'authorId' | 'content' | 'attachments'>
export const onMessageSaved = (listener: ((msg: SavedMessage, how: 'new' | 'edit') => void) | null): void
export const messageSaved = (msg: SavedMessage, how: 'new' | 'edit'): void     // never throws
// service.ts
export interface ServiceDeps {
  resolve: (url: string) => Promise<ResolveResult>
  send: (msg: SavedMessage, previews: LinkPreview[]) => void
  ownHosts: readonly string[]
  waitMs?: number      // 300
  now?: () => number
}
export const createPreviewService = (deps: ServiceDeps): {
  saved: (msg: SavedMessage, how: 'new' | 'edit') => void
  idle: () => Promise<void>            // for tests
}
export const removePreview = (messageId: string, previewId: string): Promise<{ msg: SavedMessage; previews: LinkPreview[] } | null>
export const startPreviews = (): void  // with mode 'off': edits only, and nothing is fetched
// broadcast.ts
export const sendPreviews = (msg: SavedMessage, previews: LinkPreview[]): void
```

`Message`: add `previews: LinkPreview[]` (subdocument schema with `_id: false`, `youtube`, `steam`, `media` nested without `_id`, `default: []`) and `previewsRemoved: string[]` (`select: false`, no default). `toJSON` also deletes `previewsRemoved` and sends `previews` through `wirePreviews`. In `pre('validate')`, after `has` is set, add `embed` when `this.previews?.length`; and note new or edited text in `this.$locals` (not for `system`). `post('save')` reads and clears that note and calls `messageSaved`. A save that does not touch the text (pin, reaction) must not call it. Index `{ 'previews.picture.key': 1 }`, sparse. `resolveMessages` sets `previews: wirePreviews(m.previews)` and removes `previewsRemoved`.

Service, one job at a time per message (`keyedLock`):

1. `links = previewLinks(content, …)`. New message without links: stop, no database call. In a channel, check `EmbedLinks` with `messageAccessFor(msg, authorId)` and `allowsInChannel`; without it, `links = []`.
2. For an edit, load `previews` and `previewsRemoved`. Keep previews whose `url` is still in `links`. Write the kept list and trim `previewsRemoved` to links still present; send the event only if a preview left.
3. Links with no preview and not removed are resolved: cache (key `cacheKey(url)`), then a running fetch for the same key, then the queue. A link beyond 20 new fetches a minute for the author, or beyond 100 waiting, is dropped.
4. Wait until 300 ms after the save, then write kept + new in the order of `links`. Each new preview gets `id = randomBytes(8).toString('base64url')` and `url` as written.

The write is one `Message.findOneAndUpdate` with an aggregation pipeline, `{ timestamps: false, new: true }`, matching `_id` and `content` equal to the content the job started from. In the pipeline: `previews` = the new list minus any whose `url` is in the stored `previewsRemoved`; `has` = the text's own list (`classifyHas`) plus `embed` when the final list is not empty. No match (edited or deleted meanwhile): nothing is sent. Values go in through `$literal`, so a title starting with `$` is text.

Cache: three `BoundedCache` instances cannot share a limit, so one small map with a per-entry end time and least-recently-used order, at most 500; times from Global constraints. A `found` answer for a Steam link lasts 1 h.

Logging: only for YouTube and Steam, at most once an hour each: `[previews] could not reach YouTube; links to it stay plain.` Nothing about any other site, and never a link.

`sendPreviews`: `getIO()` (null → return); channel → `chan:<id>`; group → `group:<id>`; dm → `user:<a>` and `user:<b>` from the conversation id split at `_`. Everyone, the author too. Payload `{ messageId, previews: wirePreviews(previews) }`.

`DELETE /messages/:messageId/previews/:previewId` (signed in): bad id or no such message or no access → 404; not the author and not `ManageMessages` in a channel → 403; unknown preview id → 404; otherwise `removePreview` (pipeline: drop it, add its `url` to `previewsRemoved`, correct `has`), send the event, answer `{ ok: true }`.

- [ ] **Step 1: Failing service tests** with a fake `resolve` and real database: preview is written and sent once; no links → no database call (spy `Message.findOneAndUpdate`); 4 at most, in order; the same link in two messages at the same time → `resolve` called once; a second message later → from the cache; `nothing` is remembered 30 min and `failed` 5 min (moving `now`); 21st new link in a minute is dropped and the next minute works; 105 links from many authors with a `resolve` that never ends: 4 running, 100 waiting, 1 dropped; edit while the first link loads → only the second link's preview is stored and sent; delete while loading → nothing sent, no error; removed while loading a second link → stays removed; an edit that keeps the link keeps the same preview `id` and sends nothing; an edit that drops it sends `[]`; `updatedAt` and `edited` do not change; title `$content` is stored as text; `has` gains and loses `embed`; `resolve` that rejects → link stays plain; the event comes at least 300 ms after the save.
- [ ] **Failing flow tests** over real HTTP and sockets, with the service started on a fake `resolve`: `dm:send`, `dm:reply`, `group:send`, REST channel send, REST DM send, REST group send each lead to `message:previews` for the sender and the other side; someone in no part of the conversation gets nothing; socket `message:edit` and REST `PATCH`; a member without `EmbedLinks` in a channel gets no preview, in a DM does; `DELETE` as author, as moderator, as a plain member (403), as a stranger (404); history for DM, group and channel carries `previews` with `/messages/previews/` addresses and never `previewsRemoved`; pin and react do not start a job; a system message does not; the ack of `dm:send` arrives before `resolve` has finished; with mode `off`, a new message costs nothing and an edit only drops cards whose link is gone.
- [ ] **Step 2–4:** fail, implement, pass, types clean. Then run every existing test file that touches messages: `server/__tests__/*essage*`, `*hannel*`, `*earch*`, `*ttachment*`, `*eply*`, `*onversation*`.
- [ ] **Step 5:** Commit `feat: link previews arrive after the message`.

### Task 7: Whole-branch check

- [ ] Lead reviews `urlGuard.ts` and `safeFetch.ts` line by line and attacks a running fetcher with local servers.
- [ ] Lead tries real links once from this PC (YouTube video, Short, playlist, Steam game, workshop page, an ordinary site, a direct picture) through `resolveLink`, and records the result in the morning note.
- [ ] Full suite, split into parts with one database each. `npx tsc --noEmit -p tsconfig.server.json` and `npx vue-tsc --noEmit -p tsconfig.json`.
- [ ] `docs/ROADMAP.md` untouched; changelog untouched (nothing a member can see yet).
