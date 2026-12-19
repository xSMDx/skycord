# Keep trying a server that didn't answer (the sign-in retry)

**Date:** 2026-12-19
**Surface:** the Windows desktop app's server picker (`desktop/src/pickerPage.ts`, new `desktop/src/pickerRetry.ts`)
**Approved:** by the owner in session, 2026-12-19 ("add the sign-in retry to launch with windows"). The behaviour below is the builder's call, listed so the owner can change it.

## Why

"Open Skycord when you sign in to Windows" (2026-12-13) starts the app before the network is always up. The saved server then does not answer on the first load, and the window lands on the picker with "Couldn't reach …". Nothing retried: the person had to notice and press Check. A launch that is meant to need no attention needed some.

## Goals

- A saved server that does not answer is retried on its own, and the window opens it as soon as it does.
- The picker says so, truthfully, while it is trying.
- The person is never moved away from something they started.

## Non-goals

- Retrying anything that is not the saved server's first load (the web client has its own reconnect).
- Telling "network down" from "server down". Both look the same from here and both are fixed by waiting.
- Any change to the main process, the preload bridge or the installer.

## Anti-goals

- **The window jumping away while the person types** another address or edits a saved server.
- **A retry that overrides a choice:** picking another server must end the retry for good.
- **A message that claims more than is true:** "Trying again in the background" is shown only while the retry runs.
- **A forever-running timer** on a server that is really gone.

## Approaches

| Approach | Verdict |
|---|---|
| **The picker page presses Check for the person** on a timer. | **Chosen.** No main-process state and no new IPC. The page already knows what the person is doing (typing, editing, pressing Check), so it can stand down at the right moments. Uses the same lookup as Check, so a server that Check cannot reach is not retried either. |
| The main process retries the load and reloads the picker on each miss. | Rejected: the picker reloads every try (flicker, the typed address lost), and the attempt counter has to ride in the query string. |
| Wait for the network before the first load. | Rejected: Windows reports "online" before DNS works, so it would still miss, and it adds a startup delay for everyone. |

## What was decided

- **Pace:** 2, 4, 8 and 15 seconds apart, then every 30. After 40 tries (about twenty minutes) it stops and the old message comes back.
- **Stands down for good** when the person types in the address box, presses Check, or picks a server (Connect, or the hosted server).
- **Holds, without counting the try,** while a saved server is being edited or removed.
- **A try** is a lookup of the saved server's address. When it answers, the page opens it exactly as the Go button does.
- **Wording**, while retrying: "Couldn’t reach {host}. Trying again in the background. Press Check to try now, or choose a different server." After it stops, the earlier "Press Check to try again, or choose a different server."
- **No motion.** The line of text is swapped as it was before; nothing is animated, so there is no motion table.
- **Timing lives in `pickerRetry.ts`**, a classic script that leaves `createPickerRetry` on the global, because the picker page cannot import and the timing should be testable on a fake clock.

## Checked

- `pickerRetry.test.ts`: the pace, the cap, stopping, holding. `pickerRetryWiring.test.ts`: what the page does with it.
- A headless run of the compiled page (Edge, fake clock, stubbed bridge): says it is trying, tries at 2 s then 6 s, opens the server once it answers and then stops, stops on typing and on Check, holds while editing, gives up after 40 tries, and does nothing for a picker opened without an unreachable server.
- **Not tried** on a real Windows sign-in with the network genuinely late.
