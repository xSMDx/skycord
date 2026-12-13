import type { App } from 'electron'
import { APP_USER_MODEL_ID } from './appUserModelId'

/**
 * "Open Skycord when you sign in to Windows", as rules. Pure: the app and the
 * platform come in as arguments so it runs in vitest without Electron.
 *
 * The state is read back from Windows every time and never kept in our own
 * settings file. The user can switch the entry off in Task Manager's Startup
 * tab or in Windows Settings, and a copy of the answer would then disagree
 * with what Windows will actually do at the next sign-in.
 *
 * Only a packaged Windows build offers it. Linux has no login item API, and a
 * dev run's executable is electron.exe, which would end up in the user's
 * startup list.
 *
 * The entry stores the path of the executable, so an install that moves
 * leaves it pointing at nothing. repointLoginItem runs at start to follow the
 * running executable, and leaves the on/off state exactly as the user set it.
 */
export const LOGIN_ITEM_NAME = APP_USER_MODEL_ID

export type LoginApp = Pick<App, 'isPackaged' | 'getLoginItemSettings' | 'setLoginItemSettings'>

const offered = (app: LoginApp, platform: string): boolean =>
  platform === 'win32' && app.isPackaged

const ourItem = (app: LoginApp) =>
  app.getLoginItemSettings().launchItems.find(i => i.name === LOGIN_ITEM_NAME && i.scope === 'user')

/** Whether Windows will open Skycord at sign-in, or null when the choice is not offered. */
export const opensAtLogin = (app: LoginApp, platform: string): boolean | null =>
  offered(app, platform) ? ourItem(app)?.enabled === true : null

export const setOpensAtLogin = (app: LoginApp, platform: string, execPath: string, on: boolean): void => {
  if (!offered(app, platform)) return
  app.setLoginItemSettings(
    on
      ? { openAtLogin: true, enabled: true, name: LOGIN_ITEM_NAME, path: execPath }
      : { openAtLogin: false, name: LOGIN_ITEM_NAME, path: execPath },
  )
}

export const repointLoginItem = (app: LoginApp, platform: string, execPath: string): void => {
  if (!offered(app, platform)) return
  const item = ourItem(app)
  if (!item || item.path.toLowerCase() === execPath.toLowerCase()) return
  app.setLoginItemSettings({ openAtLogin: true, enabled: item.enabled, name: LOGIN_ITEM_NAME, path: execPath })
}
