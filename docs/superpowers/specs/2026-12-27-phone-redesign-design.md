# The phone app, redesigned

**Date:** 2026-12-27
**Surface:** the phone layout of the web client (≤768px), which is also what the Android app shows.
**Status:** designed overnight, waiting for the owner's pick. No phone screen has been rebuilt.
**The owner's words:** "phone redesign take inspirations from telegram/whatsapp/discordmobile", and
"get a design started on both of these then the back end".

> Skeleton. Filled in as the review page is built.

## Intent

Today's phone layout is the desktop's rail and sidebar on one screen with the conversation pushed over
them. It works, and it was the right first step. It is still a desktop laid out narrow: everything
starts at the top left, the list says less than a phone chat list should, and voice, the reason
Skycord exists, is a 12px speaker glyph.

The redesign borrows how Telegram, WhatsApp and Discord solve the same jobs on a phone. It does not
borrow how they look.

## The three directions

| | A. Four tabs (recommended) | B. The rail, on its side | C. One list |
|---|---|---|---|
| Borrowed from | WhatsApp, Discord | today's Skycord | Telegram |
| Bottom of the screen | Chats · Servers · Voice · You | Chats, then one icon per server, then you | search, filters, new message |
| Where servers live | the Servers tab, rail kept inside it | in the bottom rail, one tap each | rows in the one list |
| Where voice lives | its own tab, plus "Live now" in Chats | on the server icons, plus "Live now" in Chats | "Live now" above the list |
| Written rule it bends | direct messages leave the rail | the rail turns from vertical to horizontal | the rail goes away |

## Decisions already made (not reopened)

- The phone call screen (2026-10-25) stays as built. This design only gives it a place.
- The conversation stays one push deep, tracked by the finger (2026-08-25).
- Row 6b on the roadmap is designed here and not built until the owner says.

## My picks

Each one is a call the owner can overrule. Filled in below as they are made.

## Slices

Filled in once the page is done.
