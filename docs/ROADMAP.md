# Skycord Roadmap

The ordered queue. Nothing here starts until the user says so — they trigger each item.

## Standing directives

- **Ship channels incrementally. (Superseded the old gate 2026-08-24.)** The previous directive
  was "no deploys until channels is finished — channels complete → UI/UX audit → then ship."
  That is retired. The user's reasoning: Discord's own channels were not complete at launch
  either; they grew a piece at a time. A slice ships when it is *safe*, not when the feature set
  is *finished*.

  What that changes: **Server Settings and roles no longer block a deploy.** They are the next
  slices, not a gate. Absent capabilities are badged "Soon" in the UI rather than hidden, so
  shipping without them is honest rather than misleading. The one exception is the Settings shell,
  where an unbuilt page is hidden until it is built (owner, 2026-09-12). Elsewhere the honesty
  pattern holds as it was: unbuilt capabilities keep their "Soon" badge, rows a person has no
  permission for stay omitted rather than disabled, and "Forgot?" stays hidden when the instance
  cannot send mail.

  What it does NOT change — these are safety gates and still hold:
    1. ✅ nginx location alternation must include `servers` and `invites`, and `/join/<code>`
       must fall through to the SPA index. **Done 2026-08-24, verified: the 404 on `/servers`
       came from the API as JSON, not from nginx as HTML, proving the proxy matches.**
    2. ✅ **DONE 2026-08-30.** The Cloudflare→origin leg is TLS and the refresh cookie is
       protected end to end. Cloudflare Origin certificate at `/etc/ssl/cloudflare/`
       (RSA 2048, SAN `skycord.xyz` + `*.skycord.xyz`, valid to 2041); nginx listens on
       443 and 2053; Cloudflare SSL/TLS set to **Full (strict)**; `.env` on
       `NODE_ENV=production` with `CLIENT_ORIGIN=https://app.skycord.xyz`; pm2 running
       the compiled `dist/server/index.js`. Verified on a fresh login rather than
       assumed: `syk_rt` carries HttpOnly, Secure and SameSite=Strict.

       443 was reclaimed from `forward443.service`, a socat unit relaying the whole
       port to another server. Sampled at zero established connections and disabled,
       **not deleted** — `systemctl enable --now forward443` restores it if the far end
       turns out to need it. 2053 stays as a fallback.

       Fixed in the same session: `cp -r dist/*` had been publishing the compiled
       backend and its sourcemaps into the public web root on every deploy. See the
       deploy notes for the nginx trailing-slash trap that fix walked into.

    3. ⬜ A human smoke-tests the build before it goes out. Not perfectionism — the UI pass was
       verified in a review browser with no microphone, no real pointer input, no matching
       `:focus-visible`/`:active`, and a starved rAF. Voice is the least-verified surface.
