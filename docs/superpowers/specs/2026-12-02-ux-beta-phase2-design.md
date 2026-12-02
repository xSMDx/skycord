# UX beta Phase 2: building the approved motion — design

Status: approach approved by the owner on 2026-12-02 ("Yes, write the plan", in answer to "write
the build plan using the page's spring engine?"). Phase 1 design:
`2026-12-01-ux-beta-motion-design.md`.

## What is decided, and where it is written

The owner reviewed every action in three passes on a working page. The verdicts are the spec:

- **Card by card:** `references/skycord.md` → "Decisions already made" in the
  `applying-motion-taste` skill (`~/.claude/skills/applying-motion-taste/`), and the verbatim
  verdicts in `H:\projects\skycord-ux-review\feedback-log.md`.
- **Exact values:** the skill's `references/springs.md` (palette, tuned pass-1 springs, tweens)
  and `references/recipes.md` (one recipe per component type).
- **Reference implementation:** what the owner approved ran on
  `H:\projects\skycord-ux-review\engine2.js` and `cards2-*.js` / `cards3.js`; the same engine,
  cleaned, is the skill's `assets/primitives.mjs`.

Pending (no verdict yet, not built in this phase): **C-03** attachment tiles and **S-01** status
label. Kept as they are: N-01, M-09, C-01, C-04, V-04, V-06.

## Approach

1. **Port the review engine into the app as `src/motion/`** (TypeScript, no new dependency).
   Chosen over motion-v so what ships is what was approved, with no new package.
   - Pure parts (palette, spring curve, stagger delays, FLIP deltas, digit targets, motion mode)
     are unit-tested in the existing node test environment.
   - DOM parts (velocity-keeping JS spring, WAAPI spring, shared highlight, grow-from-trigger,
     staggered rows, height glide) are small adapters over the pure parts.
   - Vue pieces: `useSharedHighlight`, `RollingNumber.vue`, `vPress`, plus `ToggleSwitch.vue`,
     `SpringSlider.vue`, `AnimatedTabs.vue`, `UnreadBadge.vue`, `ToastStack.vue`.
2. **Motion switches reach JS too.** One `motionMode()` reads `effectiveMotion`
   (`usePerformance.ts`) and `prefers-reduced-motion`: full → time scale 1; reduced → 0.5
   (the CSS bands halve the same way); off or OS-reduced → snap (no travel or scale, fades only).
3. **CSS springs are tokens.** A generator writes `--spring-<name>` (`linear()`) and
   `--spring-<name>-dur` into `tokens.css` from the palette; a test fails if they drift. The
   reduced/off blocks scale the `-dur` tokens like the existing bands, so `durationTokens` holds.
4. **Blur has an off switch.** New `blur` performance switch (Max on, Light off) sets
   `data-blur="off"`; CSS and the JS helpers drop blur when it is off.
5. **Layout glides are named exceptions.** Height/width animation happens only through
   `glideHeight` / `glideWidth`, and a source test allows them only in the three approved sites
   (category fold, member list, tab panels). The CSS-only `noLayoutAnimation` test stays as is.
6. **DESIGN.md's Motion section is rewritten** to the approved taste (springs, blur, shared
   surfaces, frequency caps, the layout and speaking-ring exceptions), so the next contributor
   does not "fix" the new motion back.

## Constraints

- Muscle memory stays binding: nothing moves location (the avatar-group voice view replaces the
  occupant rows under each voice channel in place; every row action stays reachable).
- Every duration is a token or a palette spring routed through `motionMode()`.
- Tests run in node: components are checked by reading their source, logic by unit tests.
- No code is copied from animate-ui; only the published values were used.

## Out of scope

C-03 and S-01 (pending), the server rail pill and other kept cards, the landing site, Android
native shells.

## Left to the builder

File-internal structure, exact class names inside components, and test fixtures, within the plan.
