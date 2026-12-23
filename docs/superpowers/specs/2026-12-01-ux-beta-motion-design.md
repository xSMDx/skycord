# UX beta: motion and interaction feel — design

Status: approved by the owner on 2026-12-01 ("Go ahead"). Branch `ux-beta`, cut from
`origin/main` at 7129a76.

## Why

The owner says the app "feels a little dry" and "needs oiling". The motion system itself is
sound: four duration steps, three curves, and tests that block layout animation and hardcoded
durations. The dryness comes from two things:

- **Everything moves the same way.** Popovers, menus, tooltips, pages and new messages are all
  the same 120 ms fade with a slight shrink. Nothing has weight or follow-through.
- **Many actions don't move at all.** Reacting, muting, switching channels, flipping a toggle
  and an unread count changing all just snap to the new state.

## What gets built

1. **A review page** (outside the repo, `H:\projects\skycord-ux-review\`, published as a
   private claude.ai page). It has one card per action or animation, grouped into navigation,
   messages, composer, pop-ups, controls, voice and status. Each card has:
   - a short stable ID (`N-01`, `M-04` …), so feedback in chat is unambiguous;
   - **Current**, rebuilt from the real CSS on `origin/main`, with file:line cited;
   - **Proposed**, side by side, with replay, slow motion, and speed and bounce knobs;
   - a verdict saved on the page: keep current / use proposed / change (with a note).
   Items that are phone-only are tagged. Where a proposal breaks a written DESIGN.md rule, the
   card says so and the owner rules on it.
2. **The approved changes on `ux-beta`**, after the review. No app source changes before that.
3. **A taste skill**, written from the logged verdicts (not from memory of the conversation).
   It runs whenever a new component or animation is built: the owner's general taste, plus a
   Skycord section that maps it to the tokens.

## Constraints

- Muscle memory is binding (PRODUCT.md): no change to where things are or what clicks do.
- Every duration and curve is a token, so the in-app Motion setting (`data-motion`) and
  `prefers-reduced-motion` keep working. A literal value escapes both.
- `durationTokens`, `noLayoutAnimation` and `noHardcodedColour` tests must keep passing.
- Long-session software: nothing that demands attention again and again.
- `persona-icons` (living icons) is unmerged and waiting on owner rulings, so it is not
  proposed again here.

## Approaches considered

- **Standalone review page rebuilt from the real CSS** (chosen). Fast to review, can be
  published and keep verdicts, and each card can show both versions at once. Risk: the rebuild
  drifts from the app. Mitigation: copy rule text and token values verbatim and cite file:line.
- **An in-app gallery route on the beta branch.** Most faithful, but it needs the dev server
  running to review, it can't keep verdicts, and building proposals in real components before
  review is wasted work on anything rejected.
- **Screen recordings of the current app.** Shows the real thing, but there's no way to show
  the proposed version or tune it.

## Left to the builder

Exact proposed values per card, the page's layout, and how the verdict store is wired.
