# Open Skycord When You Sign In To Windows: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Amended after the final review (2026-12-14):** `desktop:setOpensAtLogin` is an `ipcMain.handle` / `ipcRenderer.invoke` pair, not a one-way send. It returns the state read back from Windows, and the page adopts it, so a blocked write cannot leave the switch lying. The Task 2 and Task 3 text below keeps the original one-way shapes as written; the code and tests (commit 0039fca) are the record.

**Goal:** A switch in Settings › Notifications that makes Windows open Skycord at sign-in. It reads its state back from Windows and is removed again on uninstall.

**Architecture:**
- A pure module `desktop/src/loginItem.ts` decides everything. Electron's `app` and the executable path are passed in, so it is unit-testable.
- `main.ts` exposes it over two `desktop:` IPC channels, `preload.ts` hands those to the page, and `NotificationsPage.vue` shows the switch only when the shell offers it.
- The NSIS uninstaller deletes the registry values, except during an update.

**Tech Stack:** Electron 44 (`app.setLoginItemSettings` / `getLoginItemSettings`), electron-builder 26 NSIS, Vue 3, vitest 4 (node environment).

**Spec:** `docs/superpowers/specs/2026-12-13-launch-with-windows-design.md`

## Global Constraints

- Label, verbatim: `Open Skycord when you sign in to Windows`.
- Description: `Skycord opens by itself after you sign in, so calls and messages reach you without opening it.`
- Off by default. Nothing is written to Windows until the person turns the switch on.
- The switch is offered only when all of these hold: `process.platform === 'win32'`, `app.isPackaged`, and the shell offers the bridge methods. Otherwise it is hidden.
- The registry value name is one constant, `LOGIN_ITEM_NAME = 'xyz.skycord.desktop'` (the packaged `APP_USER_MODEL_ID`). The code and `installer.nsh` both use it.
- Only the instance page may read or change the setting: `fromInstance(event)`, like every `desktop:` IPC.
- The state lives in Windows, never in `skycord.json`.

## Review Focus

1. **New settings page, older desktop shell** (no `opensAtLogin` in the bridge). The switch is hidden; it must not throw or show "off". Owned by Task 3.
2. **Skycord turned off in Task Manager** (StartupApproved disabled). The switch shows off. Turning it on sets `enabled: true`, which re-enables it there. Owned by Task 1.
3. **An update.** electron-builder runs the old uninstaller, and that must not delete the entry. The delete sits inside `${ifNot} ${isUpdated}`. Owned by Task 2.
4. **A reinstall to another folder.** The installer's `customInstall` rewrites an existing Run value to the new `"$INSTDIR\${APP_EXECUTABLE_FILENAME}"`. It leaves StartupApproved alone, so an enabled or disabled state survives, and it never creates a missing value. Owned by Task 2. (Ruling 2026-12-13: Electron's `launchItems` lists only entries for the running executable, so an app-side re-point could never see the old entry.)
5. **A dev run (`electron .`).** It never writes a login item and never offers the switch. Owned by Task 1.

---

### Task 1: The login-item rules

**Files:**
- Create: `desktop/src/loginItem.ts`
- Test: `desktop/src/__tests__/loginItem.test.ts`

**Interfaces:**
- Produces:
  - `LOGIN_ITEM_NAME: string`, equal to `APP_USER_MODEL_ID` (import it from `./appUserModelId`).
  - `type LoginApp = Pick<Electron.App, 'isPackaged' | 'getLoginItemSettings' | 'setLoginItemSettings'>`. This is a type-only import from `electron`.
  - `opensAtLogin(app: LoginApp, platform: string): boolean | null`. Returns `null` when not offered. Otherwise it returns whether `getLoginItemSettings().launchItems` has an item named `LOGIN_ITEM_NAME`, with `scope === 'user'` and `enabled === true`.
  - `setOpensAtLogin(app: LoginApp, platform: string, execPath: string, on: boolean): void`. Does nothing when not offered.
    - On: `setLoginItemSettings({ openAtLogin: true, enabled: true, name: LOGIN_ITEM_NAME, path: execPath })`.
    - Off: `setLoginItemSettings({ openAtLogin: false, name: LOGIN_ITEM_NAME, path: execPath })`.
  - "Offered" means `platform === 'win32' && app.isPackaged`.

