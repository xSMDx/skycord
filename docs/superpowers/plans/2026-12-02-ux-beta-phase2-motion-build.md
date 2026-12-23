# UX beta Phase 2 — building the approved motion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Every task that touches UI also follows the `applying-motion-taste` skill (spec table + pre-flight).

**Goal:** Ship every motion change the owner approved in the three review passes onto `ux-beta`, on an in-app spring engine, with the app's motion and performance switches still in control.

**Architecture:** A new `src/motion/` module ports the review page's engine to TypeScript: pure functions (palette, spring curves, stagger, FLIP, digits, motion mode) that the node test environment can unit-test, thin DOM adapters (JS spring, WAAPI spring, highlight, grow, glides), and a few Vue pieces. Components then adopt it card by card, wave by wave. CSS-driven springs are generated tokens, so durations stay tokens.

**Tech stack:** Vue 3 SFCs, TypeScript, Vite, Vitest (environment `node`), Web Animations API, CSS `linear()`.

**Spec:** `docs/superpowers/specs/2026-12-02-ux-beta-phase2-design.md`, which points at the card decisions (`~/.claude/skills/applying-motion-taste/references/skycord.md`), the values (`references/springs.md`, `references/recipes.md`) and the approved reference engine (`H:\projects\skycord-ux-review\engine2.js`, `cards2-*.js`, `cards3.js`; cleaned copy `assets/primitives.mjs`).

## Global Constraints

- No new runtime dependency. No code copied from animate-ui (values only).
- Every duration is a `--dur-*` token, a generated `--spring-*-dur` token, or a palette spring run through `motionMode()`. No literal times in CSS (the `durationTokens` test).
- Height/width animate only through `glideHeight` / `glideWidth`, and only in: category fold, member list, tab panels.
- `effectiveMotion` (`src/composables/usePerformance.ts:154`) and `prefers-reduced-motion` govern JS motion: full → scale 1, reduced → 0.5, off/OS-reduce → snap (fades only).
- Blur only through `blurOn()` / `[data-blur]`; Light performance level turns it off.
- Shared highlight follows mouse/trackpad only (`pointerType !== 'touch'`).
- Muscle memory: nothing changes location; every existing action stays reachable.
- Pending, do not build: **C-03** (attachment tiles), **S-01** (status label + dot). Kept as is: N-01, M-09, C-01, C-04, V-04, V-06.
- Palette names and values (from `references/springs.md`): `highlight 500/40`, `press 550/30`, `tooltip 400/29`, `toast 280/24`, `switch 300/25`, `tabs 300/30`, `grow 300/30`, `page 260/30`, `slide 200/20`, `closeUp 200/16`, `digit 200/20/0.4`, `dialog 150/25`, `badge 520/46`, `slider 400/25`, `lift 300/17`, `expressive 250/19`, `callTile 125/13`, `sheet 315/21`, `house 180/21.5`, `floatRise 490/35.5`, `viewer 490/40`, `railPress 990/50`.

## Review Focus

1. **Motion off / Light level mid-animation**: switching Motion to Off while a highlight or toast is moving must land it at its target at once, not freeze it mid-way. → Task 2 test `snaps in flight when the mode turns off`.
2. **Interrupted springs**: hovering down a list quickly or toggling a switch twice mid-glide must retarget from the current position and velocity, never jump back to the start. → Task 2 test `retargets from current position and velocity`.
3. **Live counts that jump far or shrink a digit** (9 → 10, 100 → 99, 0 → 1000): columns are added on the left and removed from the left, digits never show NaN. → Task 5 test `digitTargets handles growth and shrink`.
4. **History and own messages**: opening a channel or loading older messages must not type out; only messages arriving while the channel is open, from others, type. → Task 18 test `types only arrivals from others`.
5. **Touch and keyboard**: on a phone no hover highlight appears (tap leaves no stuck surface); keyboard focus still shows the focus ring and still moves the highlight in menus. → Task 6 test `ignores touch pointers` and Task 26 source assertion on arrow-key handling.

---

## Wave 0 — the motion layer

### Task 1: Spring palette and curves

**Files:**
- Create: `src/motion/palette.json` (the single source of palette values; the token generator in Task 3 reads it too), `src/motion/springs.ts`
- Test: `src/motion/__tests__/springs.test.ts`
- Setup (worktree has no deps): `cmd /c mklink /J node_modules ..\..\sykord\node_modules` from `H:\projects\sykord-wt\ux-beta` (remove the junction with `rmdir node_modules` before `git worktree remove`).

**Interfaces:**
- Produces: `type Spring = { stiffness: number; damping: number; mass?: number }`; `const PALETTE: Record<PaletteName, Spring>` loaded from `palette.json` (names in Global Constraints; Tasks 24 and 32 add `growBack` and `thumb`); `zeta(s: Spring): number`; `springCurve(s: Spring): { durationMs: number; points: number[]; easing: string }` (65 points, `easing` = `linear(…)`).

- [ ] **Step 1: Write the failing tests**

