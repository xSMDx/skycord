# Landing redo: every page, one world

Status: **approved by the owner, 2026-12-20** (button sink kept with a spring release; home
rhythm wide / wide / pair / 2x2 / wide). Branch `landing-redo` (worktree
`sykord-wt/landing-redo`, from main `d20779a`). Written 2026-12-20.

## Intent

The owner asked for a redo of the whole landing, all pages, with the design and motion taste
the app got in its v0.23.0 review pass, and for the changelog page to be brought up with it.
Scope call (owner, 2026-12-20): **keep the sky world; the inner pages join it.** The reading
areas of the inner pages stay dark and calm.

Why: today the home page is a sky world and the changelog, roadmap and 404 are flat near-black,
so the site reads as two products. The home page is nine equal slabs in a row, and voice, the
first claim, does not lead. Neither the home page nor the inner pages carry the measured motion
taste (shared hover surface, blur-in arrivals, springs from the palette).

## Goals

1. **Home:** a new rhythm (wide, wide, pair, 2x2, wide) with calls leading; demo windows lift out
   of their coloured slab; the same copy, the same nine ideas, the same H1.
2. **One site:** the changelog, roadmap and 404 get the night-sky header (stars, the logo
   character, display type with the same hard shadow as the home H1) and a cloud edge down into
   a dark reading area. One top bar on every page: floats over the sky, takes a body on scroll.
3. **Phone navigation:** below 900px the top-bar links are hidden today, so a phone visitor cannot
   reach Roadmap or Changelog except from the footer. Add a menu button and a small sheet.
4. **Changelog as a reading page:** keep the dated spine and the 62ch measure (they are good).
   Add an at-a-glance line, a filter by Added / Improved / Fixed, a version index with scroll
   position, per-release anchors with a copy-link control, and expand all / collapse all.
5. **Roadmap:** stage chips with counts, "Live now" collapsed by default (it is the long one),
   cards share one hover surface instead of lifting one by one.
6. **404:** the ghost character ("shy") on the night sky and four useful links, still one
   self-contained file that works at any depth.
7. **Motion:** the table below, on every page.

## Non-goals and anti-goals

- No new copy for the panels beyond what the new rhythm forces. Factual copy is not rewritten
  without asking. No new claims; end-to-end encryption stays unmentioned as shipped.
- No change to the title, H1, meta, JSON-LD, sitemap, favicons or llms.txt (PR #48 and the
  owner-picked wording). No new pages. No new libraries. The mini app and the demos keep their
  own internals and motion; they are the app's, not the page's.
- **Anti-goals (a failure even if it looks good):** the changelog or roadmap needing JavaScript to
  be readable; text on colour under 4.5:1; the home page's code growing by more than
  about 10 KB gzipped (HTML, CSS, JS and the three libraries total 134 KB gzipped today,
  measured 2026-12-20; images and fonts are separate); a layout jump on load; any private name or address in the markup.

## Constraints that carry over

- `render.js` is shared by the browser and `build-landing.mjs` (run in a bare `vm` sandbox, so no
  DOM). Changelog and roadmap markup must stay pure string functions and keep the `<!--ssr-->`
  host markers. `landingSeo.test.ts` pins pre-rendering, idempotence, nav and footer links
  without JS, "the first release is open", JSON-LD, one H1; `brandMark.test.ts` pins the mark.
- `stamp-assets.mjs` hashes root-level assets only and leaves `vendor/` alone. A new root file
  is picked up by it; nothing in `vendor/` gets a `?v=`.
- The `<head>` loader skips both libraries under reduced motion. That stays the rule.
- Landing CSS is outside the app's `noLayoutAnimation` and `durationTokens` guard tests (checked:
  neither mentions `landing/`).
- Deploy path unchanged: the three landing blocks. This ships as its own PR, after v0.24.0.

## Approaches

Scope was settled by the owner (above). For how to build it:

1. **Edit in place.** Smallest diff; the sky rules stay in `home.css`, and the inner pages would
   copy them. The two drift the first time one changes.
2. **A shared `world.css` and `world.js` (my pick).** The night sky, top bar, cloud edge, shared
   hover surface, springs and the `--fx-blur` switch live once; `home.css`, `pages.css` and the
   404 consume them. A few more files, one source of truth.
3. **Rebuild on a static-site generator.** Rejected: the landing is deliberately plain files
   plus one deploy-time script, and a generator changes the deploy.

## The design

**Home rhythm.** Act 1, voice: the call panel as a wide featured panel with a larger demo, then
share as a wide flipped panel, then noise filtering and listen-together as a pair of half
panels (copy above, demo below). Act 2, yours: accent, older PC, reactions, connection as a 2x2
grid of half panels. Act 3: self-host as a wide panel with the terminal, then the existing
punchline and crowd. Tones keep their four colours; the lightest stop of each darkens one
step so the demo window out-shouts the slab; every text pair is recomputed for 4.5:1. The
hero keeps its scene; on phones the scene is shorter and three of the six characters stay, so
the headline starts higher.

**Inner pages.** `.c-night` header: the home page's night gradient and star tile, the brand
character, page title in display type, lede, a static cloud edge (the existing `#o-cloud`
shape) into `--ink`. Body unchanged in colour. The top bar is the home page's: transparent
over the sky, a body after 40px of scroll.

