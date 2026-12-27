# Skycord Design System

The reference for anything that carries the Skycord name — the app, the landing
site, and the tools at `*.skycord.xyz`.

Everything here is extracted from the running product, not invented for this
document. Where a value has a reason, the reason is given: most of these were
arrived at by fixing something, and a token copied without its reason tends to
get "improved" back into the bug it was fixing.

> **First rule.** Skycord has two surfaces, the app and the landing site, and
> since 2026-09-21 they share **one** palette: the app's. A new surface takes
> the app's tokens. See [Two surfaces](#two-surfaces) for how they still differ.

---

## Contents

1. [Two surfaces](#two-surfaces)
2. [Color — the app](#color--the-app)
3. [Color — the landing site](#color--the-landing-site)
4. [Themes](#themes)
5. [Typography](#typography)
6. [Space, size and radius — the 2px grid](#space-size-and-radius--the-2px-grid)
7. [Motion](#motion)
8. [Elevation](#elevation)
9. [Icons](#icons)
10. [Interaction states](#interaction-states)
11. [Component patterns](#component-patterns)
12. [Accessibility commitments](#accessibility-commitments)
13. [Building a new tool](#building-a-new-tool)
14. [Anti-patterns](#anti-patterns)

---

## Two surfaces

| | **App** (`app.skycord.xyz`) | **Landing** (`skycord.xyz`) |
|---|---|---|
| Feel | Discord-adjacent, quiet, dense, gets out of the way | **A sky, on purpose.** One continuous night-to-blue world with stars, the product big in the first screen, one idea per panel, and a punchline ending. Loud where the app is quiet |
| Ground | `#111214` → `#313338` (layered greys) | The same greys, `#111214` → `#313338` |
| Type | **Archivo** for the UI, **Chakra Petch** for headings | The same two, plus **Fira Code** for commands and versions — all self-hosted in `landing/fonts/` |
| Text tiers | Neutral greys (`#dcddde` → `#949ba4`) | The same greys |
| Themeable | Yes — 5 presets, 9 accents, custom, Material-You | No — the dark default only, deliberately |
| Density | Tight. Rows, not cards. | Big type, big panels, few words; each panel holds one real, working piece of the app |
| Personality | Restraint. It's a tool people live inside. | Playful headlines, plain body copy. The app is on screen and clickable, and a small crew of characters lives around it |

**Which do the tools use?**

- The **tools index tab on `skycord.xyz`** is landing surface. It sits inside
  the marketing site and must match the pages either side of it.
- **`share.skycord.xyz` is app surface.** It is a thing people *use*, with a
  live session, participants and controls. It should feel like Skycord's app,
  not like a landing page with buttons.

That split isn't cosmetic — a tool styled as marketing reads as a demo, and a
marketing page styled as the app reads as unfinished.

---

## Color — the app

The full token set. This is `src/styles/tokens.css` verbatim, and it is the
single source of truth: every app colour is a token, and nothing hardcodes hex.

### Accent

| Token | Default | Role |
|---|---|---|
| `--accent` | `#38b6f1` | Sky. CTAs, selected states, links, focus of attention |
| `--accent-hover` | `#31a0d4` | Derived: `shade(accent, -12%)` |
| `--accent-deep` | `#2883ae` | Derived: `shade(accent, -28%)`. Accent text on an accent tint, light themes |
| `--accent-rgb` | `56, 182, 241` | Triple, so tints can do `rgba(var(--accent-rgb), .18)` |

Light themes override `--accent`, `--accent-hover` and `--accent-deep` with
Sky's own light-family value, `#0a75af` — a bright accent needs dark text to
stay legible, which reads wrong on a primary button, so light themes take the
deeper value instead (`tokens.css`'s `[data-theme="light"]` block).

Exposed as **both** hex and an RGB triple on purpose — every accent tint in the
app is an alpha of the triple, so a user's custom accent tints correctly without
any component knowing about it.

### Surfaces (dark default)

| Token | Value | Role |
|---|---|---|
| `--bg-floor` | `#111214` | Rail / darkest chrome |
| `--bg-deep` | `#17191c` | User panel |
| `--bg-panel` | `#2b2d31` | Sidebars, modals, panels |
| `--bg-chat` | `#313338` | Main content surface |
| `--bg-input` | `#1e1f22` | Inputs, code blocks |
| `--bg-raised` | `#1e2024` | Settings shell |
| `--bg-chatbar` | `#383a40` | Composer box — sits *above* the content surface |
| `--bg-chatbar-focus` | `#3d3f45` | Composer, focused |

Note the direction: inputs go **darker** than their surface (recessed), the
composer goes **lighter** (raised). That is the depth model — the thing you type
a message into is laid on top; the thing you fill in a form with is cut into.

### Text

| Token | Value | Role |
|---|---|---|
| `--text-strong` | `#ffffff` | Headings, strongest emphasis |
| `--text-1` | `#dcddde` | Body |
| `--text-2` | `#b5bac1` | Secondary |
| `--text-3` | `#949ba4` | Muted, labels |
| `--text-faint` | `#999ca2` | Placeholders — 4.58:1 on chat, 4.99:1 on panel |
| `--icon` | `var(--text-3)` (light: `var(--text-2)`) | Resting icons — a step darker on light, where a thin stroke reads paler than text of the same grey. Hover and active still brighten them |
| `--text-on-accent` | *measured* | Text on the accent — `onAccentText(accent)` in `onAccent.ts`, per-accent, **not** fixed white |
| `--text-on-green` | `#0e0f11` | Text on `--green` — `onAccentText(--green)` |
| `--text-on-green-deep` | `#ffffff` | Text on the darker "Copied"/"on" green (`#248046`, InviteGroupModal/InviteServerModal) — a different shade from `--green`, so a different measured answer |
| `--text-on-danger` | `#0e0f11` | Text on `--danger` — `onAccentText(--danger)` |
| `--text-on-danger-hover` | `#ffffff` | Text on `--danger-hover` — `onAccentText(--danger-hover)` |

`--text-faint` is not "as light as it looks OK"; it is the lightest value that
still clears AA on the *darkest* surface it can land on. Don't lighten it.

`--text-on-accent` used to be documented (and shipped) as a fixed `#ffffff`
that "stays light in every theme" — wrong the moment the accent itself is
light: Yellow measured 1.89:1. It is computed per accent by comparing the
WCAG contrast of ink and white against it and keeping whichever wins, which is
why Sky, unlike blurple before it, lands on ink instead. The same reasoning —
measure the exact background, never assume — is why the green/danger pairs
above sometimes disagree with each other despite sharing a hue family.

### Borders

| Token | Value |
|---|---|
| `--border` | `rgba(255,255,255,.08)` |
| `--divider` | `rgba(255,255,255,.06)` |
| `--seam` | `rgba(0,0,0,.3)` (light: `rgba(0,0,0,.08)`) |

Alpha, not solid — they must sit on any surface and stay proportionate.

`--seam` is the **recessed** hairline between two panels: the rail's right edge,
a header's underline, a popup's outline. It is not interchangeable with
`--border`, which is a *lighter* line on the dark themes — swap one for the
other and a groove becomes a ridge. On the light themes the two converge,
because a .3 black edge on white is a bruise. On AMOLED neither does much: every
surface there is `#000000`, so panel boundaries come from the surfaces
themselves.

### State tints

| Token | Value | Note |
|---|---|---|
| `--hover` | `rgba(255,255,255,.06)` | |
| `--hover-strong` | `rgba(255,255,255,.10)` | |
| `--press-veil` | `rgba(255,255,255,.09)` | One step past hover-strong |
| `--active-bg` | `rgba(255,255,255,.045)` | Selected row fill |
| `--active-ring` | `rgba(255,255,255,.34)` | Selected row outline |
| `--focus-ring` | `rgba(255,255,255,.92)` | **Not the accent** — see below |

**Why the focus ring isn't the accent:** the accent is also the colour of
selected rows and primary buttons, so a ring drawn in it disappears exactly when
it lands on one. A near-white ring (near-black on light themes) is the only
value that never collides with a surface it can land on.

**Why selection is a ring, not a fill:** the accent tint is already used by
hover, mentions and primary buttons. A filled selection competed with all of
them and read as one more coloured thing in a column of coloured things. The row
carries a hairline ring plus a *neutral* lighter fill instead.

### Neutral shapes

Small shapes drawn *over* a surface rather than states of it. They invert with
the theme like the tints above.

| Token | Value | Role |
|---|---|---|
| `--track` | `rgba(255,255,255,.10)` (light: `rgba(0,0,0,.18)`) | Scrollbar thumbs, slider grooves, connectors, progress rails |
| `--grabber` | `rgba(255,255,255,.22)` (light: `rgba(0,0,0,.28)`) | The handle on a bottom sheet — heavier, because it is an affordance |
| `--toggle-off` | `rgba(128,132,142,.5)` | A switch's off track. **Constant across themes** |
| `--toggle-knob` | `#ffffff` | A switch's knob. Constant: it has to read on the grey track *and* on the accent fill the track becomes |

### Over arbitrary media

| Token | Value | Role |
|---|---|---|
| `--media-veil` | `rgba(0,0,0,.45)` | A chip or button resting on a photo, a video, a user-chosen colour |
| `--media-veil-strong` | `rgba(0,0,0,.65)` | The same, hovered — or a badge that has to win |
| `--on-media` | `#ffffff` | Anything drawn on one of those veils |

**These three never follow the theme, and the reason is not taste.** What is
underneath is not a surface this design system controls: a light theme does not
make someone's banner photo light. Inverting them paints a near-black icon onto
whatever a member happened to upload. `--text-strong` is the trap here — it is
near-black on the light themes, so a label that uses it over a veil vanishes.

### Semantic

| Token | Value | Role |
|---|---|---|
| `--green` | `#23a55a` | Live, online, affirmative. Voice pips, speaking rings, success, accept |
| `--green-text` | `#40b16f` | Green as **words or an icon** — the fill measures 3.97:1 on dark, 1.97:1 on light |
| `--green-deep` | `#248046` | Green as a **solid fill carrying white text** — "Copied", the connection banner's "Back online" |
| `--green-rgb` | `35, 165, 90` | For `rgba(var(--green-rgb), .x)` tints |
| `--danger` | `#ed4245` | Destructive, failed, muted-mic. One red, not three |
| `--danger-hover` | `#c93b3e` | The same red, pressed or deepened — and the banner's "can't reach" fill |
| `--danger-text` | `#f27779` | Red as **words** (light: `#9b2d30`) |
| `--danger-rgb` | `237, 66, 69` | For `rgba(var(--danger-rgb), .x)` tints |
| `--warning` | `#f0b232` | Amber as a **marker** — measured against the 3:1 graphical floor, not the text floor |
| `--warning-text` | `#f0b232` | Amber as **words** (light: `#6c5016`) — the marker misses the text floor at 3.10:1 on light |
| `--warning-deep` | `#8e691d` | Amber as a **solid fill carrying white text** (5.01:1); the banner's old `#b8871f` carried it at 3.22:1 |
| `--warning-rgb` | `240, 178, 50` | For `rgba(var(--warning-rgb), .x)` tints |
| `--mention-fg` | `#38b6f1` | Lightened accent (dark) / full accent (light) — derived from the accent by accentTintsOnDark (onAccent.ts) |
| `--mention-bg` | `rgba(var(--accent-rgb), .18)` | |
| `--mention-all-bg` | `rgba(240, 178, 0, .22)` | `@everyone` — amber, distinct from a normal ping |
| `--mention-row-bar` | `var(--warning)` | Left bar on a row that pings you |
| `--accent-text` | `#5bc3f3` | Text sitting **on** a translucent accent tint |
| `--time-token-fg` | `#5bc3f3` | |

`--green` is a token because it appears in twelve places for roles no single
name covers (a success toast *and* an explore button). Name colours after the
colour when the roles don't converge.

`--accent-text` exists because a pale lavender on a pale tint is invisible — it
splits: pale in dark themes, the *accent itself* in light ones.

**Three values per semantic hue, and why.** A fill, the words drawn *in* that
hue, and the deep version of it that carries white text are three different
measurements, and a colour that passes one fails another: `--green` on the chat
surface is 3.97:1 — fine as a dot, unreadable as a label — and `--warning` as
words on a light surface is 3.10:1. Pick by what the colour is *doing*: filling
a shape, spelling a word, or being a background something else is written on.
`semanticTokens.test.ts` measures the text ones against every surface of all
thirteen themes on every run.

### Skeletons

| Token | Value |
|---|---|
| `--sk-base` | `rgba(255,255,255,.055)` |
| `--sk-sheen` | `rgba(255,255,255,.11)` |

A **raised** tone, not a darker one — content arriving should read as laid *on*
the surface rather than cut out of it.

### Accent presets

Ten, offered in Appearance settings. **Sky is the default** and was missing from
this table until 2026-10-01 — the one accent the whole product is built around
was the one the contract did not list.

| Name | Hex | | Name | Hex |
|---|---|---|---|---|
| **Sky** (default) | `#38b6f1` | | Red | `#ed4245` |
| Blurple | `#5865f2` | | Orange | `#e67e22` |
| Green | `#23a55a` | | Yellow | `#f0b232` |
| Teal | `#1abc9c` | | Purple | `#9b59b6` |
| Blue | `#3498db` | | Pink | `#eb459e` |

---

## Color — the landing site

**Since 2026-11-15 the home page is a sky.** (Before that: the app's greys from
2026-09-21, then the "Crew room" dark layout on 2026-11-14, which the owner
found "a little boring" next to discord.com and fluxer.com.) It is one
continuous world, `home.css`, scoped to `.c-world`: a vertical gradient from
`#0a1a45` through `#12307f` to `#1b46a8` and back, with one static tile of stars
(nothing twinkles), ending on a cloud band `#2f5fcf` that the footer stands
on. The changelog and roadmap keep the dark look in `site.css`; they are
reading pages, and the sky is not for them.

Panels are fields of colour at page scale: Blue `#2a5bd6→#1c3d9c`, Violet
`#5a3fd2→#3a249a`, Green `#0c7050→#084a36`, Magenta `#a3236a→#70124a`
(`data-tone` on `.c-panel`), alternating down the page. Inside every panel
the demo is the app: dark, in the app's own greys.

Rules that follow from it:

- **The sky and the panels use fixed colours, never `--accent`.** The themes
  demo rewrites `--accent` on `<html>`, and the sky must not change colour when
  someone tries it. What does follow it: the secondary (accent) button, the nav
  underline and the install prompt, so the demo's caption ("every button, link
  and ring on this page") stays true. The brand mark is white.
- **Every text-on-colour pair is computed.** White body text at 88% on the
  lightest stop of each panel gradient is at least 4.5:1 (Blue 4.93, Violet
  5.67, Green 5.11, Magenta 5.73). A new tone needs its number first.
- **The app inside the page keeps the app's palette.** The working app in the
  "Go on, click something" section copies the app's tokens (see
  `mini.css`) and its real themes; it does not take the sky.
- **Buttons are keys.** A pill on a 4px darker edge (`--edge`), sinking 3px
  on press with no transition: white (primary) and the accent, Sky `#38b6f1` by default (secondary), in
  the world. The edge is the only zero-blur shadow on the page, apart from the
  headline's 4px drop, which is the same idea in type.
- **No coloured glows.** Elevation is a neutral shadow; a colour never becomes
  a halo.

History: from 2026-08-24 the landing had its own look, "Ember" (charcoal and
amber), then true black with Blurple `#5865F2`. The owner moved it onto the
app's palette on 2026-09-21. The sky replaces that on the home page only.

Known gap: the page ground in `site.css` (`--ink` `#0a0b0d` and the rest, used
by the changelog and roadmap) is still a little deeper than the app's greys.
Moving it over is a separate token pass.

---

## Themes

Five presets plus custom, set via `data-theme` on `<html>`.

| Theme | Family | floor / panel / chat |
|---|---|---|
| `default` | dark | `#111214` / `#2b2d31` / `#313338` |
| `midnight` | dark | `#050507` / `#15161a` / `#1a1b1f` |
| `amoled` | dark | `#000000` / `#0a0a0c` / `#000000` |
| `light` | light | `#e3e5e8` / `#f2f3f5` / `#ffffff` |
| `light-dim` | light | `#c7ccd1` / `#dfe1e4` / `#eceef0` |
| `custom` | either | user-set, 4 anchors propagated to the rest |

Light themes **invert the alpha direction** — every white-alpha tint becomes a
black-alpha one:

```css
[data-theme="light"] {
  --hover:        rgba(0,0,0,.06);
  --hover-strong: rgba(0,0,0,.10);
  --press-veil:   rgba(0,0,0,.10);
  --focus-ring:   rgba(0,0,0,.86);
  --active-ring:  rgba(0,0,0,.42);
}
```

If you write a component with a hardcoded white overlay, it will be invisible in
light themes and you will not notice until someone reports it.

There is also a **Material-You** mode (`materialScheme.ts`) that generates the
whole surface/text palette from the accent seed, with a contrast dial from -1 to
+1. Any new component must therefore survive a palette it has never seen. The
way to guarantee that is: **only ever use tokens.**

### Density

`data-density` on `<html>`:

| | `--msg-pad-y` | `--row-pad-y` |
|---|---|---|
| `compact` | `0px` | `0px` |
| cozy (default) | `1px` | `2px` |
| `roomy` | `6px` | `6px` |

---

## Typography

### App

```css
--font-ui:      'Archivo','Noto Sans',-apple-system,BlinkMacSystemFont,system-ui,sans-serif;
--font-display: 'Chakra Petch','Archivo',system-ui,sans-serif;
--font-mono:    'Consolas','Menlo',monospace;
```

User-swappable: UI = Archivo / Inter / Roboto / System. Mono = Consolas /
Fira Code / JetBrains Mono.

Sizes in practice — there is no `--font-size-N` scale, and deliberately so:

| Size | Use |
|---|---|
| 20px / 700 | Modal titles |
| 18px / 700 | Section headings |
| 16px / 600 | Card titles |
| 15px | Message body (`--msg-font-size`, user-adjustable) |
| 14px | Standard body, inputs, buttons |
| 13px | Secondary copy, hints |
| 12px | Labels, metadata |
| 12px / 700 / uppercase / `.4px`–`.5px` tracking | Section labels, category headers |
| 9–10px / 700 / uppercase | Badges, chips |

The uppercase label style (12px, 700, `letter-spacing: .4px`, `--text-2`) is a
strong recurring signature. Use it for group labels; don't use it for content.

It was 11px until 2026-09-14, when the settings surfaces moved to 12px because
at 11px uppercase the display face barely read as itself beside field labels set
in the UI face (owner). The change shipped in `settingsShared.css` and was never
written back here, so this document specified a size the app had stopped using —
corrected 2026-10-01. Two tracking values are in use and both are correct: `.5px`
on `.st-section`, `.4px` on the denser `.st-label` and `.st-field-label`.

**Field labels inside a settings card use `--text-3`, not `--text-2`.** They sit
beside a value that must out-rank them; a section label has nothing competing
with it. Both are the same signature at different weights of attention.

### Landing

The app's faces, served from `landing/fonts/` (no font CDN sees who visits):

- **Chakra Petch 700, uppercase** for every headline on the home page: the
  hero `clamp(38px, 4.3vw, 60px)/1`, panels `clamp(30px, 3.6vw, 50px)`, the
  "click something" section `clamp(32px, 4vw, 54px)`, the ending up to 84px,
  and the giant "Skycord" wordmark behind the footer at 14% white. Headlines
  are short and a little playful; body copy stays plain (see PRODUCT.md).
- **Archivo 400–700** for everything else: body 18px/1.55 on the sky, and the
  app's own sizes inside the working app (15px messages, 11px/700 uppercase
  labels).
- **Fira Code 400–500** for the install command and the hero's version line.

Chakra Petch is a heavy face with a square build; the 4px hard drop under
headlines is what keeps it from sinking into the gradient.

---

## Space, size and radius — the 2px grid

**Spacing, radii and icon sizes are even numbers.** Not a scale invented for a
document — it's the one the app already used, in 27 spacing values, 20 icon
sizes and 12 radii, of which the heavily-used ones were all even and the strays
were all odd. Snapping the strays moved 211 sites by at most 1px each and
removed about a third of the distinct values.

Two values are off-grid on purpose: **1px** is a hairline, not spacing, and
**999px** is the pill idiom.

**Vertical padding inside a control is the third exception, and it is arithmetic
rather than taste.** A control's height is `padding + line-box + padding`, and a
14px/600 line box is odd, so an even total needs odd padding: `.btn`'s `9px`
makes 38px, `.input`'s `9px` makes 36px. The rule governs the gaps between
things, the radii and the icon sizes — the places a reader can see the number.
Where odd padding does not buy an even height it is simply a stray, and the
`.callout` carried three of them until 2026-10-01.

### Radii

| Token | Value | Use |
|---|---|---|
| `--edge-sm` | `4px` | Chips, badges, small controls |
| `--edge-md` | `6px` | Rows, inputs, menu items |
| `--edge-lg` | `8px` | Panels, menus, flyouts |
| `--edge-xl` | `12px` | Modals and cards |
| `--edge-pill` | `999px` | Pills, avatars |

### Why there are no `--space-N` tokens

A token per value documents sprawl instead of reducing it, and named tokens only
earn their place when the name carries meaning the number does not. `--edge-md`
does. `--space-3` doesn't. Use even px values directly.

Common: `4 · 6 · 8 · 10 · 12 · 14 · 16 · 20 · 22 · 24`.

### Touch targets

Anything tappable is **≥40px** on mobile. Components scale up under
`@media (max-width: 768px)` rather than shipping a separate mobile control.

---

## Motion

Measured, not guessed. In December 2026 every action in the app was rebuilt on a
review page, side by side with today, and the owner chose card by card over three
passes. The reference look that won is animate-ui's: real springs, things coming
into focus out of a soft blur, and one surface that follows the pointer. The
restrained defaults this section used to prescribe (no springs, no blur, a fade
on every hover) were what made the app feel dry. The verdicts and the reasoning
live with the review (`skycord-ux-review/feedback-log.md`); the values live in
code.

### The palette

Springs are stiffness / damping / mass, from `src/motion/palette.json`. Pick by
role; a new value is a design decision, not a refactor. CSS uses the generated
tokens (`transform var(--spring-<name>-dur) var(--spring-<name>)`); JS uses
`PALETTE.<name>` through `src/motion`.

| Role | Spring | Role | Spring |
|---|---|---|---|
| shared highlight | highlight 500/40 | press release | press 550/30 |
| tooltip pop | tooltip 400/29 | toast rise | toast 280/24 |
| switch knob | switch 300/25 | tab indicator | tabs 300/30 |
| grow from trigger | grow 300/30 | page push | page 260/30 |
| rows joining | slide 200/20 | close-up after delete | closeUp 200/16 |
| rolling digit | digit 200/20/0.4 | dialog settle | dialog 150/25 |
| badge (no bounce) | badge 520/46 | slider follow | slider 400/25 |
| avatar lift | lift 300/17 | expressive arrival | expressive 250/19 |
| call tile | callTile 125/13 | phone sheet | sheet 315/21 |
| soft arrival | house 180/21.5 | floating button | floatRise 490/35.5 |
| image viewer | viewer 490/40 | rail press | railPress 990/50 |

The four bands and three curves stay for colour, tints and exits:

```css
--dur-1: 120ms;       /* hover/press tint, colour        */
--dur-2: 180ms;       /* chevrons, folds, small enters   */
--dur-3: 240ms;       /* popovers, menus, panels         */
--dur-4: 340ms;       /* sheets, modals, big moves       */
--dur-exit: 140ms;    /* every dismissal                 */
--dur-linger: 1200ms; /* things that stay to be noticed  */

--ease-out:   cubic-bezier(.32, .72, 0, 1);  /* arriving                    */
--ease-in:    cubic-bezier(.4, 0, 1, 1);     /* leaving, decisively        */
--ease-inout: cubic-bezier(.4, 0, .2, 1);    /* on-screen state changes    */
```

Rules:

1. **Arrivals spring.** Anything that appears or settles into a new place uses a
   palette spring. Colour and tint changes stay on the bands.
2. **One surface per group.** Lists, menus, the settings nav and tabs share one
   highlight that glides to the hovered or selected item (`useSharedHighlight`),
   fades in when nothing was lit, and fades out 200ms after the pointer leaves.
   Mouse and trackpad only; touch never leaves a stuck surface.
3. **Things come into focus.** Menu rows, tab panels, dialogs, pages and toasts
   enter from a 4–5px blur and leave into it, quickly (150–200ms). Blur is costly
   on old machines: anything that blurs carries `.blurs` (CSS) or asks `blurOn()`
   (JS), and the Light performance level or the Blur switch turns it off.
4. **Things grow out of what you clicked.** Menus open from the pointer at 90%;
   full surfaces (settings, the image viewer) grow from their trigger and shrink
   back into it.
5. **Press lands on pointer-down and springs back.** No transition on the way
   down (`v-press`: .97 buttons, .94 icon buttons, .85 send).
6. **Changing values move as values.** Counts roll per digit (`RollingNumber`);
   new messages from others type in while you watch the channel.
7. **Exits are shorter than entrances.** One named exception: the speaking ring
   comes on fast and lets go slowly, so a sentence with pauses reads as one ring.
8. **Frequency still caps expression.** Badges are fast and flat; keyboard
   surfaces (quick switcher, autocomplete) only fade; switching channels stays
   instant.
9. **Layout does not animate, with four named exceptions.** Height and width
   glide only in the category fold, the member list, tab panels and the gap a
   removed link card leaves, through `glideHeight` / `glideWidth`
   (`glideAllowList.test.ts` keeps the list closed; it also names the letter
   widths of a swapping status label and the slider thumb).
10. **JS motion obeys the same switches as CSS.** `motionMode()` reads the Motion
    setting and the OS preference every frame: Reduced halves time, Off snaps
    without travel.

### Reduced motion

One global backstop, because 37 files animate without a guard of their own:

```css
@media (prefers-reduced-motion: reduce) {
  :root { --dur-1: 1ms; --dur-2: 1ms; --dur-3: 1ms; --dur-4: 1ms; --dur-exit: 1ms; }
  *, *::before, *::after {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
    scroll-behavior: auto !important;
  }
  /* Spinners encode progress; stopping them removes information. */
  .spin, .cb-spin, .loading-spinner {
    animation-duration: .8s !important;
    animation-iteration-count: infinite !important;
  }
}
```

The spinner exception matters. "Respect reduced motion" does not mean "freeze
the thing that tells the user work is happening."

### Landing motion

The landing has two animation libraries, vendored as tree-shaken ES modules in
`landing/vendor/` (see its README), plus the persona-icons engine for the
characters. Each has one job, and no two animate the same property of the same
element (Anime.js scales a character's host; the persona engine animates inside it):

- **Anime.js 4.5.0** handles anything sequenced: the hero's opening timeline
  (headline words, then the lede and buttons, then the monitor and phone, then
  the crew popping in with a stagger), and the install command typing itself.
- **Motion 14.9.0** handles scroll and springs: the working app stands up from
  `rotateX(14deg)` as it scrolls to the middle of the screen, and each panel
  springs in as it arrives (no bounce).
- **persona-icons** (`vendor/persona-icons-0.1.*`, `home.js`) drives the
  characters: Lucide line art (cat, bot, ghost, heart, star, chat bubble) that
  idles, blinks, looks at the pointer, and reacts to hover, click, hold and
  spam-clicking, each with its own personality. The engine is the skill's own;
  only the React binding was rewritten for plain HTML. They are toys: hidden
  from assistive tech and out of the tab order. They handle reduced motion
  themselves (expressions and tint still answer; nothing loops or travels), so
  `home.js` loads either way.

Rules:

1. **Opt-out means not loaded.** Under `prefers-reduced-motion: reduce` the
   inline head script never adds `html.anim`, and `site-motion.js` never
   imports Anime.js or Motion. The page is complete as written.
2. **Nothing waits on a script.** `html.anim` hides the hero and the panels
   only until the module takes over, or for 2.5 s at most. A module that
   arrives after that never re-hides or replays what is on screen; it only
   adds the scroll motion.
3. **Loops run only when seen**: the working app's talking loop runs while it
   is on screen in a visible tab, and a pause leaves nobody lit mid-sentence.
   Switching reduced motion on mid-visit, even mid-opening, jumps the opening
   to its end, stops every loop and puts the app back to its still picture.
4. **The working app is the app.** `mini.css` and `app-demo.js` copy the app's
   tokens, shell and component values, and its states (channels, calls,
   settings, themes) are CSS transitions, not library tweens: interruptible,
   ease-out on arrival, exits faster than entrances. Tab lists and segmented
   controls use one gliding indicator, moved on transform alone (FLIP), never
   by animating width or height. The scroll-linked tilt is wide screens only,
   so the phone's 48px tabs stay at full size.
5. Marketing timings may run longer than the app's bands (up to ~1.1 s for the
   opening), but they still arrive on an ease-out and leave faster than they
   came.

### Landing characters

The crew is the product's mascots, built from the persona-icons skill, not
drawn by hand (a first hand-drawn set, made from the headphones mark, was
rejected as goofy on 2026-11-15). Rules:

- **Lucide line art, unchanged.** Stroke 1.5, `currentColor`, one colour per
  character from the accent presets and white: Pink cat, Sky bot, white ghost,
  Rose heart, Amber star. A translucent body (`rgba(255,255,255,.13)`) lifts
  them off the sky. **No filter on a character**: a drop-shadow on something
  that animates re-rasterises every frame and nearly tripled idle main-thread
  work (about 1.1 s against 0.4 s per 5 s, headless).
- **One personality each, and neighbours differ**: cat playful, bot robotic or
  curious, ghost shy, chat bubble nervous, star chaotic or sleepy, heart curious
  or playful.
- **Never turn an icon into a different illustration.** The scene characters
  are Lucide icons, redrawn by nobody. The headphones mark is the one other
  character, and it is the logo itself, not an illustration of something else:
  `vendor/src/mark.ts` carries the real mark path (scaled onto the engine's
  24-unit grid by `scale-mark.mjs`, so it cannot drift from `i-mark`) with its
  own rig. It is **curious** (follows the pointer, leans in), reacts when
  the **whole link** is hovered, pressed, held or spam-clicked (the character is
  a hidden span; the link keeps its name, focus and keyboard behaviour), and
  its signature is a bounce with the headphone band pulsing. The mark's eyes are
  holes in the real logo; here they are circles in the colour of whatever is
  behind (`--mark-eye`: #0a1a45 over the sky, the ground colour in the footer),
  and a drawn expression takes that colour too. The static SVG inside the
  host is the fallback until it mounts, and the changelog and roadmap keep the
  old cat logo (`SkycordCat` in `site.js`: eyes follow the pointer, blink, boop).
- **A character reaction never carries meaning.** They are decoration;
  nothing on the page depends on one.

---

## Elevation

Six shadow tokens and one scrim. Three are depths; three exist because depth is
not what makes them read.

| Token | Value | Use |
|---|---|---|
| `--shadow-xs` | `0 1px 3px rgba(0,0,0,.4)` | Sits *on* a surface it never leaves: a swatch dot, a tab indicator |
| `--shadow-sm` | `0 4px 14px rgba(0,0,0,.4)` | Small raised controls, cards, a message's hover toolbar |
| `--shadow-md` | `0 8px 28px rgba(0,0,0,.55)` | Menus, popovers, flyouts, tooltips |
| `--shadow-lg` | `0 24px 80px rgba(0,0,0,.7)` | Modals, sheets, full-screen surfaces |
| `--shadow-drawer` | `-8px 0 24px rgba(0,0,0,.45)` | A pane sliding in from the right, casting **left** |
| `--shadow-sheet` | `0 -12px 40px rgba(0,0,0,.5)` | A sheet rising from the bottom edge, casting **up** |
| `--scrim` | `rgba(0,0,0,.75)` | The dimming layer behind a modal, a sheet or full-screen media |

Direction is the point of the last two: mapped onto a downward depth, the shadow
lands on the wrong side of the moving edge, which is the one thing it is there
to show.

On the light themes the offsets and blurs stay and only the alpha drops (.14 /
.18 / .22 for the three depths): depth reads from a shadow's *shape*, and a .55
black shadow that says "elevated" on near-black says "grime" on white. A shadow
and a scrim stay **black** in every theme rather than flipping to white-alpha
the way `--border` and `--hover` do — they dim what is under them, which is a
different job from tinting a surface.

Big blur, big offset, high alpha. On dark surfaces a subtle shadow does nothing;
depth comes from the shadow, since the surfaces themselves are close in value.

---

## Icons

**[lucide-vue-next](https://lucide.dev)** — used in 45 components. No other icon
set, no custom SVGs for anything Lucide already has.

| Size | Use |
|---|---|
| 12px | Inline chips, tiny indicators |
| 14px | Dense rows, hints |
| **16px** | **Default** — most buttons and rows |
| 18px | Headers, prominent actions |
| 20px | Call controls, primary toolbar |
| 22px | Large touch targets |

Stroke width carries meaning:

| Width | Use |
|---|---|
| `1.5` | Large icons (20px+) — thins them so they don't go heavy |
| `2` | Neutral default |
| **`2.25`** | **The house weight** — small icons, most UI |
| `2.5`–`3` | Emphasis, small badges |

The pairing that appears most: `:size="16" :stroke-width="2.25"`.

---

## Interaction states

Skycord's most opinionated area. The app once had **217 hover rules against 42
active ones** — it lit up as the cursor approached and then did nothing at the
moment you committed. Hover is discoverability; **press is response**, and
everything else is built on it.

### Press

```css
button:not(:disabled):active,
[role="button"]:not([aria-disabled="true"]):active,
[role="menuitem"]:not([aria-disabled="true"]):active,
[role="tab"]:active,
summary:active {
  box-shadow: inset 0 0 0 100vmax var(--press-veil);
}
```

Icon buttons and other compact controls also shrink on pointer-down with `v-press` (scale through the individual `scale` property, spring back on release); the veil below stays on everything.

An **inset veil**, not a background colour, because it lays over whatever the
control already is — a neutral row, an accent-filled selected row, a red danger
button — without the rule knowing which.

Not `brightness()`: the hover tints are white at 10% alpha, and brightness
multiplies channels, so white is already clamped and nothing would happen on the
neutral rows that make up most of the app, while accent rows would jump. An
inset shadow also creates no containing block, so unlike `filter` or `transform`
it cannot strand a fixed-position descendant.

**The trap:** `box-shadow: inset` fills the **border box**. On a square hit area
wrapping a round child, it paints the corners. The server rail hit this — every
click flashed a white block, and it was misdiagnosed twice (as the focus ring,
then as a pip) before being measured. Containers whose radius lives on a child
must opt out and press the child instead.

Disabled controls never respond: *feedback on a control that will not act is a
lie.*

### Focus

```css
:focus-visible {
  outline: 2px solid var(--focus-ring) !important;
  outline-offset: 2px !important;
}
:root[data-input="pointer"] :focus-visible { outline: none !important; }
[tabindex="-1"]:focus-visible { outline: none !important; }
```

The `!important` is the point, not a shortcut: ~30 components carry a scoped
`input { outline: none }` reset, which Vue compiles to `input[data-v-xxxx]` —
specificity (0,1,1), beating a bare `:focus-visible` at (0,1,0). This is the
backstop that must survive component-local resets, *including ones written after
it*.

The `data-input` mechanism exists because Chromium only knows a click isn't a
keyboard journey for **native** controls. On `<div role="button" tabindex="0">`
it matches `:focus-visible` on a plain mouse click. `main.ts` tracks modality:

```ts
const _root = document.documentElement
addEventListener('pointerdown', () => _root.setAttribute('data-input', 'pointer'), true)
addEventListener('keydown', e => {
  if (e.key === 'Tab' || e.key.startsWith('Arrow')) _root.removeAttribute('data-input')
}, true)
```

Keyboard users keep the ring at full strength. This only makes a click behave the
way clicking a native button already does.

### Scrollbars

```css
::-webkit-scrollbar       { width: 4px; height: 4px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 2px; }
::-webkit-scrollbar-thumb:hover { background: var(--hover-strong); }
```

4px, transparent track. Scrollbars are not chrome.

### Selection

```css
::selection { background: rgba(var(--accent-rgb),0.35); color: var(--text-strong); }
```

---

## Component patterns

Recurring shapes. Copy these rather than inventing parallel ones.

### Button

```css
.btn {
  padding: 9px 18px;
  border-radius: var(--edge-md);
  font-size: 14px; font-weight: 600;
  color: var(--text-1);
  background: none; border: none; cursor: pointer;
  transition: background var(--dur-1) var(--ease-out);
}
.btn:hover                  { background: var(--hover); }
.btn.primary                { background: var(--accent); color: var(--text-on-accent); }
.btn.primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn.primary:disabled       { opacity: .5; cursor: default; }
.btn.danger                 { background: transparent; border: 1px solid var(--danger); color: var(--danger-text); }
.btn.danger:hover           { background: rgba(var(--danger-rgb), .12); }
```

Secondary buttons are **transparent until hovered**. Only one button per surface
carries the accent.

A **solid** danger button (ConfirmModal's destructive confirm, the settings
danger-solid button) fills with `--danger` and pairs it with `--text-on-danger`;
once the fill itself darkens to `--danger-hover` on hover, the text follows to
`--text-on-danger-hover` — the same on-fill pairing the accent and green
buttons use, just measured against red.

### Input

```css
.input {
  width: 100%;
  padding: 9px 12px;
  background: var(--bg-input);
  border: 1px solid transparent;
  border-radius: var(--edge-md);
  font-size: 14px; color: var(--text-1);
  outline: none;
  transition: border-color var(--dur-2) var(--ease-out);
}
.input:focus { border-color: var(--accent); }
```

A **transparent border that becomes the accent** — not a border that appears
from nothing, which would shift layout by 1px on focus.

### Field label

```css
.label {
  display: block; margin-bottom: 6px;
  font-size: 11px; font-weight: 700;
  letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-2);
}
```

### Hint

```css
.hint { font-size: 12px; line-height: 1.5; color: var(--text-3); margin-bottom: 14px; }
```

Every non-obvious control gets one. Skycord explains itself in place rather than
in a tooltip — hints say what a setting *does to other people*, not what it is.

### Modal

```css
.modal { padding: 20px 22px; max-height: 80vh; overflow-y: auto; }
.modal-head  { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.modal-title { font-size: 18px; font-weight: 700; color: var(--text-strong); }
.modal-close {
  width: 30px; height: 30px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  color: var(--text-3);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.modal-close:hover { background: var(--hover); color: var(--text-strong); }
```

Round close button, always top-right, always 30px.

### List row

```css
.row {
  display: flex; align-items: center; gap: 12px;
  padding: 12px 14px;
  border-radius: var(--edge-lg);
  background: var(--bg-input);
  border: 1px solid var(--border);
}
.row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
```

`min-width: 0` on the flexible child is **required**, not optional — without it
a long name refuses to shrink and pushes the row's actions off the edge.

### Badge

```css
.badge {
  font-size: 9px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  padding: 2px 6px; border-radius: var(--edge-sm);
  background: rgba(var(--accent-rgb), .18);
  color: var(--accent);
}
```

### Callout

```css
.callout {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 11px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: var(--edge-lg);
  font-size: 13px; line-height: 1.55; color: var(--text-2);
}
.callout-icon { color: var(--accent); flex-shrink: 0; margin-top: 1px; }
```

```html
<p class="callout">
  <Info class="callout-icon" :size="16" :stroke-width="2.25" />
  <span>Everyone in the call is told which server they are on.</span>
</p>
```

Used where the user should know something before acting, not where something has
gone wrong — that is `--text-2` prose, not a red error.

**The colour is carried by the icon, not by a bar down the side.** This used to
be a 2px accent left border with a flattened left edge, and it was changed
everywhere at once (2026-08-31) for two reasons. It read as a generic
admonition block rather than as part of this system — every other container here
is a full 1px `--border` all the way round. And an icon is a shape as well as a
colour, so it still says "pay attention" to someone who cannot separate the
hues, which a coloured bar does not. That is the same rule stated under
Accessibility: colour is never the only signal.

The `<span>` around the text is not optional. The callout is a flex container,
so every bare text node becomes its own flex item and picks up the `gap` —
which puts a space before the full stop. That shipped once.

### Empty state

Two scales, because an empty region and an empty pane are not the same
problem. Both are real classes in `src/style.css`, which is the point: this
pattern was documented here and then retyped twenty-two times under
twenty-two local names, drifting a little each time — 13px here and 12px
there, `--text-3` here and `--text-faint` there, a title at 600 in one pane
and 700 in the next.

```css
/* A region inside something else: a list with no results, a section with
   nothing in it yet. The CALLER supplies padding — each of these sits in a
   differently-padded container, and that is the part that may vary. */
.empty { font-size: 13px; line-height: 1.45; color: var(--text-3); }

/* A whole pane with nothing in it: a centred column. */
.empty-pane       { gap: 8px; padding: 48px 24px; color: var(--text-3); }
.empty-pane-icon  { color: var(--text-3); opacity: .55; }
.empty-pane-title { font-size: 16px; font-weight: 600; color: var(--text-1); }
.empty-pane-note  { font-size: 13px; line-height: 1.5; max-width: 44ch; }
```

Empty states state the fact and, where there is one, the next action —
"None yet. Calls use this instance's own voice server."

**Never an illustration.** An icon is not an illustration: `.empty-pane`
carries one from the same Lucide set as the rest of the app, dimmed so it
reads as a marker rather than as art. What the rule forbids is anything
drawn specially for an empty state — a spot illustration, a mascot, or an
emoji standing in for an icon, which is what the pinned messages pane
shipped (📌) until 2026-10-02.

---

## Accessibility commitments

These are commitments, not aspirations. They have all been enforced by fixes.

1. **Every form control has an accessible name.** A placeholder is not a label.
2. **Contrast is measured against the darkest surface a colour can land on**,
   not the one it happens to sit on in the mockup.
3. **Keyboard focus is always visible** for keyboard users, and only for them.
4. **Reduced motion is honoured globally**, with spinners exempt.
5. **Touch targets ≥40px** on mobile.
6. **Live regions** for anything that changes without user action —
   e.g. `aria-live="polite"` on a slowmode countdown.
7. **Disabled means inert**: no hover, no press response, `aria-disabled` on
   non-native controls.
8. **Colour is never the only signal.** Voice state shows an icon *and* a
   colour; a mention gets a bar *and* a tint.

---

## Building a new tool

For `share.skycord.xyz` and everything after it.

### Setup

1. **Copy `src/styles/tokens.css` verbatim.** Do not fork it, do not trim it.
   Trimming is how a tool ends up unable to support a theme later.
2. **Copy the interaction backstops** from `src/style.css` — press veil, focus
   ring, scrollbars, selection — and the `data-input` tracker from `main.ts`.
3. **Use `lucide` for icons.** `16px` / `2.25` default.
4. **Ship the dark default only, if you must** — but let the tokens carry it, so
   light themes are a data change and not a rewrite.

### Rules

- **Never write a hex value in a component.** If a colour you need has no token,
  the answer is a new token, not a literal. This is what makes themes, custom
  accents and Material-You work without every component participating.
- **Never write a raw duration.** Use `--dur-*`. Never write a bare
  `transition: all .3s` — name the properties, use a band.
- **Even numbers.** 1px hairlines and 999px pills excepted.
- **Match the app's density.** Tools are tools. Rows, not cards; 12–14px body,
  not 16px.
- **State the constraint in place.** Where a control has a consequence for other
  people, say so under it in a `.hint`.

### Header

Tools should carry the Skycord mark and name in a header that matches the app's
chrome: **48px tall on every breakpoint** — mobile was 56px until it was
brought down to match desktop — `background: var(--bg-chat)`, a
`1px solid rgba(0,0,0,.3)` bottom border, `padding: 0 8px 0 12px`, with the
tool's name where the channel name sits. It should be obvious you're inside
Skycord without a banner saying so.

### Cross-linking

Every tool links back to `skycord.xyz/tools`. The tools tab lists them with a
one-line description each and their status. A tool that isn't ready says so
rather than 404ing — the same principle as the greyed *Server Settings* row: a
row that says "not yet" reads as a plan, a missing row reads as a thing the app
cannot do.

### Notes for the screen-share rebuild

The existing app (`H:\projects\webrtc-share`) is Node + plain HTML/JS with
LiveKit, host/viewer rooms on port 3012. Rebuilding it in TypeScript, two things
carry over from Skycord's own voice work:

- **Name the media server in the UI.** Whoever runs the machine a stream passes
  through can record what crosses it. Skycord's call panel says which server
  you're on for exactly this reason; a screen-share tool has a stronger version
  of the same obligation.
- **The current `server.js` hardcodes the published LiveKit defaults**
  (`devkey` / `secretsecret…12`) and points at the production VPS. Those keys
  were rotated in prod, so it is both broken and, had it not been, forgeable by
  anyone. Secrets belong in the environment, encrypted at rest if stored —
  Skycord's `server/utils/secretBox.ts` is the pattern.

---

## Anti-patterns

Every one of these shipped, was reported, and was fixed.

| Don't | Why |
|---|---|
| Hardcode a hex in a component | Breaks all five themes, custom accents and Material-You at once |
| Use the accent for the focus ring | It vanishes on selected rows and primary buttons — the places focus lands most |
| Fill a selected row with the accent | Competes with hover, mentions and primary buttons; the row becomes one more coloured thing in a column of coloured things |
| Apply the press veil to a square wrapper around a round child | Paints the corners. Flashed a white block on every rail click; misdiagnosed twice |
| Tint a whole row to show state already shown twice | The green icon and the participant list already said it |
| `transition: all` | Animates properties you didn't consider, including layout |
| Let an exit take as long as its entrance | Reads as the UI arguing with you |
| Freeze spinners under reduced motion | Spinners encode progress; stopping them removes information |
| Use a placeholder as a label | Screen readers get nothing, and the label vanishes as soon as the user types |
| Give a disabled control hover or press feedback | Feedback on a control that will not act is a lie |
| Add a tooltip to explain a setting | If it needs explaining, it needs a hint under it — visible, not hovered |

---

*Values extracted from `src/styles/tokens.css`, `src/style.css`,
`src/composables/useAppearance.ts`, `src/composables/materialScheme.ts` and
`landing/index.html`. When those change, this changes.*