```ts
import { PALETTE, zeta, springCurve } from '../springs'
it('holds the approved palette', () => {
  expect(PALETTE.highlight).toEqual({ stiffness: 500, damping: 40 })
  expect(PALETTE.digit).toEqual({ stiffness: 200, damping: 20, mass: 0.4 })
  expect(Object.keys(PALETTE)).toEqual(expect.arrayContaining(['highlight','press','tooltip','toast','switch','tabs','grow','page','slide','closeUp','digit','dialog','badge','slider','lift','expressive','callTile','sheet','house','floatRise','viewer','railPress']))
})
it('starts at 0, ends at 1, overshoots only when underdamped', () => {
  for (const s of Object.values(PALETTE)) {
    const c = springCurve(s)
    expect(c.points[0]).toBe(0); expect(c.points.at(-1)).toBe(1)
    expect(Math.max(...c.points) > 1.001).toBe(zeta(s) < 0.95)
  }
})
it('settles where the review page settled', () => {
  expect(springCurve(PALETTE.highlight).durationMs).toBe(311)
  expect(springCurve(PALETTE.press).durationMs).toBe(414)
  expect(springCurve(PALETTE.badge).durationMs).toBe(311)
})
```

- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/motion/__tests__/springs.test.ts` → module not found.
- [ ] **Step 3: Implement `springs.ts`** — port `springCurve` from the skill's `assets/primitives.mjs` verbatim (analytic under/critical/over-damped, settle at envelope < 1/500, cap 3s).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(motion): spring palette and curves`.

### Task 2: Motion mode and the JS spring

**Files:**
- Create: `src/motion/mode.ts`, `src/motion/spring.ts`
- Test: `src/motion/__tests__/spring.test.ts`

**Interfaces:**
- Consumes: `Spring` (Task 1), `effectiveMotion` (`usePerformance.ts`).
- Produces: `motionModeFor(effective: 'full'|'reduced'|'off', osReduce: boolean): { timeScale: number; snap: boolean }`; `motionMode(): { timeScale; snap }` (live, reads `effectiveMotion` + `matchMedia('(prefers-reduced-motion: reduce)')`); `createSpring(spring: Spring, apply: (v: number | number[]) => void, initial: number | number[], opts?: { restDelta?: number; schedule?: (cb: (now: number) => void) => unknown; mode?: () => { timeScale: number; snap: boolean } }): { to(t): Promise<void>; jump(t): void; stop(): void; readonly value: number | number[] }`.

- [ ] **Step 1: Write the failing tests** (fake `schedule` = `cb => setTimeout(() => cb(performance.now()), 16)`)

```ts
it('maps the switches', () => {
  expect(motionModeFor('full', false)).toEqual({ timeScale: 1, snap: false })
  expect(motionModeFor('reduced', false)).toEqual({ timeScale: 0.5, snap: false })
  expect(motionModeFor('off', false).snap).toBe(true)
  expect(motionModeFor('full', true).snap).toBe(true)
})
it('settles on the target', async () => { /* press spring 0.97 → 1 */ expect(v).toBe(1) })
it('retargets from current position and velocity', async () => {
  // highlight [0,0] → [100,40], after 60ms → [20,80]; ends exactly [20,80] and never revisits [0,0]
})
it('snaps in flight when the mode turns off', async () => {
  // start to(100); flip mode to snap; next to(100) or frame lands at 100 within one tick
})
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** — `spring.ts` ports `createSpring` from `primitives.mjs` (semi-implicit Euler at ≤1/240s substeps, dt capped 50ms, divided by `timeScale`); when `snap`, `to()` jumps and resolves. `mode.ts` uses `effectiveMotion` and a `matchMedia` listener.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(motion): motion mode and velocity-keeping spring`.

### Task 3: Spring tokens and the linger band

**Files:**
- Create: `scripts/gen-spring-tokens.mjs`
- Modify: `src/styles/tokens.css:808-890` (motion block and the `data-motion` / reduced-motion blocks)
- Test: `src/motion/__tests__/springTokens.test.ts`

**Interfaces:**
- Consumes: `PALETTE`, `springCurve` (Task 1).
- Produces: CSS custom properties `--spring-<kebab-name>` (the `linear()` string) and `--spring-<kebab-name>-dur` (`<n>ms`) for every palette name (`railPress` → `--spring-rail-press`), inside `/* spring tokens:start */ … /* spring tokens:end */`; `--dur-linger: 1200ms`. Reduced block halves every `-dur` and `--dur-linger`; off / OS-reduce set them to `1ms`.

- [ ] **Step 1: Failing test** — `springTokens.test.ts` reads `tokens.css`, parses the marked block, and asserts each `--spring-<kebab-name>-dur` equals `springCurve(PALETTE[name]).durationMs` and each `--spring-<name>` equals `.easing`; asserts the reduced block contains `--spring-highlight-dur: <half>ms` and the off block `1ms`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the generator (`node scripts/gen-spring-tokens.mjs` reads `src/motion/palette.json`, computes curves with the same formula as `springs.ts`, and rewrites only between the markers) and run it. The test in Step 1 is what keeps the two formulas equal.
- [ ] **Step 4: Run** `npx vitest run src/motion src/styles` → PASS (the existing style suite must stay green).
- [ ] **Step 5: Commit** — `feat(motion): generated spring tokens and --dur-linger`.

### Task 4: Blur switch

**Files:**
- Modify: `src/composables/usePerformance.ts:24-52, 154-160` (add `blur: boolean` to `PerfSwitches`; `max: true`, `light: false`; a watcher sets `document.documentElement.dataset.blur = 'off'` when false)
- Create: `src/motion/blur.ts` (`blurOn(): boolean`)
- Modify: `src/style.css` (`:root[data-blur="off"] .blurs { filter: none !important; backdrop-filter: none !important; }` — components mark blurred elements with class `blurs` or use `blurOn()` in JS)
- Modify: `src/components/settings/PerformancePage.vue` (a "Blur effects" switch row beside Motion, copy: "Soft blur behind menus and dialogs. Off is lighter on older machines.")
- Test: `src/composables/__tests__/usePerformance.test.ts` (extend)

