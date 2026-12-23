/**
 * The Network window: the adapter Skycord uses and the system-proxy switch.
 * Opened from Settings › Network, the tray menu, or the server picker (which is
 * where a setting that stops the server loading leaves the person).
 *
 * It is a local page of the shell, not part of the web client: no server's page
 * can switch the proxy or list this machine's adapters.
 */
import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { centredOver } from './windowBounds'

const PAGE = join(app.getAppPath(), 'static', 'network.html')
export const NETWORK_URL = pathToFileURL(PAGE).href
let open: BrowserWindow | null = null

/** Whether a call came from the Network page itself — the main process's lock on its calls. */
export const fromNetworkPage = (frameUrl: string | undefined): boolean => frameUrl?.split(/[?#]/)[0] === NETWORK_URL

export const openNetworkWindow = (parent: BrowserWindow, dark: boolean, preload: string): void => {
  if (open && !open.isDestroyed()) { open.focus(); return }
  const w = new BrowserWindow({
    ...centredOver(parent, { width: 520, height: 700 }),
    parent,
    modal: true,
    show: false,
    frame: false,
    minWidth: 420,
    minHeight: 480,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Network',
    backgroundColor: dark ? '#111214' : '#ffffff',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
  })
  open = w
  w.on('closed', () => { if (open === w) open = null })
  w.webContents.on('will-navigate', e => e.preventDefault())
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.once('ready-to-show', () => w.show())
  void w.loadFile(PAGE, { query: { theme: dark ? 'dark' : 'light' } })
}

export const closeNetworkWindow = (): void => {
  if (open && !open.isDestroyed()) open.close()
}
