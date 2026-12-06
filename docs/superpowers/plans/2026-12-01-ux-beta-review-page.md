# UX beta — Phase 1: the motion review page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A published, private review page with one card per Skycord action or animation —
Current vs Proposed, replay, slow motion, knobs, and a saved verdict per card.

**Architecture:** One static HTML page outside the repo (`H:\projects\skycord-ux-review\`).
A data file lists the cards; each card renders a small stage built from the app's real tokens
and rule text. Verdicts persist through the artifact's own store so they can be read back.
Phase 2 (implementing approved cards on `ux-beta`) gets its own plan once verdicts exist.

**Tech stack:** Plain HTML/CSS/JS, the app's tokens copied verbatim from
`src/styles/tokens.css`, Lucide/Phosphor SVG inlined where an icon is needed.

**Spec:** `docs/superpowers/specs/2026-12-01-ux-beta-motion-design.md`

## Global Constraints

- "Current" uses the exact rule text and token values from `origin/main` 7129a76, with file:line.
- Every proposed duration and curve is expressed as a token (existing or a new one named on
  the card), so it survives `data-motion` and `prefers-reduced-motion`.
- Proposals that break a written DESIGN.md rule are labelled as a rule change.
- Stable card IDs: `N-` navigation, `M-` messages, `C-` composer, `O-` overlays, `K-` controls,
  `V-` voice, `S-` status. Phone-only cards carry a "phone" tag.
- No app source changes in this phase.

## Review Focus

- A card whose Current is a mock rather than the real rule → owner rules on fiction. Each card
  cites file:line, checked against `git show origin/main:<file>`.
- Slow motion must slow both columns equally, or the comparison lies.
- Replay must restart an animation cleanly mid-flight (interruptibility is part of the feel).
- Verdicts must survive a reload and be readable back, or the skill has no input.
- The page under `prefers-reduced-motion` must still show motion on demand (it's a review
  tool), and say so.

---

### Task 1: Inventory

**Files:** Create `H:\projects\skycord-ux-review\inventory.md`

- [ ] Locate controls (switches, checkboxes, sliders, tabs, segmented), `style.css` press/focus
  rules, ModalBase's transition, JS-driven motion (`.animate(`, rAF, `scrollIntoView`, lottie).
- [ ] List silent actions (click handlers with no motion feedback) beside the animated ones.
- [ ] One row per card: ID, name, current rule + file:line, proposal, rule change (y/n).

### Task 2: Page shell + first group

**Files:** Create `index.html`, `cards.js`, `review.css` in the review folder.

- [ ] Shell: group nav, card layout, global slow-mo (1× / 0.25×), replay per card.
- [ ] Verdict control per card, persisted; export of all verdicts as text.
- [ ] Build the navigation group fully.
- [ ] Verify headless / Browser pane: every replay runs, console clean.
- [ ] Publish; owner checks the format.

### Task 3: Remaining groups

- [ ] Messages, composer, overlays, controls, voice, status — same card format.
- [ ] Verify again; republish.

### Task 4: Feedback log

**Files:** Create `H:\projects\skycord-ux-review\feedback-log.md`

- [ ] Log the owner's verdicts verbatim by card ID (approved, changed, skipped).
- [ ] That log is the input to the Phase 2 plan and to the taste skill.