- [ ] **Step 1: Failing tests** — `resolve('light', {}).blur === false`, `resolve('max', {}).blur === true`, `encodeOverrides/decodeOverrides` round-trips `blur`.
- [ ] **Step 2: Run, expect FAIL.** — `npx vitest run src/composables/__tests__/usePerformance.test.ts`
- [ ] **Step 3: Implement** as listed.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(perf): a blur switch, off on Light`.

### Task 5: Pure list helpers

**Files:**
- Create: `src/motion/lists.ts`
- Test: `src/motion/__tests__/lists.test.ts`

**Interfaces:**
- Produces: `staggerDelays(n: number, gap = 33): number[]` (×√(10/n) past 10 rows); `flipDeltas(before: Rect[], after: Rect[]): { dx: number; dy: number }[]`; `digitTargets(value: number): number[]` (most-significant first, `Math.max(0, Math.round(value))`); `type Rect = { left: number; top: number; width: number; height: number }`.

- [ ] **Step 1: Failing tests**

```ts
expect(staggerDelays(5)).toEqual([0, 33, 66, 99, 132])
expect(staggerDelays(40)[1]).toBeCloseTo(33 * Math.sqrt(10 / 40))
expect(flipDeltas([{ left: 0, top: 50, width: 10, height: 10 }], [{ left: 0, top: 20, width: 10, height: 10 }])).toEqual([{ dx: 0, dy: 30 }])
it('digitTargets handles growth and shrink', () => {
  expect(digitTargets(9)).toEqual([9]); expect(digitTargets(10)).toEqual([1, 0])
  expect(digitTargets(99.6)).toEqual([1, 0, 0]); expect(digitTargets(-3)).toEqual([0])
})
```

- [ ] **Step 2–4:** fail → implement → pass (`npx vitest run src/motion/__tests__/lists.test.ts`).
- [ ] **Step 5: Commit** — `feat(motion): stagger, FLIP and digit helpers`.

### Task 6: DOM adapters and Vue pieces

**Files:**
- Create: `src/motion/dom.ts` (`springAnimate`, `growFrom`, `staggerIn`, `glideHeight`, `glideWidth`), `src/motion/useSharedHighlight.ts`, `src/components/ui/RollingNumber.vue`, `src/directives/vPress.ts`, `src/motion/index.ts` (re-exports)
- Modify: `src/main.ts` (register `v-press`)
- Test: `src/motion/__tests__/highlight.test.ts`, `src/motion/__tests__/glideAllowList.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5.
- Produces:
  - `springAnimate(el: Element, keyframes: Keyframe[], spring: Spring, opts?: KeyframeAnimationOptions): Animation` (duration × `timeScale`; snap → 1ms, transforms stripped).
  - `growFrom(el: HTMLElement, trigger: Element | DOMRect, opts?: { spring?: Spring; reverse?: boolean; fromRadius?: string; toRadius?: string }): Animation` (falls back to a 150ms fade if the trigger rect is off screen).
  - `staggerIn(rows: Element[], opts?: { x?: number; blur?: number; duration?: number; delay?: number }): Animation[]` (300ms `cubic-bezier(.215,.61,.355,1)`, blur dropped when `!blurOn()`).
  - `glideHeight(el: HTMLElement, from: number, to: number, opts: { duration: 350 | 450; easing: string }): Animation` and `glideWidth(el, from, to, opts)`; release the fixed size after an opening glide.
  - `nextHighlightAction(state: { shown: boolean }, ev: { type: 'enter' | 'leave'; pointerType: string }): 'jump-fade-in' | 'spring' | 'schedule-fade-out' | 'ignore'` (pure; `useSharedHighlight` is built on it).
  - `useSharedHighlight(group: Ref<HTMLElement | null>, itemSelector: string, opts?: { spring?: Spring; exitDelay?: number; hover?: boolean }): { to(el: Element): void; leave(): void; el: Ref<HTMLElement | null> }` (exitDelay 200, fade 200ms ease, ignores `pointerType === 'touch'`).
  - `<RollingNumber :value="number" :spring?="Spring" />` (one 0–9 column per digit via `digitTargets`, `aria-label` = value, tabular-nums).
  - `v-press="0.94"` directive: instant `scale(depth)` on pointerdown, spring back on `PALETTE.press`; no-op on `:disabled` / `aria-disabled`.
- [ ] **Step 1: Failing tests**
  - `highlight.test.ts` (logic split out as `nextHighlightAction(state, event)`): `ignores touch pointers`, `first item jumps and fades in`, `leaving waits exitDelay then fades`.
  - `glideAllowList.test.ts`: walks `src/**/*.vue|ts`; files importing `glideHeight`/`glideWidth` ⊆ `['views/ChatApp.vue', 'components/ui/AnimatedTabs.vue']`, each import line preceded within 3 lines by a comment containing `layout glide:`.
- [ ] **Step 2–4:** fail → implement → pass (`npx vitest run src/motion`).
- [ ] **Step 5: Run** `npx vue-tsc --noEmit -p tsconfig.json` → no errors.
- [ ] **Step 6: Commit** — `feat(motion): DOM adapters, shared highlight, RollingNumber, v-press`.

### Task 7: DESIGN.md motion section

**Files:**
- Modify: `DESIGN.md` → "Motion" and "Interaction states" sections; `src/styles/__tests__/noLayoutAnimation.test.ts:6-14` (doc comment names the glide allow-list)