**Changelog.** Under the title: "46 releases. Latest v0.24.0, Dec 20, 2026", and per release a
count line (for example "15 changes: 12 added, 1 improved, 2 fixed") computed from the data,
never typed. Filter: a segmented control (All, Added, Improved, Fixed) over fully rendered markup,
so without JS everything is shown. Version index: a sticky rail on wide screens, a "Jump to"
sheet on phones, grouped by minor series. Each release gets `id="v0-24-0"` in the server-rendered
markup, and a copy-link control that reads "Copy link" then "Copied". The first release stays
open; older ones stay collapsed.

**Roadmap.** Stage chips with counts jump to their section; "Live now" starts collapsed with its
count in the label; cards use one shared surface that glides, not a lift per card.

**404.** Night sky, the shy ghost, "There's nothing at this address", links to Home, Download,
Changelog, Roadmap. Inline styles and absolute URLs only, as today.

## Motion spec (applying-motion-taste)

Springs are stiffness / damping from `springs.md`; tempo x1. Blur is 4px unless noted.

| Element | Trigger | Motion (from, to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Hero headline words | load | y .45em to 0, opacity, 33ms apart | house arrival 180/21.5 | 4px to 0 | shown at once |
| Hero lede, buttons, meta | load | y 16 to 0, 33ms apart | 180/21.5 | 4px to 0 | at once |
| Monitor, phone | load | y 56 / 64 to 0 | 180/21.5 | 4px to 0 | at once |
| Crew characters | load | scale .7 to 1, 90ms apart | expressive arrival 250/19 | none | at once |
| Working app stage | scroll | tips up, rotateX 14 to 0 | scroll-linked, linear (kept) | none | none |
| Panels | enter view | y 40 to 0, opacity | 180/21.5 | 4px to 0 | opacity only |
| Top-bar links | pointer hover | one shared surface glides behind the link; fades 200ms after leaving | 500/40, fade 200ms | none | jumps, fades |
| Buttons | press | sink 3px, instant (kept); release back on 550/30 | 550/30 | none | no spring |
| Phone menu | tap | opens scale .9 to 1 from the button, 220ms `[.215,.61,.355,1]`; rows 33ms apart, x 8 to 0, 300ms | tween | 4px to 0 | fade only |
| Changelog release open / close | click | height glide, 350ms `[.215,.61,.355,1]`; content through 2px blur | tween | 2px | no glide |
| Changelog filter | click | indicator pill 300/30; hidden releases squeeze out (scale .92, 160ms), neighbours close on 260/28; shown rows unfold 33ms apart | 300/30, 260/28 | 4px | instant swap |
| Version index | scroll, hover | one highlight follows the release in view; hover moves it | 500/40 | none | jumps |
| Copy-link label | click | letter swap, 290ms, 58ms apart, `[.4,0,.2,1]` | tween | 4px | instant |
| Roadmap stage chips | click | indicator pill 300/30 | 300/30 | none | jumps |
| Roadmap cards | pointer hover | shared surface 500/40 replaces the per-card lift | 500/40 | none | jumps |
| 404 ghost | load | arrival 250/19, then the persona engine's idle (existing) | 250/19 | none | static |

One blur switch: every blur above reads `--fx-blur`, which is 0 under reduced motion and under
`prefers-reduced-transparency`, so blur has a way off on old hardware. Pointer-driven rows use
the vanilla primitives from `applying-motion-taste/assets/primitives.mjs`, not a new library.
The file is 9.4 KB raw; `world.js` takes only the shared highlight, the press release and the
letter swap, which should come to about 3 KB gzipped. The install command still types at the existing 1500ms linear (a
timing, not motion; no palette value).

**Taste vs project.**
- `DESIGN.md` says buttons are keys that sink on pointer-down; the taste adds scale .97 and a
  spring release. I keep the sink (it is a brand rule) and add only the release spring: **owner's
  call** (below).
- Height glides (release open, roadmap collapse) are approved taste and no landing test blocks
  them; flagged here as the usual layout-animation exception.
- The Anime.js `outExpo` tweens in the hero opening are not in the palette. They become Motion
  springs; Anime.js stays for the command typing only.
- No value outside the palette is needed. If one turns up, I stop and build a side-by-side.

## Verification plan

Headless desktop and phone screenshots of all four pages (one batched round, fix, one more
round, stop); real wheel scrolling (not `scrollTo`); reduced-motion and JS-off runs of the
changelog and roadmap; `landingSeo` and `brandMark` tests; `build-landing.mjs` into a temp copy
to prove pre-rendering, ids and the count lines; computed contrast for every text-on-colour
pair; weight measured before and after; the impeccable detector (it runs degraded here:
its HTML parser modules are missing, so it undercounts).

## Calls I made (change any)

- `world.css` and `world.js` as the shared layer (approach 2).
- All six hero characters on wide screens, three on phones.
- The sticky version index and the roadmap "Live now" collapse are new surfaces, added because
  both pages are long. Say so if you want either left out.
- `world.js` is plain script like `pages.js`, not a module, so the pre-render sandbox is untouched.

## Left to the owner

1. **Buttons:** keep the key sink and add only a spring release (my pick), or replace the sink
   with the app's scale .97 press.
2. **Home rhythm:** approve the wide / wide / pair / 2x2 / wide grouping of the nine panels. It
   is the largest visible change.

## Left to the builder

Exact stop colours per tone, gradient and shadow values, the layout of the half panels at
761-1100px, the index rail's position and width, icon choices for the menu button, and the
wording of the filter and count labels, within the landing's plain, second-person voice.
