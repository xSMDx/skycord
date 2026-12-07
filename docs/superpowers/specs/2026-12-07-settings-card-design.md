# Settings is a card again

The owner, 2026-12-07, after v0.23.0: "make setting a modal again so it suits this ui better".
User Settings has filled the screen since 2026-09-02 (44eee68). Before that it was a card,
`min(1100px, 96vw) × min(800px, 92vh)`, over a 75% scrim.

## What the owner chose (2026-12-07)

- **Only user Settings.** Server Settings keeps filling the screen.
- **The roomy card:** up to 1240×860, never more than 92% of the window.
- Phones keep the full-screen Settings they have now (proposed, not objected to).

## Approaches

- **Restore the old card (1100×800).** Rejected by the owner: Profile and Appearance were rebuilt
  in September for the full width, and in an 1100px card they would always stack.
- **The roomy card (1240×860, 92%).** Chosen. On a 1080p screen the page area is 972px, so Profile
  and Appearance keep controls and live preview side by side.
- **A card with container queries on the page area.** Not used: `container-type` on a box that
  holds fixed pop-ups risks re-anchoring them, and the card's width is a known formula, so a media
  query on the window gives the same answer.

## Design

- **Desktop and tablet** (`!isMobile`): the overlay is the same dim as every dialog
  (`--scrim` plus a `--blur-pop` backdrop blur, owner-approved O-01; Blur off removes it), with
  the card centred on it. Card: `min(1240px, 92vw) × min(860px, 92vh)`, `--bg-raised`,
  `--edge-xl` corners, `--shadow-lg`.
- **Phone:** unchanged. Full screen on `--bg-raised`, no backdrop blur, no corners.
- **Closing:** pressing on the dim closes it (`mousedown.self`, as ModalBase does, so a drag that
  starts inside the card and ends on the dim does not). The ESC button and the Esc key are unchanged.
- **Spacing inside the card** (my pick, closer to the pre-September card):
  - nav: 268px wide as now, padding `36px 12px 24px 16px`;
  - page: padding `36px 84px 48px 40px` (the right gutter fits the close button);
  - close button: `top: 32px; right: 24px`, so its circle lines up with the page title.
- **Profile and Appearance:** they stack (preview on top) below 768px of page content, as today.
  That width was reached at a 1180px window when Settings filled the screen. In the card it is
  reached at a 1261px window, so the breakpoint moves from `max-width: 1180px` to
  `max-width: 1260px`.
  (Card width `min(1240, 0.92·vw)` minus nav 268, page padding 40 + 84, must be at least 768.)
- Server Settings and every page's own content are untouched.

## Motion

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Card | open from the gear | grows out of the gear's rect into the centred card, corners 50% → 12px | `grow` (O-03), unchanged | — | as today (lands at once) |
| Card | close with a gear | shrinks back into the gear | `growBack` 400/40 (O-03), unchanged | — | as today |
| Card | open/close without a gear | opacity 0 → 1, scale .96 → 1, and back | `--dur-3` / `--dur-exit`, unchanged | — | 1ms tokens |
| Dim + backdrop blur | open / close | opacity 0 → 1 / 1 → 0 with the overlay | 240ms in, 200ms out with a gear (unchanged), `--dur-3` / `--dur-exit` without | `--blur-pop` 4px behind, off with Blur | 1ms tokens |
| Nav rows and page | after the card lands | unfold 33ms apart | `staggerIn` delay 160, unchanged | 4px, unchanged | as today |
| Phone | — | unchanged | — | — | — |

**Taste vs project:** none new. The dim fades on the overlay's existing 240/200ms timing rather
than O-01's 400/200ms, because the same fade carries the card while it grows (my pick; say if the
dim should lag the card instead).

## Checked

- Source tests for the shell, the dim, the phone, the close-on-press, the breakpoint and the
  spacing (`settingsCard.test.ts`).
- Headless Edge on a local stack:
  - card size at 1920×1080 (1240×860), 1366×768 (1240×707), 1280×720 (1178×662) and
    1200×800 (1104×736);
  - Profile and Appearance side by side at the first three sizes, stacked at 1200;
  - growing out of the gear (mid-growth caught at 35×33 by the gear), landing at 12px corners;
  - the ESC button shrinking it back;
  - pressing on the dim closes it, a drag from the page out onto the dim does not, the Esc key
    closes it;
  - Blur off keeps the dim and drops the blur (`blur(0px)`);
  - reduced motion lands at once;
  - the phone is still 390×844 with no corners, no shadow and no blur;
  - no console errors and no failed requests.
- Not exercised live: Server Settings (the file is untouched; the headless run could not reach
  its menu). No Settings pop-up sits inside the overlay as a fixed element (the banner picker
  is teleported), so the overlay's backdrop-filter re-anchors nothing.
