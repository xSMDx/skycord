# Landing Redo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline; no subagents unless the owner asks) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the home page, changelog, roadmap and 404 into one sky-world site with the owner's motion taste, as the approved design says.

**Architecture:** A shared `world.css` / `world.js` layer (night header, top bar, cloud edge, shared hover surface, button release, phone menu, one `--fx-blur` switch) is consumed by the home page and the three inner pages. Changelog and roadmap markup stays pure string functions in `render.js` (shared with `build-landing.mjs`), so everything a reader needs is in the raw HTML and the filters are progressive enhancement. The home page is regrouped by wrapping the existing nine panels, not rewriting them.

**Tech Stack:** Plain HTML/CSS/JS in `landing/`, Motion 14.9.0 and Anime.js 4.5.0 (vendored, unchanged), Vitest (`src/__tests__/`), Node for `build-landing.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-20-landing-redo-design.md` (approved 2026-12-20; its motion table is the motion contract).

## Global Constraints

- Keep `<!--ssr-->` host markers; `render.js` has no DOM (it runs in a bare `vm` sandbox in `build-landing.mjs`).
- No change to title, H1, meta, JSON-LD, sitemap, favicons, `llms.txt`, or panel copy (headings pinned by a test below).
- Text on colour at least 4.5:1. Home code growth at most 10 KB gzipped over 134 KB (HTML, CSS, JS, libs; measure the same way at the end).
- Reduced motion: libraries still never loaded; travel and scale removed, opacity stays; `--fx-blur` is 0.
- No private address or provider name anywhere (`landingSeo` guard already tests the address pattern).
- Local commits on branch `landing-redo` only. Never push, open a PR, merge, tag or deploy.
- Run tests with `npx vitest run src/__tests__/landingSeo.test.ts src/__tests__/brandMark.test.ts src/__tests__/landingRender.test.ts src/__tests__/landingWorld.test.ts` (called LANDING_TESTS below).

## Review Focus

1. JS off: changelog and roadmap fully readable, no dead controls (tools hidden until the `js` class). Pinned in Task 1 and 3.
2. A filter that matches no release shows a plain "Nothing of that kind" line, not a blank page. Task 3.
3. A deep link `/changelog/#v0-23-3` to a collapsed release opens it and lands below the fixed bar. Task 3.
4. Phone menu: Escape closes it and focus returns to the button; reduced motion still opens it. Task 2.
5. The 404 works at any depth: inline styles, absolute URLs only. Task 5.

---

### Task 1: Changelog and roadmap markup (render.js)

**Files:**
- Modify: `landing/render.js`; `src/__tests__/landingSeo.test.ts:109-114` (the "first release is open" regex)
- Create: `src/__tests__/landingRender.test.ts`

**Interfaces:**
- Produces (exported from `render.js`): `relId(v: string): string`, `countLine(items: [string, string][]): string`, `glance(data): string`; `changelog(data)` now returns `<div class="log-layout"><div class="log-main">tools + <ol class="log"> </div><nav class="log-index">`; `roadmap(data)` returns stage chips plus sections with `id="stage-<stage>"` (shipped as a closed `<details class="stage-fold">`); `topbar(active)` gains `<details class="menu">` holding the five links.

- [ ] **Step 1: Write failing tests** in `landingRender.test.ts` (load `content.js` and `render.js` through `vm`, as `build-landing.mjs` does):
  - `relId('v0.24.0')` is `'v0-24-0'`.
  - `countLine` on 12 add, 1 imp, 2 fix gives `'15 changes: 12 added, 1 improved, 2 fixed'`; on one fix gives `'1 change: 1 fixed'`; zero kinds are omitted.
  - `glance(data)` equals `` `${data.length} releases. Latest ${data[0].v}, ${data[0].date}` ``.
  - `changelog(data)` has one `id="<relId>"` per release, all unique; each `<li class="rel"` carries `data-kinds` listing exactly the kinds present; the first release alone has `data-open`; every release has a `[data-copy-link]` anchor to its id; the `.log-tools` block and `.log-index` links exist in the string.
  - `roadmap(data)` contains every card title, a chip per stage whose number equals that stage's card count, and the shipped stage inside `<details class="stage-fold"` without `open`.
  - `topbar('changelog')` contains `<details class="menu">`, all five link hrefs, and exactly one `aria-current="page"` in the nav.