- [ ] **Step 1:** Rewrite Motion to the approved taste: palette table (the 22 names), blur rule + switch, shared surfaces, press = instant down / spring up, frequency caps (badge flat, keyboard surfaces fade-only, channel switch instant), the named exceptions (layout glides in 3 sites, speaking ring leaves slower than it arrives). Keep the reduced-motion and spinner rules.
- [ ] **Step 2:** `npx vitest run src/styles` → PASS.
- [ ] **Step 3: Commit** — `docs(design): motion section follows the approved review`.

**Wave 0 gate:** `npx vitest run src/motion src/styles src/composables` green, `npx vue-tsc --noEmit -p tsconfig.json` clean, `npx vite build` succeeds.

---

## Wave 1 — navigation (`src/views/ChatApp.vue` unless stated)

Each task below: (1) write a source test in `src/motion/__tests__/navMotionSource.test.ts` under `describe('<card id>')` with the listed assertions, (2) run it and see it fail, (3) implement, (4) run `npx vitest run src/motion src/styles` green, (5) commit `feat(nav): <card>`.

### Task 8: N-02 / N-03 server icon hover and press
- Modify: `ChatApp.vue:6434-6438` (`.ri-icon`, `.ri:hover .ri-icon`, `.ri:active .ri-icon`).
- Assert: no `scale(1.05)` in `.ri:hover .ri-icon`; `border-radius var(--dur-2)` in `.ri-icon` transition; the `:active` rule comes **after** the `:hover` rule and sets `transition: … transform 0s`; `.ri-icon` transform uses `var(--spring-rail-press-dur) var(--spring-rail-press)`; `.ri.active` glow transitions on `var(--dur-3)`.

### Task 9: N-04 unread badge
- Create: `src/components/ui/UnreadBadge.vue` (`<UnreadBadge :count="n" />`: round 18px, pill from two digits; `rgba(237,66,69,.82)` + `backdrop-filter: blur(6px) saturate(1.4)` (class `blurs`); 2px ring `var(--bg-floor)` via box-shadow (prop `ring` for other surfaces); white digits `-webkit-text-stroke: .35px rgba(0,0,0,.55)`; `RollingNumber`; pop in `scale(.5)→1` on `PALETTE.badge`; out `scale(.5)` + fade 140ms `var(--ease-in)`).
- Modify: `ChatApp.vue:5303` (rail), `.ch-unread` usage (channel rows), DM row badge — all render `UnreadBadge`.
- Assert: `ChatApp.vue` has no `class="ri-badge"` / `class="ch-unread"` markup left; imports `UnreadBadge`; badge colour uses a token (add `--badge-bg: rgba(237,66,69,.82)` to tokens.css; `noHardcodedColour` stays green).

### Task 10: N-05 selected channel without outline
- Modify: `ChatApp.vue:6764` (`.ch-item.active`), `:6564` (`.dm-item.active`).
- Assert: neither rule contains `outline`; `.ch-item.active` background is `var(--active-bg)` (if the owner finds it too faint later, a stronger fill token is the fix, not the line).

### Task 11: N-06 category fold
- Modify: `ChatApp.vue:6683-6688` (`.ch-fold` CSS) and the fold toggle handler (`rowFolded` / group toggle).
- Implement: on toggle, `glideHeight(el, from, to, { duration: 350, easing: 'cubic-bezier(.215,.61,.355,1)' })` with a `// layout glide: category fold (owner-approved N-06)` comment; content fades through `blur(2px)` when `blurOn()`; chevron unchanged.
- Assert: import present with the comment; `.ch-fold` CSS no longer uses `height 0s` snaps.

### Task 12: N-07 member list drawer
- Modify: `ChatApp.vue:7384-7385` and the member-list toggle.
- Implement: panel `translateX(100%) → 0` + shadow `0 → var(--shadow-drawer)`, 400ms `cubic-bezier(.34,1.2,.64,1)`; exit 160ms `cubic-bezier(.4,0,1,1)`; chat column `glideWidth` with the same curve (`// layout glide: member list (owner-approved N-07)`).
- Assert: those curves present (add tokens `--ease-drawer` / `--ease-drawer-exit`, `--dur-drawer: 400ms`, `--dur-drawer-exit: 160ms` to tokens.css with the reduced/off scaling); `width 0s` snaps removed.

### Task 13: N-08 voice occupants as an avatar group
- Create: `src/components/voice/VoiceAvatarGroup.vue` (props: occupants `{ id, name, avatar, avatarCrop, speaking, muted, deafened }[]`; emits `open-profile(event, occupant)`, `context(event, occupant)`; faces overlap 8px; newcomer slides `x -14px → 0` on `PALETTE.slide`; hover lifts −30% on `PALETTE.lift`; one name tooltip glides on `PALETTE.tooltip`, 25px above; leaving fades 140ms; speaking ring as today).
- Modify: `ChatApp.vue:5643-5650` (replace the `vc-occ` rows under each voice channel with `VoiceAvatarGroup`, keeping click → `openProfilePopout` and right-click → `openVoiceOccupantMenu`).
- **Open question for the owner (do not guess silently):** the rows show mute/deafen per person; the group has no room for names. *(my pick)*: a 10px corner glyph on the face (mic-off / headphones-off) and the state in the tooltip text. Ask before merging the wave.
- Assert: `VoiceAvatarGroup` imported and used inside the voice channel loop; `@open-profile` and `@context` wired; no `class="vc-occ"` left.