- [ ] **Step 1: Write the failing tests.**
  - Use a fake `LoginApp` whose `getLoginItemSettings` returns `{ launchItems }` from a variable, and whose `setLoginItemSettings` records its argument. Tests:
    - `not offered on Linux or in a dev run`:
      - `opensAtLogin` is `null` for `('linux', packaged)` and for `('win32', not packaged)`;
      - `setOpensAtLogin(…, true)` records no calls in both cases.
    - `off with no item, on with our enabled item, off when Task Manager disabled it`:
      - `false` for `[]`;
      - `true` for `[{ name: 'xyz.skycord.desktop', path: 'C:\\S\\Skycord.exe', args: [], scope: 'user', enabled: true }]`;
      - `false` for the same item with `enabled: false`;
      - `false` for an item with another `name`.
    - `turning it on writes an enabled entry for this executable`: the recorded call equals `{ openAtLogin: true, enabled: true, name: 'xyz.skycord.desktop', path: 'C:\\S\\Skycord.exe' }`.
    - `turning it off removes the entry`: the recorded call equals `{ openAtLogin: false, name: 'xyz.skycord.desktop', path: 'C:\\S\\Skycord.exe' }`.
- [ ] **Step 2: Run the tests; they fail.** `npx vitest run desktop/src/__tests__/loginItem.test.ts`. Expected: FAIL, cannot find module `../loginItem`.
- [ ] **Step 3: Implement `desktop/src/loginItem.ts`** to the Interfaces above. Its header comment says why the state is read from Windows, and why only packaged Windows builds offer it.
- [ ] **Step 4: Run the tests; they pass.** Same command; expected PASS. Also `cd desktop && npx tsc --noEmit -p tsconfig.json`: no errors.
- [ ] **Step 5: Commit** `feat(desktop): the rules for opening Skycord at Windows sign-in`.

### Task 2: Wiring in the shell, and the uninstaller

**Files:**
- Modify: `desktop/src/main.ts`: two IPC handlers beside `desktop:keepInTray` / `desktop:setKeepInTray`.
- Modify: `desktop/src/preload.ts`: two methods beside `keepInTray` / `setKeepInTray`.
- Modify: `desktop/build/installer.nsh`:
  - a `customUnInstall` macro;
  - the re-point added to the end of the existing `customInstall` macro.
- Test: `desktop/src/__tests__/loginItemWiring.test.ts`. These are source-read tests, in the style of `installerIconRefresh.test.ts`.

