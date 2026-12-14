# Voice channels: the list is back, and each channel collapses to faces

The owner, 2026-12-07, after v0.23.0: "the people in vc like the old times but each voice can be
collapsed to this version". "This version" is the avatar group v0.23.0 shipped (N-08).

## What changes

- Under each voice channel, the people in it are rows again, as in v0.22.1: avatar with the
  speaking ring, name, a deafened or muted icon (the stronger one only), and LIVE when they share
  their screen. Clicking a row opens the profile; right-clicking opens the moderation menu.
- A chevron on the channel row folds that channel's list away and shows the faces on the row
  instead (the v0.23.0 avatar group, with LIVE once for the room). The same chevron opens it again.
- The owner chose (2026-12-07):
  - **Chevron on the row.** Only when someone is in the channel. It shows on hover or focus, like
    the "…" button, and is always shown on a phone, where "…" is hidden.
  - **Remembered per channel on this device.** Stored like collapsed categories
    (`sykord_collapsed_voice`, keyed by channel id), cleared at sign-out, and dropped when the
    channel is deleted.
- Default for every channel: the list.
- "Invite to Voice" stays under the channel you are in, collapsed or not. With the list open there
  is now a 6px gap between the last person and it (v0.22.1 had none there).
- The people already in a channel are drawn, not slid in, on page load or a server switch; only
  later arrivals slide.
- Phone: person rows are 44px. The chevron keeps its 18px glyph, so an occupied row is no taller
  than an empty one, and its tap area is 40×40 (DESIGN.md: anything tappable is at least 40px).

## Motion

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Person row | joins | x −14px, opacity 0 → in place | `slide` 200/20 (rows joining; the N-08 join) | none | lands at once |
| Person row | leaves | opacity 1 → 0, then removed | 140ms `cubic-bezier(.4,0,1,1)` (the N-08 leave) | none | instant |
| People list | collapse | height → 0, rows fade into blur | category fold (N-06): `v-fold`, 350ms content curve | 2px, off with Blur | snaps |
| People list | expand | height 0 → rows, rows out of blur | same | 2px, off with Blur | snaps |
| Faces + LIVE on the row | collapse | x −14px, opacity 0 → in place | `slide` 200/20 | none | lands at once |
| Faces + LIVE on the row | expand | opacity 1 → 0 | 140ms `cubic-bezier(.4,0,1,1)` | none | instant |
| Chevron | toggle | right (collapsed) ↔ down (open) | `--dur-2` `--ease-out`, as the category chevron | — | 1ms tokens |
| Chevron | press | scale .94 on pointer-down, spring back | `v-press` .94, `press` 550/30 | — | obeys mode |
| Chevron | row hover / focus | opacity 0 → 1 | `--dur-1` `--ease-out`, as "…" | — | 1ms tokens |
| Person row | hover | background tint | `--dur-1`, as every channel row | — | 1ms tokens |

Collapsing reads as the people moving up into the row: the list folds while the faces slide in.
Opening is the reverse: the faces fade while the list unfolds.

**Taste vs project** (for the owner):

- DESIGN.md rule 9 lets height glide only in the category fold, the member list and tab panels.
  The list fold reuses the category fold's own code (`v-fold`, already allow-listed), so no new
  glide code is added. It is still a new place where height glides.
- Taste rule 7 has neighbours close the gap on a spring when a row leaves. In a vertical sidebar
  that needs a height glide on the leaving row, which is not in the allow-list. So a leaving row
  fades out like a leaving face does, then the rows below move up at once. Ask the owner before
  adding the glide.
- Taste rule 2 wants one shared highlight per list. The person rows keep a tint per row, because
  the channel rows around them still have one; a shared surface over the whole channel list would
  be its own change.

## Checked

- Source tests for the rows, the fold, the chevron, the motion values and the remembered state.
- Headless Edge with two demo accounts on a local stack: the list, the second person sliding in,
  the chevron on hover, the fold mid-glide and settled, the fold surviving a reload, opening
  again, nobody sliding in on a reload, the mute icon appearing and clearing live, the phone
  sizes and tap area, and reduced motion landing at once.
- Not exercised live: deafened and LIVE on a row (source tests only; a headless screen share was
  not set up).
