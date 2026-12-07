# Settings card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** User Settings opens as a centred card over the dimmed app on desktop and tablet; phones unchanged.

**Architecture:** CSS and one template attribute in `SettingsModal.vue`; the O-03 grow code is untouched and now lands on a card. Source tests in a new test file, then a headless check.

**Tech Stack:** Vue 3 SFC, Vitest source-read tests, headless Edge harness.

**Spec:** `docs/superpowers/specs/2026-12-07-settings-card-design.md`

## Global Constraints

- Card: `width: min(1240px, 92vw); height: min(860px, 92vh)`, `--bg-raised`, `--edge-xl`, `--shadow-lg`.
- Dim: `--scrim` + `backdrop-filter: blur(var(--blur-pop))` (both prefixed and unprefixed, as ModalBase).
- Phone (`.sm-modal.mobile`): full screen, `--bg-raised`, no backdrop blur, no radius, no shadow.
- Server Settings (`ServerSettingsModal.vue`) is not touched.
- No hard-coded colours (the colour tests read this file).

## Review Focus

- A drag that starts inside the card (selecting text in a field) and ends on the dim must not close Settings.
- Fixed pop-ups inside Settings (colour picker) must open where they did; the overlay's backdrop-filter makes it their containing block, which is harmless only while it sits at inset 0.
- On a phone with the connection strip up, the overlay still starts below the strip and has no blur.
- The O-03 shrink must land in the gear from a centred card (origin rect math unchanged).
- Windows between 769px and 1260px wide get the stacked Profile/Appearance, not a squeezed two-column one.

---

### Task 1: The card shell

**Files:**
- Create: `src/components/modals/__tests__/settingsCard.test.ts`
- Modify: `src/components/modals/SettingsModal.vue` (template overlay line ~782; CSS `.sm-overlay`, `.sm-modal`, `.sm-nav`, `.sm-content`, `.sm-close`, the phone block ~2105, the `max-width: 1180px` block ~2239; the comment above `.sm-overlay`)

**Interfaces:** none shared.

- [ ] **Step 1: Write the failing tests** (source reads, like `overlayMotionSource.test.ts`):
  - `desktop Settings is a centred card`: `.sm-modal {` block contains `width: min(1240px, 92vw); height: min(860px, 92vh);`, `border-radius: var(--edge-xl)`, `box-shadow: var(--shadow-lg)`.
  - `the app behind dims and softens like every dialog`: `.sm-overlay {` block contains `background: var(--scrim)`, `backdrop-filter: blur(var(--blur-pop))`, `align-items: center`, `justify-content: center`.
  - `phones keep the full screen`: `.sm-overlay:has(.sm-modal.mobile)` sets `background: var(--bg-raised)` and `backdrop-filter: none`; `.sm-modal.mobile {` sets `width: 100%; height: 100%; border-radius: 0; box-shadow: none`.
  - `pressing on the dim closes, a drag out of the card does not`: the `sm-overlay` element has `@mousedown.self="requestClose"` and no `@click.self`.
  - `Profile and Appearance stack when the card is too narrow for two columns`: `@media (max-width: 1260px)` contains `.pf-stage, .ap-stage { flex-direction: column-reverse`; no `@media (max-width: 1180px)`.
  - `spacing fits a card`: `.sm-close {` has `top: 32px; right: 24px`; `.sm-content {` has `padding: 36px 84px 48px 40px`; `.sm-nav {` has `padding: 36px 12px 24px 16px`.

- [ ] **Step 2: Run** `npx vitest run src/components/modals/__tests__/settingsCard.test.ts`
  Expected: 6 failing (each on its first missing value).

- [ ] **Step 3: Implement** the values above in `SettingsModal.vue`; rewrite the "Full-bleed rather than a dimmed card" comment to the owner's 2026-12-07 ruling (Settings is a card; Server Settings stays full screen by choice).

- [ ] **Step 4: Run** the new test file, then `npx vitest run src/motion src/components/modals src/styles`
  Expected: all pass (O-03, nav and colour tests untouched).

- [ ] **Step 5: Run** the whole client suite, `npx vue-tsc --noEmit -p tsconfig.app.json` (or the repo's typecheck script) and `npm run build`.
  Expected: suite green, typecheck 0, build OK.

- [ ] **Step 6: Headless check** (harness `H:\projects\skycord-ux-review\harness`, stack from this worktree): the spec's Checks list. Screenshots to `shots/sc-*`.

- [ ] **Step 7: Commit** test, component, spec and plan on `settings-modal` (only when the owner asks).