- [ ] **Step 2: Run LANDING_TESTS.** Expected: the new tests FAIL (functions missing).
- [ ] **Step 3: Implement** the helpers and markup in `render.js`. `.log-tools` (segmented All / Added / Improved / Fixed `<button data-kind aria-pressed>`, an Expand all button) is plain markup; hidden by CSS until `.js` (Task 3). Index groups links by `v.split('.').slice(0, 2).join('.')`.
- [ ] **Step 4: Update the landingSeo regex** to `/<li class="rel"[^>]*data-open>/` (assert the behaviour, not attribute order; the `id` now sits on the `li`). Re-run LANDING_TESTS. Expected: PASS, including idempotence and "no private pattern".
- [ ] **Step 5: Commit** `feat(landing): ids, counts, filter and index markup for the changelog; stage chips and a closed Live now for the roadmap`.

### Task 2: The shared world layer

**Files:**
- Create: `landing/world.css`, `landing/world.js`, `src/__tests__/landingWorld.test.ts`
- Modify: `landing/home.css` (move the `.c-world .topbar` rules and the night gradient and stars into `world.css`; home keeps only what is home-specific), `landing/index.html`, `landing/changelog/index.html`, `landing/roadmap/index.html` (link both files)

**Interfaces:**
- Produces: CSS tokens `--fx-blur` (4px; 0 under `prefers-reduced-motion: reduce` and `prefers-reduced-transparency: reduce`), `--spring-press` and `--spring-press-dur` (550/30 as `linear()` plus its settle time), `--spring-arrive` / `--spring-arrive-dur` (180/21.5); classes `.c-night` (header band), `.c-cloud-edge`; `window.SkycordWorld = { highlightBox(itemRect, groupRect) -> {x, y, w, h} }` (pure) plus behaviours that mount themselves.

