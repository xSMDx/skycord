# Keybinds that work everywhere: mute and deafen

Date: 2026-12-22. Short design, approved by the owner (approach C).

## Intent

A person picks their own keys for **mute** and **deafen**. In the desktop app they work
while Skycord is in the background, minimised or behind a game. No key is set by
default. Two actions now, built so more can be added.

## Approaches

| | The key while bound | Mouse side buttons | Cost |
|---|---|---|---|
| A. Electron `globalShortcut` | Taken from other apps | No | Nothing new |
| B. `uiohook-napi` input hook | Still reaches the game | Yes | Third-party native binary; hooks all keyboard and mouse input |
| **C. Ask Windows about the bound keys only** (chosen) | Still reaches the game | Yes | A little C++ in the addon the app already ships |

C installs no hook and never asks about a key that is not bound. It cannot run on
Linux, which therefore uses A.

## What is decided

**A chord** is `{ vk, ctrl, alt, shift }`. `vk` is the Windows virtual-key code, which
is what Chromium reports as `KeyboardEvent.keyCode` on every platform and what
`GetAsyncKeyState` takes, so a key is the same key to the page and the shell, whatever
the keyboard layout. Mouse side buttons are `0x05` (Mouse 4) and `0x06` (Mouse 5).
There is no Windows-key modifier: those combinations belong to Windows.

**What may be bound.** Without Ctrl or Alt, only keys nobody types with: F1–F24, Pause,
Scroll Lock, Num Lock, Caps Lock, Insert, Home, End, Page Up, Page Down, the menu key,
Mouse 4 and Mouse 5. With Ctrl or Alt, also letters, digits, punctuation, the numpad,
arrows, Space, Enter, Tab, Backspace and Delete. Shift alone does not count. Refused:
Ctrl+A, C, V, X, Z; Ctrl+K and Alt+Up/Down (Skycord's own); Alt+Left/Right (the desktop
app's back and forward); Ctrl+Enter and Alt+Enter (the message box would send too); Alt+Tab,
Alt+F4, Ctrl+Alt+Delete. One chord serves one action. The push-to-talk key is refused while
push to talk is on. Each refusal says why.

**Matching.** A chord fires when its key goes down while its modifiers are held. Extra
modifiers are ignored, so it still works while sprinting on Shift. When two chords
match one press, the one with more modifiers wins. A key already held when listening
starts is ignored until released.

**AltGr** reads as Ctrl+Alt but types characters, so it never fires a chord on a key that
types (letters, digits, punctuation and the like). The shell tells it apart by also asking
about the right Alt key.

**Windows.** The addon gains one call, `keysDown(vks)`, that reports facts. The shell
calls it every 10 ms (about 16 ms in practice, Windows' timer step), only while a chord is stored, the server's page is listening and
no key is being recorded.

**Linux.** `globalShortcut`. The key is taken from other apps, extra modifiers are not
ignored, and mouse buttons are refused. Wayland goes through the desktop's portal, which
answers later: a key the desktop refused can still show as set.

**Trust.** The page shown is a server's own, so the shell decides. It stores the chords
in `skycord.json`, applies the rules above itself, accepts only the two action names,
and tells the page nothing but the action that fired. Without the bare-typing-key rule
a hostile server could bind letters and learn what a person types elsewhere.

**Browser.** A tab cannot listen outside itself. The same chords are kept in
`localStorage` and work while the tab is focused. The page says so. A desktop app from before
keybinds behaves the same, without mouse buttons (its window goes Back on them), and its
chords are set again after the update.

**Built-in shortcuts.** Ctrl+Shift+M and Ctrl+Shift+D stay. A custom chord takes
precedence: a key press that matches one is ignored by the built-ins, so one press
never toggles twice.

**Side buttons.** Windows also turns them into Back and Forward. While a side button is
bound, Skycord does not navigate on it. Other apps still do.

**The actions** are the ones the on-screen buttons call (`useSelfAudio`), in a call or
out of one. Deafen's behaviour is not changed here.

## Limits, said in the app where they apply

- Windows can hide key presses from Skycord while a window running as administrator is
  in front (UIPI, listed by Microsoft as a reason `GetAsyncKeyState` fails).
- A press shorter than about 30 ms can be missed.
- Anti-cheat: nothing is injected or hooked, but no game's policy can be promised.

## Non-goals

Push-to-talk, more actions, an overlay, macOS.

## Release

The listener lives in the desktop shell and the addon, so it needs a desktop release
(`desktop-vX.Y.Z`) as well as a web deploy. Both are the owner's call.

## Left to the builder

Names, the settings layout and motion (under the owner's measured motion taste).

## Motion on the settings page

| Element | Trigger | Motion (from → to) | Spring or tween | Blur | Reduced motion |
|---|---|---|---|---|---|
| Record, Change, Clear buttons | press | .97 at once, back at once (the shared `.st-btn`, unchanged) | none | none | the same |
| Record button's label | Record ↔ Cancel ↔ Change | letters swap | `SwapText` | 4px | changes at once |
| Value (prompt, keys, "Not set") | state change | new one comes into focus from opacity 0; old one leaves at once | `--dur-2`, `--ease-out` | `--blur-pop` | halved; off 1ms |
| Refusal or status line | appears | comes into focus from opacity 0 | `--dur-2`, `--ease-out` | `--blur-pop` | the same |
| Listening row's fill | recording starts or ends | tint fades in and out | `--dur-1`, `--ease-out` | none | halved; off 1ms |

No travel anywhere: this surface is driven from the keyboard.

**Taste vs project:** the taste would glide the row's height when a message line appears.
`noLayoutAnimation` bans height animation, so the row grows at once and the text fades in.
The owner can rule otherwise.