### Task 14: N-09 settings navigation and pages
- Modify: `src/components/modals/SettingsModal.vue:1689-1765` (nav), `src/components/modals/ServerSettingsModal.vue:176, 278-281`.
- Implement: `useSharedHighlight(nav, '.sm-nav-item', { hover: false })` moved on click (selection variant); page swap = old page `opacity 0 + blur(5px)` 150ms `cubic-bezier(0,0,.58,1)` (taken out of flow), new page `x ±12px` (direction of travel) + blur → clear 300ms `cubic-bezier(.25,.1,.35,1)`; no `mode="out-in"`.
- Assert: neither modal has `mode="out-in"` on the page transition; both import `useSharedHighlight`.

### Task 15: N-10 phone drill-in push
- Modify: `SettingsModal.vue:2055-2072` (mobile panes).
- Implement: forward = list `0 → -100%`, page `100% → 0` on `var(--spring-page-dur) var(--spring-page)`; back = reverse, 240ms `var(--ease-out)`.
- Assert: `translate3d(-28%` gone; `--spring-page` used.

**Wave 1 gate:** source + style suites green, typecheck, build; then a browser pass on the dev stack (see Wave 8 Task 41) over rail, channels, fold, members, voice list, settings; owner answers the Task 13 question.

---

## Wave 2 — messages

Source tests go in `src/motion/__tests__/messageMotionSource.test.ts`; commit `feat(messages): <card>`.

### Task 16: M-02 shared hover with a riding action bar
- Modify: `src/components/chat/MessageList.vue` (group container), `src/components/chat/MessageItem.vue:238, 265-293, 379-393`.
- Implement: one `useSharedHighlight(listInner, '.msg')` in `MessageList` (tint surface `var(--hover)`, radius 0); the message action bar renders once inside the highlight (`MessageList` owns it; actions call into the hovered message by id); per-row `.msg:hover` background removed for fine pointers; keyboard focus (`:focus-within`) still shows the bar on the focused row; touch keeps the long-press sheet.
- Assert: `MessageItem.vue` has no `.msg:hover{background` rule inside the `(hover: hover)` block; `MessageList.vue` imports `useSharedHighlight`; `:focus-within .msg-actions` rule still present.

### Task 17: M-03 reactions
- Modify: `MessageItem.vue:356-366` and the reaction pill markup.
- Implement: count via `RollingNumber`; new pill `scale(.6)→1` + fade on `PALETTE.lift` (300/17); own click hops the emoji (keyframes `scale(1.3) translateY(-2px)` at 35%, `var(--spring-house-dur) var(--spring-house)`); press instant via `v-press="0.96"`; `border-color` joins the transition.
- Assert: `.rp:active` no longer relies on an eased transform; `RollingNumber` used in the pill; `.rp` transition lists `border-color`.

### Task 18: M-01 incoming messages type out
- Create: `src/motion/typing.ts` (`typeSchedule(text: string, msPerChar = 100): number[]` → cumulative delays; `shouldType(msg, { settledIds, myId, channelVisible }): boolean`)
- Modify: `MessageList.vue:52-59, 265` (use `settledIds`), message text rendering (a `TypeOut` wrapper with a 1px cursor blinking 1s once done; full text in the DOM for screen readers via `aria-label`, typed span `aria-hidden`).
- Test: `src/motion/__tests__/typing.test.ts` — `typeSchedule('abc')` → `[100, 200, 300]`; `it('types only arrivals from others')`: own message → false; id in `settledIds` → false; channel hidden (`document.hidden` or another channel) → false; new message from someone else while visible → true; reduced/off motion → false.
- Commit — `feat(messages): new messages type themselves out`.

### Task 19: M-04, M-05, M-06, M-07 (pass-1 approvals)
- Modify: `MessageList.vue:299, 349-351` (jump: enter `translateY(20px)` → 0 on `var(--spring-float-rise-dur) var(--spring-float-rise)`, opacity `var(--dur-2)`; leave `translateY(8px)` + fade `var(--dur-exit) var(--ease-in)`).
- Modify: `ChatApp.vue:7499-7502` (flash: `animation: msg-flash var(--dur-linger) var(--ease-out)`, keyframes hold the tint + 2px accent edge for 0–30%); remove the `:global(.msg-flash)` entry from `durationTokens.test.ts` ALLOWED.
- Modify: `MessageInput.vue:548, 697-699` (reply strip: wrapper clips; `translateY(100%) → 0` on `var(--dur-3) var(--ease-out)`, exit `var(--dur-exit) var(--ease-in)`, no fade).
- Modify: `src/components/chat/TypingIndicator.vue:7, 40-53` (dots `translateY(-3px)` wave, opacity .35↔.95, `var(--ease-inout)`, 1.4s loop; `<Transition>` fade in `var(--dur-2)` / out `var(--dur-exit)`).
- Assert each change by reading the files; the ALLOWED list no longer mentions `msg-flash`.