**Interfaces:**
- Consumes: `opensAtLogin`, `setOpensAtLogin`, `LOGIN_ITEM_NAME` (Task 1).
- Produces, used by Task 3:
  - IPC `desktop:opensAtLogin` (invoke, returns `boolean | null`; `null` for a sender that isn't the instance);
  - IPC `desktop:setOpensAtLogin` (send, a boolean);
  - preload `notifications.opensAtLogin(): Promise<boolean | null>` and `notifications.setOpensAtLogin(on: boolean): void`.

- [ ] **Step 1: Write the failing tests:**
  - `main answers only the instance page`: `main.ts` matches `/ipcMain\.handle\('desktop:opensAtLogin', event => \(fromInstance\(event\) \? opensAtLogin\(app, process\.platform\) : null\)\)/`.
  - `main changes it only for the instance page, with a boolean, for this executable`: `main.ts` matches `/ipcMain\.on\('desktop:setOpensAtLogin'[\s\S]{0,200}fromInstance\(event\) && typeof value === 'boolean'[\s\S]{0,120}setOpensAtLogin\(app, process\.platform, process\.execPath, value\)/`.
  - `an install re-points an existing entry, and creates none`: in `installer.nsh`, the `customInstall` macro matches `/!macro customInstall[\s\S]*ReadRegStr \$0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop"[\s\S]*\$\{if\} \$0 != ""[\s\S]*WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop" '"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"'[\s\S]*\$\{endIf\}[\s\S]*?!macroend/`. That macro's text, up to its own `!macroend`, contains no `StartupApproved`.
  - `preload hands both to the page`: `preload.ts` contains `opensAtLogin: () => ipcRenderer.invoke('desktop:opensAtLogin')` and `setOpensAtLogin: (on: boolean) => ipcRenderer.send('desktop:setOpensAtLogin', on)`.
  - `uninstalling removes the entry, updating does not`: `installer.nsh` matches `/!macro customUnInstall[\s\S]*\$\{ifNot\} \$\{isUpdated\}[\s\S]*DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop"[\s\S]*DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run" "xyz\.skycord\.desktop"[\s\S]*\$\{endIf\}[\s\S]*!macroend/`. Also assert `LOGIN_ITEM_NAME === 'xyz.skycord.desktop'`, so the script and the code cannot drift apart.
- [ ] **Step 2: Run them; they fail.** `npx vitest run desktop/src/__tests__/loginItemWiring.test.ts`. Expected: FAIL on every test.
- [ ] **Step 3: Make the edits.**
  - The handlers and preload methods go exactly as the tests pin them.
  - `customUnInstall` gets a comment saying why an update must skip it.
  - The re-point goes at the end of `customInstall`, after the icon-refresh lines, which stay as they are (`installerIconRefresh.test.ts` pins them). Its comment says why the installer does this rather than the app: Electron lists only entries for the running executable, and the old uninstaller runs with `--updated` on a normal install, a manual reinstall included, so the entry is still there, at the old path. The value written is the same quoted-path form Electron writes, so Electron recognises it.
- [ ] **Step 4: Run the tests and the desktop typecheck; they pass.**
  - `npx vitest run desktop/src`: all pass, including `installerIconRefresh.test.ts`.
  - `cd desktop && npx tsc --noEmit -p tsconfig.json`: no errors.
- [ ] **Step 5: Commit** `feat(desktop): offer the Windows sign-in switch to the settings page; uninstall removes it`.

### Task 3: The switch in Settings › Notifications

Before writing, run `applying-motion-taste` (global CLAUDE.md). The switch reuses `ToggleSwitch`, so no new motion is expected; run its pre-flight before handing over.

**Files:**
- Modify: `src/composables/desktopBridge.ts`: add to `notifications`, next to `keepInTray`, `opensAtLogin?(): Promise<boolean | null>` and `setOpensAtLogin?(on: boolean): void`. Their doc comment says they are absent in desktop builds before this, and that `null` means not offered.
- Modify: `src/components/settings/NotificationsPage.vue`.
- Test: `src/components/settings/__tests__/notificationsLaunchAtLogin.test.ts`, reading the source with `?raw` like `notificationsLegacyServer.test.ts`.

**Interfaces:**
- Consumes: the bridge methods from Task 2.

- [ ] **Step 1: Write the failing tests:**
  - `the switch uses the owner's words`: the source contains `Open Skycord when you sign in to Windows` exactly twice (the field label and the `ToggleSwitch` label). It contains the description from Global Constraints once.
  - `hidden unless the shell offers it`: the source matches `/v-if="opensAtLogin !== null"/`. The read is guarded on the method itself: it matches `/notifications\?\.opensAtLogin/`. The read sits in a `try`, so a failing shell leaves it `null`: it matches `/try \{ opensAtLogin\.value = await notifications\.opensAtLogin\(\) \} catch/`.
  - `sits above the tray switch, in the same card`: the label's first index is less than the index of `Keep Skycord running in the tray when closed`. No `</div>\n  </div>` card end comes between them.
- [ ] **Step 2: Run them; they fail.** `npx vitest run src/components/settings/__tests__/notificationsLaunchAtLogin.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `const opensAtLogin = ref<boolean | null>(null)`.
  - In `onMounted`, after the tray read: `if (notifications?.opensAtLogin) { try { opensAtLogin.value = await notifications.opensAtLogin() } catch { /* not offered */ } }`.
  - `toggleLogin()` mirrors `toggleTray`. It returns early when the value is `null` or `setOpensAtLogin` is absent, then flips the value and calls `setOpensAtLogin`.
  - The template field copies the tray field's markup, with the label and description from Global Constraints, placed directly above the tray field.
- [ ] **Step 4: Run the tests and the app typecheck; they pass.**
  - `npx vitest run src/components/settings`: PASS.
  - `npx vue-tsc --noEmit -p tsconfig.json`: no errors.
- [ ] **Step 5: Commit** `feat(settings): Open Skycord when you sign in to Windows`.

### Task 4: Verify the whole branch

- [ ] **Step 1: The full CI set with the CI env vars.**
  - Run `typecheck`, `npx vitest run src/ android/launcher`, `npx vitest run server/` and `npx vitest run desktop/src`, on a `sykord_test_*` database of its own.
  - Expected: all pass. The only failure is the known `tsconfig.music.json` one (`@livekit/rtc-node`).
- [ ] **Step 2: The desktop build compiles.** `cd desktop && npx tsc`: exit 0.
  - No installer is built or run on this machine. Installing would change the owner's Windows, so the real sign-in check is listed in the PR for the owner.
- [ ] **Step 3: Push the branch and open the PR.** Never merge. The PR lists what was not checked: a real sign-in, Task Manager, an uninstall, and an update over an install with the switch on.
