# Global mute and deafen keybinds: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline).

**Goal:** A person picks keys for mute and deafen that work while the desktop app is in the
background, minimised or behind a game.

**Architecture:** The shell owns the rules and the listening; the page records keys and is told
only which action fired. Windows polls `GetAsyncKeyState` for bound keys through the existing
addon; Linux uses `globalShortcut`; a browser listens inside its tab.

**Tech stack:** Electron 44, node-addon-api, Vue 3, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-global-keybinds-design.md`

## Global constraints

- Public repo: no private server address and no private music provider name anywhere.
- Deafen audio behaviour is not changed. Actions call `useSelfAudio`'s toggles.
- No chord is set by default.
- A chord is `{ vk, ctrl, alt, shift }`; actions are `toggleMute` and `toggleDeafen`.
- `desktop/src` pure modules import nothing from Electron (CI tests them on Ubuntu without it).
- Style guards in `src/styles/__tests__` stay green: duration tokens, no literal colours, no
  layout animation.
- Subagents: at most 3 at once, Sonnet or Haiku only.

## Review focus

1. A bound key already held when listening starts or resumes: nothing fires until released.
2. A chord that matches a built-in shortcut, or differs only by extra modifiers: one toggle.
3. A server page sends junk or an unsafe chord (bare letter, unknown action, strings): refused,
   nothing is polled for it.
4. The addon is missing or did not load: the app runs, Settings says keys cannot work here.
5. Recording ends without a key (dialog closed, window blurred, page navigated): listening
   resumes.

---

### Task 1: Shell rules and matcher

**Files:** create `desktop/src/keybinds.ts`, `desktop/src/__tests__/keybinds.test.ts`.

**Produces:**
```ts
export const KEYBIND_ACTIONS: readonly ['toggleMute', 'toggleDeafen']
export type KeybindAction
export interface Chord { vk: number; ctrl: boolean; alt: boolean; shift: boolean }
export type Keybinds = Partial<Record<KeybindAction, Chord>>
export type Refusal = 'unknown-key' | 'typing-key' | 'reserved' | 'in-use'
export const MOUSE4 = 0x05, MOUSE5 = 0x06
export const isAction(v: unknown): v is KeybindAction
export const readChord(v: unknown): Chord | null          // shape only
export const refusal(c: Chord): Refusal | null            // never returns 'in-use'
export const parseKeybinds(v: unknown): Keybinds          // drops bad and duplicate entries
export const sameChord(a: Chord, b: Chord): boolean
export const matchPress(binds, vk, mods: {ctrl, alt, shift}): KeybindAction | null
export const toAccelerator(c: Chord): string | null       // null: not expressible (mouse)
```

- [ ] Write tests: bare letter/digit/numpad/space/arrow and Shift+letter are `typing-key`; F1,
  F24, Pause, Mouse4 are allowed bare; Ctrl+M allowed; Ctrl+C, Ctrl+K, Alt+Up, Alt+Tab, Alt+F4,
  Ctrl+Alt+Delete `reserved`, Ctrl+Shift+C allowed; Escape, Shift, Win, vk 0, 1, 2, 4, 300
  `unknown-key`; `parseKeybinds` drops unknown actions, non-objects, unsafe and duplicate chords;
  `matchPress` ignores extra modifiers and prefers the chord with more of them; `toAccelerator`
  gives `Control+Shift+M`, `F8`, `Alt+PageUp`, `num1`, `null` for Mouse4.
- [ ] Run `npx vitest run desktop/src/__tests__/keybinds.test.ts`: fails (no module).
- [ ] Implement; run: passes. Commit.

### Task 2: Shell service

**Files:** create `desktop/src/keybindService.ts`, `desktop/src/__tests__/keybindService.test.ts`.

**Consumes:** Task 1. **Produces:**
```ts
export type BindStatus = 'ok' | 'taken' | 'unsupported' | 'unavailable'
export interface KeybindState { binds: Keybinds; status: Partial<Record<KeybindAction, BindStatus>>; mouse: boolean }
export interface ServiceDeps {
  platform: string
  keysDown: ((vks: number[]) => boolean[] | null) | null
  shortcuts: { register(acc: string, cb: () => void): boolean; unregister(acc: string): void }
  every(ms: number, fn: () => void): () => void
  load(): unknown
  save(b: Keybinds): void
  fire(a: KeybindAction): void
}
export const createKeybindService(deps): {
  state(): KeybindState
  set(action: unknown, chord: unknown): { state: KeybindState; refused: Refusal | null }
  listen(on: boolean): void
  recording(on: boolean): void
  usesSideButton(dir: 'back' | 'forward'): boolean
}
```
`set(action, null)` clears. Win32 polls every 10 ms; other platforms register. Both only while
listening, not recording, and a chord is stored.

- [ ] Write tests with fake deps: no timer until a chord and `listen(true)`; timer stops on
  clear, `listen(false)` and `recording(true)`; fires once per press, not on hold, not for a key
  held at start or at resume; only bound vks and 0x10, 0x11, 0x12 are asked for; `keysDown`
  missing or returning null gives status `unavailable`; refused chords are not saved; `in-use`;
  Linux registers the accelerator, reports `taken` on false and `unsupported` for Mouse4,
  unregisters on change; `usesSideButton` true only while listening with that button bound.
- [ ] Run: fails. Implement; run: passes. Commit.

### Task 3: The addon call

**Files:** create `desktop/native/src/keys.cc`; modify `desktop/native/binding.gyp` (source),
`desktop/native/src/capture.cc` (call `RegisterKeys` from the Windows `Init`),
`desktop/native/index.js` (`keysDown: () => null` in `DEAD`), `desktop/native/README.md`.

**Produces:** `keysDown(vks: number[]): boolean[] | null` from `require('../native')`.

- [ ] `npm run build:native` in `desktop/` (needs `PYTHON` set to a real interpreter).
- [ ] From plain Node: `keysDown([0x87])` is `[false]`; then with the service driving it, one
  synthesised F24 tap (PowerShell `keybd_event`) fires `toggleMute` exactly once. Commit.

### Task 4: Shell wiring

**Files:** modify `desktop/src/main.ts`, `preload.ts`, `store.ts` (`keybinds?: unknown`),
`appWindow.ts` (skip Back/Forward when `ownsSideButton(dir)`), create
`desktop/src/__tests__/keybindWiring.test.ts` (source checks, as `loginItemWiring.test.ts`).

**Produces** on `window.skycordDesktop`:
```ts
keybinds: {
  get(): Promise<KeybindState | null>
  set(action, chord | null): Promise<{ state: KeybindState; refused: Refusal | null } | null>
  listen(on: boolean): void
  recording(on: boolean): void
  onFired(cb: (action: unknown) => void): () => void
}
```
IPC `desktop:keybindsGet|keybindsSet|keybindsListen|keybindsRecording`, event `desktop:keybind`.
Every handler checks `fromInstance`. Listening and recording reset on main-frame navigation,
the picker and renderer loss.

- [ ] Test first: each handler guards with `fromInstance`; navigation and picker reset.
- [ ] Implement; `npx tsc -p desktop` clean. Commit.

### Task 5: Page rules

**Files:** create `src/composables/keybinds.ts`, `src/composables/__tests__/keybinds.test.ts`.

**Produces:** `KEYBIND_ACTIONS: { id, label }[]`, `Chord`, `Keybinds`, `refusal`, `matchPress`,
`parseKeybinds` (same semantics as Task 1); `readPress(e: KeyboardEvent)` returning
`{ kind: 'chord', chord } | { kind: 'waiting' } | { kind: 'cancel' } | { kind: 'windows-key' }`;
`readMouse(e: MouseEvent): Chord | null` (button 3 to 0x05, 4 to 0x06);
`chordLabels(c): string[]`; `refusalText(r, otherLabel?): string`.

- [ ] Test first, including an AZERTY press (`code: 'KeyQ', keyCode: 65` reads as vk 65, label
  `A`), and a parity test over every vk 0..255 with all eight modifier sets: page `refusal` and
  `matchPress` equal the shell's.
- [ ] Implement, run, commit.

### Task 6: Page store, listener and wiring

**Files:** create `src/composables/useKeybinds.ts` and its test; modify
`src/composables/desktopBridge.ts` (optional `keybinds`), `useShortcuts.ts`
(`isCustomBound?(e): boolean`, checked first), `src/views/ChatApp.vue`.

**Produces:** `keybindView` (reactive `{ mode: 'shell' | 'tab' | 'old-app', binds, status, mouse }`),
`loadKeybinds()`, `setKeybind(action, chord | null): Promise<Refusal | null>`,
`setRecording(on)`, `isCustomPress(e)`, `startKeybinds(handlers): () => void`.

`tab` mode: `localStorage` key `sk_keybinds`, `keydown`/`mousedown` on `window`. `shell` mode:
`listen(true)` and `onFired`; no in-page firing. Both: cancel a bound chord's default, and the
side button's history navigation.

- [ ] Test first: tab mode fires once, not on repeat, not while recording; shell mode does not
  fire from DOM events; a status of `taken`/`unavailable`/`unsupported` leaves the built-in
  shortcut working; stop() sends `listen(false)`.
- [ ] Implement, wire `{ toggleMute: onToggleMute, toggleDeafen: onToggleDeafen }`, commit.

### Task 7: Settings page

**Files:** create `src/components/settings/KeybindsPage.vue` and
`src/components/settings/__tests__/keybindsPage.test.ts`; modify
`src/components/modals/SettingsModal.vue` (use it, drop `KEYBINDS`).

- [ ] Write the motion spec table (applying-motion-taste) before the markup.
- [ ] Rows per action: label, chips or `Not set`, Record / Change, Clear; recording prompt
  `Press a key or a mouse side button. Esc cancels.`; inline refusal (`role="alert"`); a note
  per mode; built-in shortcuts listed below. Blur or unmount ends recording. Commit.

### Task 8: Verify, review, hand over

- [ ] `npm run typecheck` (music errors are known where `@livekit/rtc-node` is missing);
  `npx vitest run src android/launcher desktop/src`; `vite build`.
- [ ] Headless browser check of the page, both themes.
- [ ] One Sonnet reviewer over `origin/main..HEAD`; fix what holds up.
- [ ] `git push -u origin global-keybinds`, PR with hand tests and the desktop-release note,
  CI green. No merge, tag or deploy.