### Task 20: M-08 deleting a message
- Modify: `MessageList.vue:265, 387-390` (`TransitionGroup` gains a leave + JS move).
- Implement: leave = `scale(.92)` + `blur(4px)` + fade, 160ms `var(--ease-in)`; neighbours FLIP via `flipDeltas` + `springAnimate(…, PALETTE.closeUp)`. History loads keep `.msg-no-anim`. More than one deletion within 300ms → neighbours use `PALETTE.highlight` (no bob) *(my pick, from the card's own caveat)*.
- Assert: leave classes exist; `closeUp` referenced; `.msg-no-anim` kept.

### Task 21: M-10 image grows from its thumbnail
- Modify: `src/components/chat/MediaViewer.vue:69` (+ its opener passes the thumbnail element/rect).
- Implement: `growFrom(stage, thumbRect, { spring: PALETTE.viewer, fromRadius: '8px', toRadius: '6px' })`; close reverses into the thumbnail on `PALETTE.grow`; thumbnail hidden while open; off-screen thumbnail → today's fade.
- Assert: `MediaViewer` accepts an origin rect prop and imports `growFrom`.

**Wave 2 gate:** suites + typecheck + build; browser pass over hover, reactions, a live message arriving from a second account, delete, jump, reply, image open.

---

## Wave 3 — composer

### Task 22: C-02 send button
- Modify: `src/components/chat/MessageInput.vue:776-787`.
- Implement: `v-press="0.85"`; remove `scale(1.06) rotate(8deg)` hover; colour change unchanged.
- Assert (in `src/motion/__tests__/composerMotionSource.test.ts`): no `rotate(8deg)`; `v-press` on the send button. Commit `feat(composer): send button press`.

*(C-03 attachments: pending pass 3 — not in this plan.)*

---

## Wave 4 — pop-ups

Source tests in `src/motion/__tests__/overlayMotionSource.test.ts`; commit `feat(overlays): <card>`.

### Task 23: O-01 / O-02 ModalBase motion variants
- Modify: `src/components/modals/ModalBase.vue:166-236` (+ `:duration`), `QuickSwitcherModal.vue:62`, and delete the dead keyframes in `QuickSwitcherModal.vue:156-157`, `ReactionPickerModal.vue:122-123`, `ReplyTreeModal.vue:217-218`.
- Implement: prop `motion?: 'dialog' | 'fade'` (default `'dialog'`). Dialog: backdrop tint + `backdrop-filter: blur(0 → 4px)` (class `blurs`) 400ms `cubic-bezier(.215,.61,.355,1)`; panel from `perspective(500px) rotateX(-20deg) rotateY(0deg) scale(.8)` + `blur(4px)` + opacity 0 → upright on `PALETTE.dialog`, opacity/blur 400ms; exit to the start pose 200ms `cubic-bezier(.33,.17,.67,.5)`. Fade: opacity + `blur(4px)` only, 400ms in / 200ms out, no transform. Phone sheet path unchanged here (Task 29).
- Assert: `QuickSwitcherModal` passes `motion="fade"`; ModalBase contains both variants; the three dead keyframes are gone.

### Task 24: O-03 settings grows out of the gear
- Modify: `ChatApp.vue:1638` (`openSettings` records the trigger element rect), `SettingsModal.vue:712` (accepts `originRect?: DOMRect`).
- Implement: `growFrom(panel, originRect, { spring: PALETTE.grow, fromRadius: '50%', toRadius: 'var(--edge-xl)' })`; rows `staggerIn` after 160ms; close reverses on `{ stiffness: 400, damping: 40 }` *(approved on the card, add it to the palette as `growBack`)*; no origin (shortcut, deep link) → today's `sm` transition.
- Assert: `SettingsModal` has the `originRect` prop and imports `growFrom`; `growBack` is in `palette.json` and the regenerated tokens.

### Task 25: O-05 profile card grows from its corner
- Modify: `src/components/profile/ProfilePopout.vue:232, 354-372`.
- Implement: enter `scale(.94)` → 1 + fade from the corner nearest the click (`useClickOrigin`), on `PALETTE.expressive` (the pass-1 ×2 / bounce .4 tuning, already converted). Exit `var(--dur-exit) var(--ease-in)`.
- Assert: `pp-in` keyframes gone; `expressive` referenced; transform-origin set from the click.

### Task 26: O-04 menus, popovers, flyouts
- Modify: `src/components/ui/ContextMenu.vue:269-285, 360-370, 420-429, 496-499`, `src/components/ui/AnchoredPanel.vue:124, 157-166`, `src/components/voice/CallFlyout.vue:100, 132-149`.
- Implement: open `scale(.9)→1` + fade 220ms `cubic-bezier(.215,.61,.355,1)` from the existing origin; rows `staggerIn` (33ms, x 8px, blur 4px); `useSharedHighlight(panel, '[role=menuitem]')` (accent surface, moves on arrow keys too: call `to()` from the existing keyboard handler); checkable items draw the check (stroke-dashoffset 300ms ease-out) and hold 250ms before closing; close = reverse of open; phone sheet path unchanged.
- Assert: `cm-pop` keyframes removed; `useSharedHighlight` and `staggerIn` imported in ContextMenu; the arrow-key handler calls the highlight; AnchoredPanel and CallFlyout enter at `scale(.9)` 220ms.

### Task 27: O-06 tooltips
- Modify: `src/components/ui/TooltipLayer.vue:62, 105-112` (keep `useTooltip.ts` warm logic).
- Implement: first tip `scale(.7)→1` + fade from the trigger on `--spring-tooltip(-dur)`; warm swaps show at once without the entrance; exit = reverse on the same spring.
- Assert: `.tip-enter-from` uses `scale(.7)`; `--spring-tooltip` used; `OPEN_DELAY` unchanged.

### Task 28: O-07 toast stack
- Create: `src/composables/useToasts.ts` (`pushToast(text: string, opts?: { tone?: 'info'|'success'|'warn'; sticky?: boolean; actions?: { label: string; run: () => void }[] }): string`, `dismissToast(id)`, `toasts: Ref<Toast[]>` max 3, newest first, non-sticky auto-dismiss 3500ms), `src/components/ui/ToastStack.vue`.
- Modify: `ChatApp.vue:549-554` (`showToast` → `pushToast`), `:5099-5110` (toast + update notice → `ToastStack`; the update notice becomes a sticky toast with its two actions), CSS `:6615-6617` removed.
- Implement: enter `y +100% → 0`, `scale(.96)→1`, `blur(4px)→0` on `PALETTE.toast`; stack −.05 scale per step (min .9), 12px peek, content behind fades; hover/focus unfolds with a 12px gap, 30ms apart; swipe down/right past 40px dismisses; exit 200ms `cubic-bezier(.33,.17,.67,.5)`.
- Test: `src/composables/__tests__/useToasts.test.ts` — keeps at most 3, newest first; sticky never auto-dismisses; dismiss removes by id; a fourth push drops the oldest non-sticky.

### Task 29: O-08 phone sheet release
- Modify: `ModalBase.vue:271` (`transition: transform var(--spring-sheet-dur) var(--spring-sheet)`), `ContextMenu.vue` `.cm.sheet` likewise; remove both entries from `durationTokens.test.ts` ALLOWED.
- Assert: no `.26s` in ModalBase; ALLOWED no longer lists `.modal.sheet` / `.cm.sheet`.

**Wave 4 gate:** suites + typecheck + build; browser pass over a dialog, quick switcher (Ctrl+K), settings from the gear, a context menu with keyboard, profile card, tooltips, three toasts + update notice, a phone sheet at 375px.

---

## Wave 5 — controls

Source tests in `src/motion/__tests__/controlMotionSource.test.ts`; commit `feat(controls): <card>`.

### Task 30: K-01 press styles
- Modify: `src/style.css:61-85` (veil stays); apply `v-press` to icon buttons (`.up-btn`, call bar buttons, header icon buttons: `v-press="0.94"`), toggles (`.pm-tri-btn`: `0.94`); text buttons keep the veil only.
- Create: `src/directives/vBurst.ts` (6 particles, 30px, 0.8s ease-out, 50ms apart, 4px, `currentColor`; off when `snap`) used on the reaction "add" confirm *(my pick)*; `src/components/ui/LiquidButton.vue` (3px line slides in 300ms then rises 300ms; drains in reverse; press `v-press="0.97"`) used for the primary button in `CreateServerModal.vue` and the auth submit in `AuthPage.vue` *(my pick: "one main action per screen")*.
- Assert: `.up-btn:active` scale rules removed in favour of `v-press`; `LiquidButton` used in those two places; ask the owner to confirm the two placements at the gate.

### Task 31: K-02 switches
- Create: `src/components/ui/ToggleSwitch.vue` (`v-model:boolean`, `label`; 42×24 track, 18px knob; press stretches the knob to 21.4px toward the middle (real width, far edge fixed); glide + shrink on `PALETTE.switch`; track colour at once; Space/Enter press + release).
- Modify every `role="switch"` site: `SettingsModal.vue` (6), `settings/NotificationsPage.vue` (10), `settings/server/RolesPage.vue` (3), `settings/PerformancePage.vue` (3 + Task 4's), `settings/PermissionsTab.vue` (2), `voice/VoiceVideoSettings.vue` (1), `voice/phone/PhonePersonSheet.vue` (1).
- Assert: the only `role="switch"` in `src/**/*.vue` is in `ToggleSwitch.vue`; `.ap-toggle` CSS removed.

### Task 32: K-03 sliders
- Create: `src/components/ui/SpringSlider.vue` (`v-model:number`, `min`, `max`, `step`, `label`, `format?: (v) => string`; native `input[type=range]` kept underneath for keyboard and a11y; visual thumb scales 1.12 on hover / 1.3 on grab on `{ stiffness: 500, damping: 26 }` *(add as `thumb` to the palette)*; fill + thumb follow on `PALETTE.slider`; value bubble rises 8px with `RollingNumber`, tucks away on release).
- Modify the settings sliders: `SettingsModal.vue` (5 `.ap-slider`), `modals/EditChannelModal.vue` (2), `voice/VoiceVideoSettings.vue` (3), `voice/MicFlyout.vue` (2), `voice/MusicFlyout.vue` (1), `voice/phone/PhonePersonSheet.vue` (1), `voice/phone/PhoneMusicSheet.vue` (1), `ui/ContextMenu.vue` (1 volume), `modals/EditImageModal.vue` (1), `music/MusicModal.vue` (3, including `.mm-seek`).
- Assert: no `type="range"` left outside `SpringSlider.vue`; `thumb` in `palette.json` and the regenerated tokens.

### Task 33: K-04 tabs
- Create: `src/components/ui/AnimatedTabs.vue` (`tabs: { id, label, disabled? }[]`, `v-model:string`, slot per tab; pill indicator on `PALETTE.tabs`; old panel blur 5px out 150ms; new panel `x ±12px` + blur → clear 300ms after it; height `glideHeight` 450ms `cubic-bezier(.4,0,.1,1)` with `// layout glide: tab panels (owner-approved K-04)`; roles `tablist`/`tab`/`tabpanel`, arrow keys).
- Modify: `chat/ConversationDetails.vue:182, 323-343`, `profile/UserProfileModal.vue:195`.
- Assert: both use `AnimatedTabs`; the per-tab `::after` underline is gone.

**Wave 5 gate:** suites + typecheck + build; browser pass over every switch and slider page in Settings, music seek, conversation details tabs, profile tabs; keyboard-only pass on one switch, one slider, one tab list.

---

## Wave 6 — voice

Source tests in `src/motion/__tests__/voiceMotionSource.test.ts`; commit `feat(voice): <card>`.

### Task 34: V-01 mute and deafen
- Modify: `ChatApp.vue:5425-5438, 6525, 6847-6850` (user panel; both copies), `voice/CallBar.vue` mic/camera buttons.
- Implement: one icon with a `.slash` path (`stroke-dasharray`/`-dashoffset` 26), draws in `var(--dur-2) var(--ease-out)`, erases `var(--dur-exit) var(--ease-in)`; `v-press="0.94"` with release on `PALETTE.expressive`.
- Assert: no `<MicOff v-if` / `<Mic v-else` pair left in ChatApp; `.slash` styles present.

### Task 35: V-02 speaking ring
- Modify: `voice/CallStage.vue:372-379` (`.s-av`), `ChatApp.vue:6558` (`.sb-hvoice-av.speaking`), `ui/Avatar.vue:121` (ring gets a transition).
- Implement: on = `box-shadow var(--dur-1) var(--ease-out)`; off = `box-shadow var(--dur-3) var(--ease-out) var(--dur-2)` (×1.05 tempo approved: token values as is).
- Assert: both selectors carry the asymmetric transitions; DESIGN.md exception (Task 7) mentions the speaking ring.

### Task 36: V-03 voice connected panel
- Modify: `voice/VoiceConnectedPanel.vue:266-295`.
- Implement: bars `animation: vcp-bar var(--spring-expressive-dur) var(--spring-expressive) backwards`; stagger offsets unchanged (already ALLOWED).
- Assert: no `cubic-bezier(.34,1.56,.64,1)` in the file. (IncomingCallModal keeps its literal: V-04 was kept.)

### Task 37: V-05 call tiles
- Modify: `voice/CallStage.vue:252` (+ grid/video tiles).
- Implement: `TransitionGroup`; enter `scale(.8)` + fade on `PALETTE.callTile`; leave `scale(.9)` + fade `var(--dur-exit)`; the others FLIP on `PALETTE.grow`; video keeps playing inside the moving frame.
- Assert: `TransitionGroup` around tiles; `callTile` referenced.

**Wave 6 gate:** suites + typecheck + build; two-account call (the headless voice end-to-end script from PR #28, `scripts/voice-drops.e2e.mjs`, drives two browsers) for join/leave tiles, speaking ring, mute/deafen.

---

## Wave 7 — status and theme

### Task 38: S-02 theme change cross-fade
- Modify: `src/composables/useAppearance.ts:226-232`.
- Implement: `applyAppearance` wraps the attribute change in `document.startViewTransition` when available, motion mode is full or reduced, and the change came from a user action (not boot); `::view-transition-old(root), ::view-transition-new(root) { animation-duration: var(--dur-3); animation-timing-function: var(--ease-inout); }` in `style.css`.
- Test: extend `useAppearance.test.ts` — boot apply does not call `startViewTransition`; a user change does when present; absent API → plain apply.
- Commit `feat(appearance): theme changes cross-fade`.

### Task 39: S-03 one spinner
- Modify: `src/style.css` (one `@keyframes spin`, `.spin { animation: spin .8s linear infinite }`), remove the copies in `MessageInput.vue`, `MessageList.vue`, `EmojiPickerModal.vue`, `QuickSwitcherModal.vue`, `ReplyTreeModal.vue`, `AddFriendModal.vue`, `legal/LegalDocumentView.vue`, `ui/ConnectionBanner.vue`, `music/MusicModal.vue`, `music/UploadList.vue`, `voice/phone/PhoneStage.vue`, `views/AuthPage.vue`, `views/ChatApp.vue` — each uses the global class.
- Assert (`src/styles/__tests__/oneSpinner.test.ts`): exactly one `@keyframes` whose body is a single `rotate(360deg)` across `src`; reduced-motion spinner exception in `tokens.css` still lists `.spin`.
- Commit `refactor(styles): one spinner keyframe`.

*(S-01 status change: pending pass 3 — not in this plan.)*

---

## Wave 8 — finish

### Task 40: Whole-branch checks
- [ ] `npx vitest run src` with the CI env vars from `.github/workflows/ci.yml` for any server-touching file (the full suite takes about 20 minutes; known non-regressions: the music live test and music typecheck in worktrees, and the flaky `voiceMemberState` test).
- [ ] `npm run typecheck` (music typecheck failure is a known non-regression in worktrees).
- [ ] `npx vite build`.

### Task 41: Browser pass on the dev stack
- [ ] Start Mongo (Docker — ask the owner before starting Docker Desktop; check free space on C: first), API (`skycord-api`), client on 4173 (`skycord-dev` in `H:\projects\.claude\launch.json`, pointed at this worktree).
- [ ] Walk every changed card in the Browser pane at 1× and with Motion = Reduced and Off; Light performance level (blur off); 375px phone width; keyboard-only for menus, tabs, switches, sliders.
- [ ] Assert end states with the JS tools (highlight rect = target row, digits read the count, toasts ≤ 3) — the pane pauses frames when hidden, so use the rAF shim from the review page tests if needed.
- [ ] Screenshot set for the owner.

### Task 42: PR
- [ ] Push `ux-beta` (upstream: a new remote branch, never `main`), open a PR titled "UX beta: the approved motion", body = cards shipped by wave, the open questions (Task 13 glyphs, Task 30 placements), the pending cards (C-03, S-01), and the test record.

---

## Open questions for the owner (asked at the wave gates)

1. **N-08**: how the avatar group shows a person's mute/deafen (*my pick*: corner glyph + tooltip text).
2. **K-01**: which screens get the liquid button (*my pick*: Create Server, sign-in) and where the particle burst goes (*my pick*: adding a reaction).
3. **M-08**: no bob when several messages are deleted at once (*my pick*).