- **Phone / mobile layout is ACTIVE again (2026-08-25).** The hold is lifted. It was
  frozen while channels was desktop-only; channels shipped, and none of it was reachable
  on a phone — the rail was `display: none` with a note saying it would be designed
  alongside channels.

  Being built in slices, same as channels:
    1. ✅ **Navigation** — the rail returns beside the channel list on the list screen,
       keeping the existing two-screen push. Touch targets to 44px, and the hover-only
       `+` and row actions made permanent (hover does not exist on a phone, so there was
       no discoverable way to create a channel). Spec:
       `docs/superpowers/specs/2026-08-25-phone-channels-nav-design.md`
    2. ✅ **Voice on a phone** — shipped in **v0.20.99**: the phone call screen (full-screen stage,
       a sheet with mute, camera and hang up, people, the call's music, Invite people), hold to
       talk, join a stream from the person sheet. Plan: `docs/superpowers/plans/2026-10-25-phone-call-screen.md`
    3. ⬜ **Server management on a phone** — create channel/category, invites, members.

## Queue

**Release numbers, set by the owner 2026-10-05:** music (listen together), tray and
notifications, notification settings and the landing page's music demo ship as
**v0.20.9**. The native phone app is **v0.21**.

**v0.22.0 (planned 2026-11-09):** files in chat (attachments with previews, GIFs that play,
saving on Android) and the desktop app for Linux, with the bundled LiveKit raised to 1.13.11.
Changelog: `docs/changelog/v0.22.0.md`; plan: `docs/superpowers/plans/2026-11-09-v0.22.0-release.md`.

**v0.22.1 (drafted 2026-11-22):** call fixes and firmer rules, for the server and web client only:
- people on a shaky connection stay in the voice list;
- a refused call stops at once and says why, and a lapsed session is renewed once;
- the header's video button turns the camera on;
- signing out leaves the call;
- a server error while renewing your session no longer signs you out;
- the hardening from PR #23, already live on skycord.xyz since 2026-11-17.

Changelog: `docs/changelog/v0.22.1.md`.

**v0.23.0 (drafted 2026-12-07):** the motion the owner chose card by card on the review page
(PRs #31 and #32), web client only: springs, soft blur and shared highlights across the app, one
switch and one slider everywhere, and a Blur effects switch. Changelog: `docs/changelog/v0.23.0.md`.

**v0.23.1 (drafted 2026-12-07):** the owner's two changes after v0.23.0 (PRs #34 and #35), web
client only: people in a voice channel are rows again and each channel folds to faces, and
Settings is a card over the app again. Changelog: `docs/changelog/v0.23.1.md`.

**v0.23.2 (drafted 2026-12-13):** a fix for user reports (PR #38), web client only: deafen and
mute hold through a dropped connection and the app's rejoin, and per-person volume, stream volume
and mute are remembered on the device. Changelog: `docs/changelog/v0.23.2.md`.

**v0.23.3 (drafted 2026-12-14):** two changes after v0.23.2, two tags (`v0.23.3` and
`desktop-v0.23.3`): the Windows app can open itself when you sign in to Windows (PR #42), and
sliders show their number inside the handle while you hold it. Changelog: `docs/changelog/v0.23.3.md`.

**v0.24.0 (drafted 2026-12-18, widened 2026-12-20):** three pieces of work, one tag (`v0.24.0`:
server, web client and music service). Shared controls for music in a call (PR #44, phase 2 of the
music design): a queue that takes turns, vote to skip, shuffle and loop, who can change a channel
with a new Manage music permission, a card and a 50-song history per voice channel, and a Music
page in Server Settings. Roles, finished (PR #45): reorder by drag, a Members page, a Roles ▸ menu
and role chips, `@role` mentions. Voice (PR #49): who is watching a screen share, call sounds and
hover previews. Search, playlists from other services and autoplay behaviour are later phases.
Changelog: `docs/changelog/v0.24.0.md`.

**v0.24.1 (drafted 2026-12-22):** two tags, `v0.24.1` (server and web client) and
`desktop-v0.24.1` (the Windows and Linux apps, for the bitrate row in their share picker). A bitrate
for screen shares (PR #52: the app's picker and Voice & Video settings, and browser shares no longer
held to 15 fps), unread DM and group chats under the Skycord logo with a louder message chime
(PR #53, with a server change: read markers), a switch for the screen share preview picture (PR #55,
also a server change), and a server deafen that silences the call sounds (PR #51). Changelog: `docs/changelog/v0.24.1.md`.

**v0.24.2 (drafted 2026-12-22):** one tag, `v0.24.2` (server and web client; the apps load the web
client). Dropdowns that look and move like the rest of Skycord (PR #56): Skycord's own list in place
of the browser's, phones and touch screens keeping the system picker, and the + on a music row opening
the app's menu. No server change. Changelog: `docs/changelog/v0.24.2.md`.

**v0.25.0 (drafted 2026-12-22):** two tags, `v0.25.0` (server, web client and music service) and
`desktop-v0.25.0` (the Windows and Linux apps, for keybinds that work in the background). Music
search, phase 1 of the music design (PR #58): search in the call panel, on the phone sheet, in the
music room and in chat, hearts and Liked songs, drag to reorder, replay from History, and the new
channel card and phone sheet. Also ways a voice could slip past Deafen, closed (PR #59, reported by a
user, cause still unknown), no sound received at all while deafened (PR #63), and custom keybinds for
mute and deafen (PR #60). Copying playlists and what Autoplay does are later phases.
Changelog: `docs/changelog/v0.25.0.md`.

**v0.26.0 (drafted 2026-12-23):** two tags, `v0.26.0` (server, web client and music service) and
`desktop-v0.26.0` (the Windows and Linux apps, for the network choice, which is on Windows only; this
one went out first, 2026-12-23, on `ad20f1f`).
Autoplay for music channels, on by default (PR #66, next paragraph). Picking several songs at once in
search and in the queues (PR #68). Kick and ban, with a Bans page and messages from the server (PR #65),
and a gap closed in the rank checks. A choice of network adapter and system proxy in the Windows app
(PR #64).
Changelog: `docs/changelog/v0.26.0.md`.

**v0.27.0 (drafted 2026-12-26):** one tag, `v0.27.0` (server and web client; the apps load the web
client). Moving people between voice channels, by Move To or by dragging on a computer (PR #73);
the app following channel permissions, with private channels made in one step and no slowmode for
Manage messages (PR #74); access rules that hold for calls already running (PR #72); a warning when
a call keeps dropping (PR #70); and chats that open at the newest message or where they were left
(PR #71). app.skycord.xyz runs it since 2026-12-26. Still to try by hand with a real voice server: a
call, moving a second account, taking Speak away during a call, and a private channel.
Changelog: `docs/changelog/v0.27.0.md`.

**Autoplay for music channels (built 2026-12-23, in v0.26.0):** when a channel's
queue runs out, Skycord goes on with songs by singers who go together with what people were playing.
Who goes together comes from ListenBrainz and MusicBrainz; the songs come from the instance's own
searchable source, so an instance without one sees no change. A switch on the channel card, a button
on the phone sheet, and the row that was already in Server Settings. It is on by default: after the
update, every channel somebody listens to carries on by itself. Still to do: update the hosted server's
source module, and 30 minutes by hand in a real call. Copying playlists is still a later phase. Design:
`docs/superpowers/specs/2026-12-23-music-autoplay-design.md`.

**Split by the owner 2026-11-02:** most of the batch planned as v0.21 shipped as **v0.20.99**
(server `v0.20.99` and Windows `desktop-v0.20.99`): the phone call screen in the browser, hold
to talk on phones, the new logo, the music and screen-share batch, and the phone UI fixes.
Changelog: `docs/changelog/v0.20.99.md`. **The Android app did not ship in 0.20.99** — there is
no `android-v0.20.99` tag. It is the first Android release, **v0.21.0**, with its own changelog:
`docs/changelog/v0.21.0.md`. Specs and plans under `docs/superpowers/` keep the name v0.21
they were written under.

**Order changed 2026-09-11:** the one-command install and update comes first,
then the UI/UX audit, then the Windows desktop app as v0.20.0 with
multi-instance split out to v0.21, then the phone app, then E2EE.

| # | Item | State |
|---|------|-------|
| 1 | ~~**Channels**~~ | ✅ shipped, through v0.19.0 — servers, categories, roles and permissions, voice, moderation, search and message history |
| 2 | **UI/UX audit and polish (whole app)** | **done (2026-09-21)** — all 8 slices merged (`docs/superpowers/plans/2026-09-12-ui-audit-00-slices.md`). One owner check left: slice 5 against real video in a call. Three independent reviews of the merged work found 1 Critical and 14 Important defects, all fixed. |
| 3 | **One-command install and update** | ✅ **shipped — v0.19.1 (2026-09-12)**, released after a CI rehearsal that installs, updates, and rolls a broken update back on its own. Moved ahead of the audit on 2026-09-11 at the user's request. Compose stack (app + Mongo 4.4 + LiveKit + Caddy), `install.sh`, and a `skycord` command whose update backs up, health-checks and rolls itself back. Spec: `docs/superpowers/specs/2026-09-11-one-command-install-design.md` |
| 4 | ~~**Multi-LiveKit (voice server picker)**~~ | ✅ **DONE — v0.14.0 (2026-08-30) and v0.14.1 (2026-08-31).** Shipped differently from the line this row used to carry, and deliberately: it assumed *"same API key/secret across servers, so a list of URLs — not a credential set each"*. Every server carries **its own** credentials instead, encrypted at rest via `secretBox`, because one shared key means one leak exposes every box. Two tiers: a guild owner registers servers for their own server, and an instance admin lists servers for the whole build in `voice-servers.json` (ids prefixed `instance:`, read-only in the app, secrets never reaching Mongo or a browser). Resolution is channel override → guild default → instance default → the `LIVEKIT_URL` trio. No lowest-ping auto — a per-channel pin and a per-user default for DMs, plus anyone in a DM/group call being able to move it live |
| 5 | **Windows desktop app — v0.20** | **shipped as 0.20.x** (desktop 0.20.2, 2026-10-01; server v0.20.0–v0.20.4): shell and installer, first-run server picker and saved servers, auto-update with a launch splash, its own screen-share picker with per-app audio, the drawn title bar. **Still to build: 5.4 tray and notifications, 5.5 push-to-talk that works unfocused, 5.7 invite links that open the app** — see the slice table below |
| 5a | ~~**Instance picker**~~ ✅ **shipped in v0.20** — the first-run picker and saved servers (Settings › Servers). | Requested 2026-09-12. A screen before login: use the hosted instance, or enter your own address. **This is a v0.20 blocker, not a nice-to-have** — without it the desktop app can only ever talk to app.skycord.xyz, which is useless to the audience PRODUCT.md names first. Choosing ONE instance is a different, much smaller problem than 5b switching between several. Client work is small: 7 fetch call sites use relative paths and `useSocket.ts:257` connects to `io('/')`. On the WEB it does not solve the stated problem and mostly cannot — a self-hoster already gets their own client from their own server, and an HTTPS page may not call `http://192.168.x.x` (mixed content), which is exactly the local-self-host case it was asked for. App-first. |
| 5b | Multi-instance — not numbered (v0.21 is the phone app since 2026-10-05) | add another instance's address and switch between them, TeamSpeak-style. Split out of the desktop release because it changes how signing in works across instances. Blocks E2EE |
| 5c | **Music — listen together** | **built 2026-10-03/04, not yet in production.** A personal library (upload or link, re-encoded, optionally virus-scanned), playlists, a player with a real queue, and music channels inside voice calls that everyone can tune into: shared queue, seek, previous, play-now, chat commands (`/play`, `/skip`, `/prev`…). Production runs it off until the container cutover (music is a second container). Branch `share-app-audio`, ahead of main. Plans: `docs/superpowers/plans/2026-10-04-music-*.md`; design and what is unverified: `docs/music-phase-2.md` |
| 6 | Native phone app — **v0.21** | **shipped in v0.21.0** — held back from 0.20.99 by the owner (2026-11-02); v0.21.0 is the first Android release. Android 8 and newer, an APK from `xSMDx/skycord-android-releases` that updates itself; a native shell around each server's own web client; a saved-server list like the desktop's; notifications over the app's own connection to the last server opened (no Google push), with reply; calls that ring full screen, on the lock screen too. The phone call screen it shows shipped in the web client in v0.20.99. Not built: iOS, a store listing. Changelog: `docs/changelog/v0.21.0.md`. Specs: `docs/superpowers/specs/2026-10-05-android-shell-design.md`, `2026-10-23-android-notifications-design.md`, `2026-10-25-phone-call-screen-design.md`. Blocks E2EE |
| 6a | **Windows desktop app, to its full potential** | **next after v0.21** (owner, 2026-10-26). Customise the Electron shell much further than the web client in a window. The owner has ideas of their own for this, so it starts with a brainstorming session with the owner, before anything is designed. Open slices it can fold in: 5.5 (push-to-talk while unfocused) and 5.7 (invite links that open the app). |
| 6b | **Phone follow-ups** | **queued for a later update** (owner, 2026-11-08). Not started; begin only when the owner says. (1) **Online from a phone shows a green phone, not a green dot**, wherever presence shows (avatars, member list, friends, DMs). This needs the server to know which of a person's connections are phones (the Android app's page, or a phone browser) and to say so in presence; the Android app's background connection still never counts as online. (2) **Switch camera on a phone**: while your camera is on in a call, a control to flip between the front and back cameras. (3) **No camera preview on a phone**: turning the camera on starts it straight away, with no preview step whatever "Always preview video" says, and "Preview Camera" is not offered on a phone. Phone behaviour is keyed on `noPushToTalkKey`, 44px touch targets. |
| 7 | E2EE (DMs only) | designed, not built — `docs/superpowers/specs/2026-08-30-e2ee-revision.md`. **After both apps**, not by preference: delete-on-delivery makes the device the only copy, and a browser tab that "clear site data" wipes is the wrong home for it. Write the protocol spec first — see that doc |

### 5. Windows desktop app — the slices

**Status updated 2026-10-04.** Originally an estimate, recorded 2026-09-13. Each needs brainstorming and a
design before it is planned; nothing here is decided beyond what it names.

| # | Slice | Notes |
|---|---|---|
| 5.1 | Shell and installer | ✅ shipped (rc.1, 0.20.x). |
| 5.2 | Instance picker | ✅ shipped — first-run picker, saved servers. |
| 5.3 | Auto-update | ✅ shipped — launch splash checks, downloads and installs. |
| 5.4 | Tray and notifications | ✅ **built 2026-10-04** (branch `desktop-notifications`): DMs, groups, mentions, calls and friend requests notify — rich Windows toasts with Reply and Mark as read in the app, web notifications in a browser; an always-on-top call window with Accept / Decline; close to the tray, an unread dot and taskbar badge, taskbar flashing; Settings › Notifications. Verified in a real browser and by driving the real desktop app. Then Discord-style notification settings: mute and All / Only @mentions / Nothing per server, category and channel, Hide Muted Channels, and separate switches for pop-ups, flashing, each sound and the badge; sounds now follow the same rules as pop-ups. Known limits: mentions are matched by name; a toast left behind by a crash can open the app but not route a reply. |
| 5.5 | Voice on the desktop | ⬜ Push-to-talk that works while the window is unfocused. |
| 5.6 | **Custom screen share** | ✅ Built 2026-09-21 for v0.20.0-rc.1. Skycord's own source picker in place of the browser's. See below. |
| 5.7 | Invite links open the app | ⬜ No protocol handler yet; the single-instance lock and `second-instance` handler it would build on exist. |

**Custom screen share, and why it is cheap to wire.** The web app shares through
LiveKit's `setScreenShareEnabled` (`useVoiceMedia.ts:163`), which calls the
browser's `getDisplayMedia` and therefore shows the browser's picker — the one
thing about sharing Skycord cannot design. Electron's
`session.setDisplayMediaRequestHandler` lets the app answer that same
`getDisplayMedia` call itself, with the source the person chose in Skycord's own
picker — so the sharing code does not need rewriting, only the picker does.
`desktopCapturer.getSources` supplies windows and screens with thumbnails and
app icons to build it from.

What it can offer that the browser cannot, to be confirmed at design time:

- **System audio on Windows** — the handler accepts `audio: 'loopback'`. Browsers
  share tab audio at best. Windows-first; other platforms differ.
- **Windows and screens in one picker, with live thumbnails**, styled as Skycord.
- **Switching what is shared without stopping the stream.**

Carry over DESIGN.md's screen-share notes: name the media server in the UI, and
keep LiveKit secrets out of client code.

**What shipped (2026-09-21).** A picker window over the app: Applications and
Entire screen tabs, live previews refreshed every 2.5 s, the app's own windows
left out. Stream quality: Gaming (720p, 60 fps), Screenshare (source, 15 fps) or
Custom (720p to source, 5 to 60 fps), nothing held back. The web client asks
the app first (`skycordDesktop.pickShare`) and captures with the answer, and it
sets LiveKit's encoding itself: left alone, LiveKit sends 1080p at 15 fps
whatever was captured. Older web clients still get the picker, without quality.

Found at design time: **system audio carries the call.** Electron accepts only
`loopback` or `loopbackWithMute` (Chromium's own `loopbackWithoutChrome` is
refused), so sharing audio sends everything the PC plays, voices included, and
others hear an echo. It is offered for a whole screen only, off by default, and
the picker says so when it is turned on. Echo-free audio shipped after all, in
two halves: a whole screen now uses Chromium's `restrictOwnAudio`, and a
window's sound is captured per application by our own addon. Sound follows what
you share. See `docs/share-audio.md`.

Second pass, the same day, from the owner's review: the settings moved into
a gear menu like Discord's (Stream mode, Screen resolution, Frame rate, Share
stream audio, Advanced > Hide stream preview), with SD/HD beside it and no Nitro
anything. Custom frame rates are 15, 30 and 60.

**Also built for rc.1 (2026-09-21):** a Discord-style title bar the app draws
itself (page title, back/forward through places visited, the theme's colours,
Windows' own buttons recoloured), so it appears on every server whatever its
client; saved servers, managed in the app's own Servers window from Settings >
Servers (switch, rename, change address, remove, add), kept out of every
server's page so none can see the others; and logins that last 90 days since
last use instead of 7 days since sign-in, on the web too.

Not done: switching what is shared without stopping, and naming the media
server in the picker. An older web client that cancels the picker shows
"Couldn't start screen share": Electron's refusal reaches it as an AbortError,
not the NotAllowedError it treats as a cancel.

Done and shipped: context menus (v0.6), mobile/PWA rebuild (v0.10), profile picture and banner
framing, landing page, call telemetry (v0.9), presence fixes (v0.10.1).

**Logged-in Devices (2026-09-01, not previously on this list.)** Settings → Devices lists every
signed-in session — device name from the User-Agent, IP address with the flag of the country it
resolves to, last-seen time — with per-device and "all other devices" sign-out. The Account page
row that used to show a hardcoded "1 device" beside a dead arrow now links to it.

It needed a session store, which did not exist: a session was a stateless refresh JWT and the
server kept no record of who was signed in from where. Three things fell out of building one:

  - `logout` used to `$inc` `tokenVersion`, revoking **every** refresh token the account had —
    so signing out on one machine signed you out everywhere. It deletes one session row now.
  - `changePassword` never bumped `tokenVersion` at all, so it did not sign other devices out.
    It does now, and deletes their rows; the caller keeps their own session.
  - Geo is offline (DB-IP Lite, CC BY 4.0, bundled) — no user's address is sent anywhere.
    `TRUST_CF_IP` matters in production: behind Cloudflare, `trust proxy: 1` resolves to the
    Cloudflare edge, not the user. See `.env.example`.

Cookies issued before this deploy carry no session id; the first refresh adopts them into a real
session and swaps the cookie, so nobody is signed out by the upgrade.

**Noise suppression, beyond RNNoise (researched 2026-09-01, NOT started.)** This existed only as a
one-line item on the landing page — *"a stronger noise filter for voices, keyboards and fans"* —
which was indistinguishable from the RNNoise that shipped in **v0.5 (2026-07-19)** and was
described in that changelog with the same three words. It also conflated two different problems.
Written down here so it stops being lost.

**The two problems are not the same thing:**

  - **Noise.** RNNoise is band-gain and is strongest on steady sound — fans, hum. It is weakest on
    clatter, keyboards, and reverberant rooms. This is a solvable gap.
  - **Other people's voices.** That is speaker separation / voice isolation, a different class of
    model. **DeepFilterNet does not do it** — it is speech *enhancement*, so it removes non-speech
    noise and leaves a second talker untouched. Commercially this is what Krisp's voice-isolation
    variant sells. Nothing here addresses it.

**DeepFilterNet 3 as the candidate for the first problem — viable in principle, unproven in a
browser.** Dual MIT/Apache-2.0, so unlike `@livekit/krisp-noise-filter` (licensed, LiveKit-Cloud
only) there is no licence blocking a self-hosted deployment. Native 48kHz, matching the 48kHz
AudioContext `micChain.ts` already pins for RNNoise. Native RTF 0.19 single-threaded on an
i5-8250U, ~40ms added latency against RNNoise's ~10ms.

Three things stop it being a dependency today:

  - **Size.** ~17MB of assets in the known browser builds; ONNX Runtime Web alone is ~11.8MB before
    the model. RNNoise's wasm is 152KB and the whole app bundle is 1.7MB. Lazy-loading on
    mode-select helps; the first enable still pulls 17MB off a self-hoster's VPS.
  - **The WASM penalty is unmeasured.** Every published RTF is native. In-browser inference
    averages ~16.9x slower than native on PC CPU, up to 4x from SIMD width alone (WASM SIMD is
    128-bit against AVX2's 256-bit). 0.19 x 4 = 0.76 is barely real-time; x16.9 is not real-time at
    all. Firefox is ~3x slower again for WASM. Nobody publishes a browser RTF.
  - **It fights the hardware constraint.** Mongo is pinned to 4.4 precisely because 5.0+ needs AVX
    and pre-2011 CPUs lack it. A 2M-parameter model in WASM SIMD is exactly the workload that dies
    on those machines.

**Shape if picked up:** a FOURTH `noiseMode`, never a replacement for RNNoise. It runs on the
sender's machine, one instance, so it does not have to work everywhere. Gate on a spike first —
measure RTF and CPU on a modern machine and on the oldest one available; under ~0.5 on the old one
it is a viable opt-in mode, over 1.0 it is modern-hardware-only or a no. If it proves out, vendor
the WASM build: the one existing LiveKit `TrackProcessor` package, `deepfilternet3-noise-filter`,
was **archived 2026-02-13** at 18 stars, and an abandoned dependency in a voice app's audio path is
the same call that kept `ua-parser-js` out.

Still unscoped, ask when picked up: user customization, user profile rebuild, password reset via
authenticator (TOTP — new backend and schema, not a UI change).

---

## 1. Channels — what remains

Plans live in `docs/superpowers/plans/`, ledger in `.superpowers/sdd/progress.md`.

Merged: servers/channels API, channel messaging, 3a client slice, 3b operable server,
3c categories, 3d voice + invites, 3e voice stage, 3f members and presence UI,
3g polish (two-colour voice badge, camera modal, animated chevrons, category animation,
drag between categories, timed statuses, Invite to Voice, cascading menus, voice member
state, voice occupant menus).

### Shipped since this section was written

- ✅ **Server Settings** — shipped v0.16.0 (2026-09-05). Full-screen surface, Profile and
  Appearance rebuilt, themes.
- ✅ **Roles and permissions** — shipped v0.17.0 (2026-09-05). 31-bit model, roles with
  position-based hierarchy, channel and category overwrites, live category inheritance,
  enforcement at five points.
- ✅ **Roles, finished (PR #45, merged 2026-12-20; ships in v0.24.0).** Drag a role (or
  Alt+↑/↓) to reorder it, with the other rows gliding aside; deleting a role asks first; a
  **Roles ▸** submenu on a member and role chips on the profile card; Server Settings →
  **Members** page (search, role filter, add and remove roles); `@Role` mentions
  (`<@&Name>`, pings the holders; a role is pingable if it allows mentions or the author has
  Mention @everyone; edits never widen who was pinged). Still **Soon**: member-list colours
  and groups ("Show members separately"), transfer ownership. Open follow-ups: Android does
  not highlight role pings yet (its own `NotifyRules` matches on text), and the missed-mentions
  endpoint's events carry no per-person flag for role pings.
- ✅ **Voice: who is watching, call sounds, hover previews (PR #49, merged 2026-12-20; ships in
  v0.24.0).** The server keeps who watches each share in a call; the stream tile shows the
  watchers' faces (four, then a count) and a phone chip opens a "Watching" list. Sounds for a share
  starting, someone watching your share, and a message in the call's chat, with three switches in
  Settings › Notifications › In calls. A "Streaming now" card on a live person's row (a still
  picture the sharer's client uploads about every 20 s, held in server memory only) and a rail card
  that says who is in voice and who is streaming. Open: whether the picture needs a first-time
  notice or a switch (today everyone who can see the channel sees it), and whether an explicit
  "Only @mentions" should silence plain call-chat chimes. Not tried on real phones, the desktop app
  or Android, and nobody has listened to the sounds.
- ✅ **Moderation in voice — mute, deafen, disconnect** (2026-09-06). `Server.memberVoice`
  side-car, `PATCH /servers/:sid/members/:uid/voice`, `POST …/voice/disconnect`. Enforced in
  TWO places and both are needed: the LiveKit token grant (`canPublish`/`canSubscribe`,
  minted per join — the guaranteed half, since LiveKit honours the token and nothing else),
  and `RoomServiceClient` against the live room (the immediate half, best-effort, falling
  back to eviction so a failure becomes a reconnect rather than a mute that did not happen).
  Deafen implies no publishing; the flags stay separate in storage so lifting one does not
  lift the other. `getServer` now returns `me` (the caller's resolved permissions and rank)
  and `voiceRestrictions`, which is what finally lets the client gate a moderation row.
- ✅ **Server mute** — the same work. The rail's "Muted" line can now be shown truthfully.

### Still queued

- ✅ **Move a member between voice channels** (PR #73, 2026-12-24). Move To in the voice menu, and
  drag and drop on a computer. The moved person’s app switches by itself; the SDK’s
  `moveParticipant` was not used, since two channels can live on different media servers. Spec:
  `docs/superpowers/specs/2026-11-22-voice-move-design.md`.
- ✅ **Kick and ban** (PR #65, 2026-12-23). Bans, a Bans page, and messages from the server to the
  person. Spec: `docs/superpowers/specs/2026-11-22-kick-and-ban-design.md`.
- **Notification settings, Hide Muted Channels, Privacy Settings, per-server profile** —
  all absent from the server menu for the same reason: nothing behind them.

### Independent of settings

- ✅ **Reordering within a category** (2026-09-06). `PUT /servers/:sid/channels/order` and
  `…/categories/order`. The request carries the WHOLE ordered list of a bucket, not
  "move X to index 3": an index describes a list the client can no longer see, and a
  create or delete landing mid-drag would make it name the wrong row. A list that does
  not match the bucket's membership is refused with 409 rather than half-applied.
  Positions are permuted among the slots the bucket already holds, so ordering one
  category cannot disturb another — they share one number line per (server, type).
  Categories got the same endpoint: being able to order channels but not the groups
  holding them would have been a strange half.
- **Text chat under the voice stage** — the Stoat-style layout the user liked. Deferred
  deliberately: it reverses the spec's "text inside voice channels is out of scope" and
  needs a conversationId, history and a composer per voice channel.
- **Mention / Add Note / Block / Ignore / Apps / Soundboard** in the user menus — each
  needs its own backing (composer insertion API, per-relationship data, a block model).

### Known defects, unscheduled

Reviewed 2026-09-06. Three were already fixed or already covered and the entries had
gone stale — checked before touching anything, which is the only reason the other
three got the attention.

- ✅ **Deleting a channel orphans its `Message` documents.** Already cascaded; what was
  missing was a TEST, so the cascade was one careless refactor from silently going away
  — the same way this endpoint's `ManageChannels` gate nearly did. Three tests now: the
  messages go, other channels' messages stay, and the `kind: 'channel'` half of the
  filter keeps it out of DMs.
- ✅ **Group reactions unverified.** `groupReactions.test.ts`, 6 tests. Stale entry.
- ✅ **Rail double-click race** (2026-09-06). Real, and reproduced: `openServer` set
  `activeServerId` then awaited, so with two uncached servers the FIRST click's tail ran
  last and called `selectLanding` for its own server — leaving `activeChannelId` in A
  while `activeServerId` said B. Fixed with the sequence guard `useVoice` uses for a
  superseded join. Two tests resolve the fetches out of order; both fail without it.
- ✅ **`role="button"` on `.ch-item`.** Fixed on the text row, the voice row and the
  category header: the row is a plain container and the label is a real `<button>`, with
  `.ch-more` as its sibling. Also removed the hand-rolled `.self` Enter/Space handlers,
  which a real button gives for free, and moved the press veil back onto the row via
  `:has()` — the global veil matches every `<button>`, so it would otherwise have painted
  a square rectangle across the label inside a rounded row.
- ⬜ **Non-owner paths across 3b are unit-tested only, never exercised in a browser.**
  Not fixable from here; it needs a human at a keyboard. Same standing gap as the whole
  v0.17.0 UI.
- ⬜ **`withServerLock` is per-process**, valid only while the API is one pm2 process.
  Documented at the definition. A real fix is a distributed lock, which is not worth
  taking on before there is a second process to need it.

### Before anything ships

- nginx needs `servers` and `invites` in its location alternation, and `/join/<code>` must
  fall through to the SPA index.

---

## 2. UI/UX audit and polish

**Added 2026-08-23 at the user's request:** once channels is up and running, scope the whole app
for UI/UX flaws and perfect them, using the skills available rather than ad-hoc judgement.

This is a deliberate phase, not a cleanup pass tacked onto the end of channels. It runs across the
whole app, not only the surfaces channels touched.

### Why it is its own phase

The app has been built feature-first over many months by different plans. Several surfaces are
known to be inconsistent or half-finished, and the user has already named some of them:

- **Presence / status UI overall** — the user's words: buggy, needs a full UI/UX overhaul. Partly
  addressed in 3f (live status, chevrons, member list) but never audited end to end.
- **Voice channel styling** — reference is Discord and Stoat; the separated-from-Discord direction
  is wanted, the execution is not finished.
- **The server dropdown** — restyled in 3b; sectioned in the UI/UX audit's slice 7, with labels
  over its multi-row groups (2026-09-14).
- Light-mode issues and layout glitches the user will name per screen.
- Call visuals: participant tiles, speaking rings, mute/deafen states, layout for 2+ people.

### Method — the skills to actually use

Run these rather than eyeballing it:

- **`ui-ux-pro-max`** — the searchable design database (styles, palettes, font pairings, UX
  guidelines, motion presets). Primary reference for any concrete styling decision.
- **`gsd-ui-review`** — retroactive six-pillar visual audit of implemented frontend code, produces
  a scored `UI-REVIEW.md`. This is the scoping instrument: run it first to get a ranked list of
  flaws instead of guessing where to start.
- **`claude-mem:design-is`** — audit against Dieter Rams' ten principles, then hands off a plan
  prompt. Good second opinion on whether a surface earns its complexity.
- **`apple-design`** — for motion, gestures, springs, interruptible transitions, translucency and
  typography. Relevant to the sheets, flyouts, call stage and anything drag-driven.
- **`frontend-design`** — aesthetic direction, keeping the result from reading as templated.
- **`dataviz`** — the call telemetry ping graph is a real chart and should be held to it.
- **`superpowers:brainstorming`** before any redesign, **`superpowers:writing-plans`** to turn the
  audit into executable plans.

### Shape of the phase

1. **Scope** — run the audit skills across the app, surface by surface, and produce one ranked
   inventory of flaws. No fixes yet.
2. **Triage with the user** — they decide what is a flaw and what is intentional. Their taste is
   the spec; several "inconsistencies" are deliberate divergences from Discord that they like.
3. **Plan and execute** in slices, the same way channels was built.
4. **Exit criteria:** the ranked inventory is empty or explicitly deferred, and the user has seen
   and signed off on each surface.

### Constraints carried in

- Phone layout stays on hold, so this is a desktop pass.
- `object-fit: cover` crops to the element box first, and `border-radius` does not clip a scaled
  element — both cost several rounds before. See `src/composables/useCrop.ts`.
- Never render a status from a fetched copy; route it through `livePresence(id, fetched)`.

---

## The permission honesty gap — closed 2026-09-06

v0.17.0 shipped 31 toggles, **15 of which nothing on the server ever read**. Denying
"Speak" looked like it worked and the person kept talking. Nothing caught it: the copy
tests check the words, the parity tests check the bits, and neither asked whether any
code consults the bit.

Every one is now either enforced or honestly labelled. **Nothing is left `unenforced`.**

| State | Count | Meaning |
|---|---|---|
| enforced | 20 | the switch works |
| `soon` | 10 | the FEATURE does not exist — granting it does nothing |
| `advisory` | 1 | `UseVoiceActivity` — wired and honoured by every stock client, but LiveKit has no push-to-talk concept, so a modified client can ignore it |
| `unenforced` | **0** | — |

Still `soon`, and each needs its own feature first: ManageEmojis, ViewAuditLog,
ManageWebhooks, ChangeNickname, ManageNicknames, EmbedLinks,
UseExternalEmojis, SendTTSMessages, UseSlashCommands, PrioritySpeaker.

`permissionMeta.test.ts` reads the server tree and fails in BOTH directions — an
unflagged permission nobody enforces, and a flagged one somebody has since enforced —
so the flags cannot rot as those features land. It also refuses `advisory` as a nicer
word for unenforced: a permission the server never reads cannot claim it.

Two things worth knowing about how the last four were done:

- **`MentionEveryone` needed a stored field.** The client used to regex message content
  and highlight on a match, which made the permission unenforceable by construction.
  The server now decides once at send time and stores `mentionsEveryone`. The text is
  never edited — stripping somebody's words to enforce a permission is a worse trade
  than letting the word appear without lighting the channel up.
- **`ManageMessages` gained a capability it had always described.** Deleting somebody
  else's message did not exist for anyone, owner included, so a channel could not be
  moderated. It never covers EDITING another person's message, at any level, and there
  is a test pinning that: putting words in a person's mouth is not moderation.

## Known debts, unscheduled

- `lucide-vue-next@1.0.0` is deprecated (npm says use `@lucide/vue`), imported in 39 files.
  Mechanical fix: same component names, different specifier.
- VPS runs Node v18.19.1, EOL since April 2025. Node 20 LTS upgrade is overdue.
- Security sweep finding #4 still open: prod runs `NODE_ENV=development`, so the refresh cookie
  ships without `Secure` over the plaintext Cloudflare→origin leg. Must be fixed *with* the
  Cloudflare origin certificate — flipping `NODE_ENV` alone breaks login.
- `withServerLock` is per-process, valid only while the API is one pm2 process.
- ~~`vite.config.ts` hardcodes `hmr.clientPort: 5173`~~ — fixed: the port follows `--port`
  (`hmrFollowsPort` in `vite.config.ts`). Checked 2026-10-05, along with the channel-delete
  cascade (tested) and channel `userLimit` / `bitrate` (enforced at join and publish).
