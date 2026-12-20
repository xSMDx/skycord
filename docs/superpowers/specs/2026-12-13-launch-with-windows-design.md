# Open Skycord when you sign in to Windows

**Date:** 2026-12-13
**Surface:** the Windows desktop app (`desktop/`) and Settings › Notifications in the web client
**Approved:** by the owner in session, 2026-12-13 ("Approve", default off).

## Why

The owner asked for a "startup menu" and confirmed what that means: Skycord launching with Windows. Asked what it should do when Windows starts, they said "opening on startup": Skycord opens just as it does when clicked. Today, nothing registers Skycord with Windows. Someone who wants calls and messages to reach them has to remember to open it after every restart.

## Goals

- A switch: **Open Skycord when you sign in to Windows.**
- When it is on, Windows starts Skycord at sign-in. It opens exactly as if it had been clicked: the splash, then the window, on the last server.
- The switch shows what Windows will actually do:
  - If the person turns Skycord off in Task Manager › Startup apps (or Settings › Apps › Startup), the switch shows off.
  - Turning the switch on turns it back on there too.
- Uninstalling Skycord removes it from Windows' startup list.

## Non-goals

- **Starting hidden in the tray.** The owner chose a normal open. A "start minimised" option can come later if asked for.
- **Linux autostart.** Linux needs a separate mechanism (an autostart `.desktop` file), so it is left for later. The switch is hidden on Linux.
- **A new Settings page.** One switch does not need one.

## Anti-goals

- **Skycord starting with Windows without being asked.** The switch starts off, including after an update.
- **A dev run registering itself.** A dev build (`electron .`) must never put `electron.exe` in the startup list. The app-id incident of 2026-10-04 (`appUserModelId.ts`) is the lesson.
- **A switch that claims something Windows won't do.** Showing on while Task Manager has Skycord disabled would be exactly that.

## Constraints

- **Installer:** the Windows installer is NSIS, per user (`perMachine: false`), with a changeable install folder.
  - Updates are the installer run again in place, so the executable path survives updates. A reinstall to a different folder changes it.
  - The installer lets the person choose "anyone who uses this computer", which writes to the installing user's HKCU and not to every user's. The switch is therefore per user, and a per-machine install is a known limitation: an uninstall cleans only the uninstalling user's entry.
- **Network:** Windows can start Skycord before the network is up. The saved server then does not answer on the first load and the picker takes over; it keeps trying on its own (`2026-12-19-signin-retry-design.md`).
- **Bridge:** the settings page is served by each server, so it can be newer or older than the desktop app. A shell without the new bridge methods must hide the switch, as `keepInTray` already does (`v-if="keepInTray !== null"`).
- **Senders:** only the instance page may read or change the setting (`fromInstance(event)`), like every other `desktop:` IPC.

## Approaches

| Approach | Verdict |
|---|---|
| **Electron's login item** (`app.setLoginItemSettings` / `getLoginItemSettings`). It writes the per-user Run entry and the StartupApproved entry that Task Manager toggles. | **Chosen.** Built in, reversible from the app, and it reads back what Windows will do (`executableWillLaunchAtLogin`). |
| A checkbox in the installer | Rejected: it can only be changed by reinstalling. |
| A shortcut in the Startup folder | Rejected: same result, plus a file to keep in sync and nothing that reads Task Manager's state. |

## What was decided

- **Placement:** in Settings › Notifications, in the same card as "Keep Skycord running in the tray when closed", directly above it. Both keep Skycord around so calls and messages reach you.
- **Wording:**
  - Label: "Open Skycord when you sign in to Windows".
  - Description, the builder's to polish: "Skycord opens by itself after you sign in, so calls and messages reach you without opening it."
- **Default:** off. Nothing is written to Windows until the person turns the switch on.
- **Where the state lives:** in Windows, not in `skycord.json`. Reading the switch asks Windows; changing it writes to Windows.
- **Shown only when:**
  - the platform is Windows (`process.platform === 'win32'`);
  - the app is packaged (`app.isPackaged`);
  - the shell offers the bridge methods.

  Otherwise the page hides it.
- **Turning it on** sets it enabled in StartupApproved too (`enabled: true`), so it also undoes a Task Manager "disable".
- **Moved installs:** the installer re-points the entry, not the app.
  - On every install and update, `customInstall` rewrites an existing Run value to `"$INSTDIR\<exe>"` and leaves StartupApproved alone, so an enabled or disabled state survives. A missing value is not created.
  - Why not the app: Electron's `getLoginItemSettings().launchItems` lists only Run values whose program is the running executable, so the app can never see an entry left at an old path. (`browser_win.cc`, `GetLoginItemSettingsHelper`, read 2026-12-13.)
  - electron-builder runs the old uninstaller with `--updated` on a normal install, a manual reinstall included, so that entry is still there for the installer to fix. Run with `--delete-app-data` it passes that flag instead, so a clean reinstall removes the entry and the re-point then creates nothing.
- **Uninstall:** `desktop/build/installer.nsh` gets a `customUnInstall` that deletes the Run and StartupApproved values.
  - It must skip this when the uninstaller runs as part of an update (`${isUpdated}`). electron-builder runs the old uninstaller on every update, and an update must not turn the option off.
  - The registry value name is one constant shared by the code (`name:` in `setLoginItemSettings`) and the installer script.

## Left to the builder

- Names of the bridge methods and IPC channels. The existing pattern: `notifications.keepInTray()` / `setKeepInTray()`, with `desktop:keepInTray` / `desktop:setKeepInTray`. New methods are optional (`?`) in the bridge type.
- The registry value name constant. Electron's default is the AppUserModelId, `xyz.skycord.desktop` when packaged.
- Tests:
  - A small pure module with Electron's `app` injected, unit tested: hidden off Windows and in dev, read, write. The installer's re-point is pinned by a source-read test of `installer.nsh`.
  - The settings page hides the switch when the bridge returns null or lacks the method.
- Run `applying-motion-taste` before touching the settings UI; the switch reuses `ToggleSwitch`.
- Whether to add a line to the changelog for the next desktop release.