- [ ] **Step 1: Write failing tests** in `landingWorld.test.ts`:
  - all three page HTMLs link `world.css` and `world.js`; the home top bar and `render.js`'s top bar both contain `class="menu"`.
  - `world.css` defines `--fx-blur` and overrides it to `0` inside a `prefers-reduced-motion` block; the press spring tokens exist; `.btn:active` sets `transition: none` and the base `.btn` transitions `transform`.
  - `highlightBox({left: 40, top: 10, width: 60, height: 30}, {left: 20, top: 0})` is `{x: 20, y: 10, w: 60, h: 30}`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Compute the spring tokens** with the `springCurve` function in `applying-motion-taste/references/springs.md`; paste the `linear()` strings and durations into `world.css`. Build `.c-night` and the cloud edge from the existing night gradient, star tile and `#o-cloud` symbol. In `world.js` (plain IIFE, no module): the shared highlight on `.links` (500/40 via Motion's `animate` if present, else a CSS transition; mouse and pen only; fades 200ms after leaving; jumps under reduced motion), the `<details class="menu">` enhancement (scale .9 to 1 from the button over 220ms `[.215,.61,.355,1]`, rows 33ms apart, Escape closes and returns focus, closing animates the reverse), and the sticky-bar `stuck` class for pages without `site.js`'s sentinel.
- [ ] **Step 4: Run LANDING_TESTS.** Expected: PASS. Then run the pane at 1440 and at 375: the top bar looks the same on the home page as before, and the phone menu opens.
- [ ] **Step 5: Commit** `feat(landing): a shared world layer for the night header, top bar, phone menu and press release`.

### Task 3: Changelog and roadmap pages

**Files:**
- Modify: `landing/pages.css`, `landing/pages.js`, `landing/changelog/index.html`, `landing/roadmap/index.html`
- Test: extend `landingRender.test.ts` (pre-render checks) and `landingSeo.test.ts` (unchanged pins stay green)

**Interfaces:**
- Consumes: Task 1 markup, Task 2 `.c-night`, `--fx-blur`, spring tokens.
- Produces: behaviours in `pages.js` (all progressive over full markup): `filterReleases(kind)` hides releases with no change of that kind and, inside the rest, the other kinds, with an empty-state line when nothing matches; Expand all / Collapse all; copy-link control whose label swaps "Copy link" to "Copied" for 1800ms; version-index scroll position (shared highlight); a hash that names a collapsed release opens it.

- [ ] **Step 1: Failing tests:** after `build-landing.mjs` into a temp copy, the changelog HTML contains the glance line, a `data-kinds` per release and the `.log-tools` block, and `.log-tools` is hidden by default (`pages.css` has `.log-tools{display:none}` and a `.js .log-tools` rule). Run: FAIL.
- [ ] **Step 2: Implement** the night header on both pages (title, lede from `changelogLede`, `glance`), the layout (`.log-layout` two columns above 1100px with the sticky index; the index becomes a `<details class="jump">` "Jump to" below it), the filter and expand-all, the accordion on the 350ms `[.215,.61,.355,1]` curve through a 2px blur, the stage chips as a tab-style indicator (300/30), cards on one shared surface (500/40, mouse only), and the hash-opens-release behaviour with `scroll-margin-top: 96px`.
- [ ] **Step 3: Run LANDING_TESTS**, then the pane: changelog and roadmap at 1440 and 375 with JS on, then JS off (block scripts in the pane): everything readable, no dead control visible. Expected: PASS and clean.
- [ ] **Step 4: Commit** `feat(landing): changelog filter, version index and links; roadmap chips and a closed Live now; both on the night sky`.

### Task 4: Home page

**Files:**
- Modify: `landing/index.html` (wrappers and top bar markup only; headings and copy untouched), `landing/home.css`, `landing/site-motion.js`
- Test: extend `landingWorld.test.ts`

**Interfaces:**
- Consumes: Task 2 tokens. Produces: `.c-panel[data-size="wide|half"]`, `.c-pair` (the 3rd and 4th panels), `.c-quad` (the 5th to 8th).

- [ ] **Step 1: Failing tests:** `index.html` has exactly nine `.c-panel` and their `h2` texts equal, in order, the nine current titles ("Pick up when the crew calls", "Show them, don't describe it", "Sound like you're in the room", "Press play for the whole call", "Make it look like yours", "Kind to an older PC", "Answer without typing a word", "Know why it's being weird", "Or run the whole thing yourself"); `.c-pair` holds the third and fourth, `.c-quad` the fifth to eighth; every tone's lightest stop gives at least 4.5:1 against white at 88% (computed from the `--pa` / `--pb` values in `home.css`); `site-motion.js` contains no `outExpo` and uses `motionSpring` for the hero. Run: FAIL.
- [ ] **Step 2: Implement** the wrappers and grids (wide featured call panel with a larger demo; pair and quad as half panels: copy above, demo below, one column under 761px and two columns 761 to 1100px for the quad), darker lightest stops, demo windows lifted (lighter ring, larger shadow), phone hero scene shorter with three characters. Port the hero opening and panel arrival from the Anime timeline to Motion springs per the spec table (180/21.5, 4px blur to 0, rows 33ms apart, crew 250/19); keep the typing, the scroll-linked stage and the reduced-motion and late-load paths. Add the button release (Task 2 token) to the primary and ghost keys.
- [ ] **Step 3: Run LANDING_TESTS**, then the pane at 1440, 1000 and 375, real wheel scroll, plus a reduced-motion run. Expected: PASS and all nine demos still work.
- [ ] **Step 4: Commit** `feat(landing): home panels regrouped, demos lifted, hero and panels on the house springs`.

### Task 5: The 404

**Files:** Modify `landing/404.html`. Test: extend `landingWorld.test.ts`.

- [ ] **Step 1: Failing test:** `404.html` contains the four links (Home, Download, Changelog, Roadmap), no relative `href`/`src` (every one starts with `/` or `https://`), and no `<link rel="stylesheet">` or `<script src`. Run: FAIL.
- [ ] **Step 2: Implement** night sky, the ghost (inline SVG from the `persona-icons` vendor art, no engine load), the arrival from the spec (250/19, CSS), static under reduced motion. Keep it one file.
- [ ] **Step 3: Run LANDING_TESTS and view** at `/missing/deep/path/` through the preview server. Expected: PASS; page identical at any depth.
- [ ] **Step 4: Commit** `feat(landing): a night-sky 404 with the shy ghost and four ways back`.

### Task 6: Whole-site check

**Files:** none new; fixes land in the files above.

- [ ] **Step 1: Run LANDING_TESTS**, then the whole client suite once (`npx vitest run`) and name any failure in the report, including ones this work did not cause. Expected: PASS.
- [ ] **Step 2: One batched screenshot round:** all four pages at 1440 and 375 (real scroll), `build-landing.mjs` into a temp copy and read the changelog HTML for ids and counts, JS-off changelog, reduced-motion home, `detect.mjs` (degraded here; report it as undercounting), the weight measurement against the 134 KB baseline.
- [ ] **Step 3: Fix everything from the round in one batch; one confirming round; stop.**
- [ ] **Step 4: Commit** `fix(landing): findings from the whole-site check` (if anything changed). Report the weight, the rulings and what could not be checked.
