/**
 * The screen-share picker: a small window over the app listing screens and
 * windows with live previews, stream quality, and audio for a whole screen.
 * It resolves with what was chosen, or null when closed.
 *
 * The page is local (static/share.html) and the preload gives it only
 * `skycordShare`. Every call is checked here against the open picker too.
 */
import { app, BrowserWindow, desktopCapturer, ipcMain, screen, type IpcMainInvokeEvent } from 'electron'
import { centredOver } from './windowBounds'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { BITRATES, FRAME_RATES, PRESETS, RESOLUTIONS, audioCopy, audioSupported, parseChoice, screenAudioSupported, type Remembered, type ShareChoice } from './shareQuality'
import { pidForSource, supportsPerAppAudio } from './shareAudio'
import { capturesThroughPortal, toTiles } from './shareSources'

const SHARE = join(app.getAppPath(), 'static', 'share.html')
const SHARE_URL = pathToFileURL(SHARE).href
const THUMB = { width: 400, height: 225 }
const SIZE = { width: 880, height: 640 }

export interface PickOptions {
  /** Offer stream quality: only when the page asked first and captures with it. */
  quality: boolean
  /** Offer audio: the page asked for it, or will if it is chosen. */
  audio: boolean
  /** Offer a bitrate: only when the page said it applies one. */
  bitrate: boolean
  dark: boolean
  last: Remembered
}

interface Open {
  win: BrowserWindow
  opts: PickOptions
  /** Every source the page has been shown, id → name: the only ids it may choose. */
  shown: Map<string, string>
  finish: (choice: ShareChoice | null) => void
  /** Under Wayland, the one answer the desktop's own picker gave (see below). */
  portalTiles?: unknown[]
}
let open: Open | null = null

const fromPicker = (event: IpcMainInvokeEvent): Open | null =>
  open && event.sender === open.win.webContents && event.senderFrame?.url.split(/[?#]/)[0] === SHARE_URL ? open : null

ipcMain.handle('share:init', event => {
  const o = fromPicker(event)
  if (!o) return null
  // The page is a plain script and cannot import shareQuality, so every line
  // it might show is rendered here and it picks one.
  const perAppAudio = supportsPerAppAudio()
  return {
    quality: o.opts.quality, audio: o.opts.audio, bitrate: o.opts.bitrate, last: o.opts.last,
    perAppAudio, screenAudio: screenAudioSupported(process.platform),
    audioCopy: audioCopy(perAppAudio, process.platform),
    presets: PRESETS, resolutions: RESOLUTIONS, frameRates: FRAME_RATES, bitrates: BITRATES,
  }
})

ipcMain.handle('share:sources', async event => {
  const o = fromPicker(event)
  if (!o) return []
  // Under Wayland nothing can list the screen's windows: every getSources
  // opens the desktop's own picker (the xdg portal) and returns the one thing
  // chosen there. The page refreshes every few seconds, which would reopen it
  // each time, so the first answer is kept for as long as this picker is open.
  const portal = capturesThroughPortal(process.platform, process.env)
  if (portal && o.portalTiles) return o.portalTiles
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: THUMB, fetchWindowIcons: true })
  // The portal may not name what was chosen, and a tile with no name is dropped.
  const nameOf = (s: Electron.DesktopCapturerSource) =>
    portal && !s.name.trim() ? (s.id.startsWith('screen:') ? 'Entire screen' : 'Chosen window') : s.name
  const own = new Set(BrowserWindow.getAllWindows().map(w => w.getMediaSourceId()))
  const primary = screen.getPrimaryDisplay().id
  const displays = screen.getAllDisplays().map(d => ({
    id: String(d.id),
    width: Math.round(d.size.width * d.scaleFactor),
    height: Math.round(d.size.height * d.scaleFactor),
    primary: d.id === primary,
  }))
  const byId = new Map(sources.map(s => [s.id, s]))
  const tiles = toTiles(sources.map(s => ({ id: s.id, name: nameOf(s), displayId: s.display_id })), own, displays).map(t => {
    const s = byId.get(t.id)!
    o.shown.set(t.id, nameOf(s))
    return {
      ...t,
      // JPEG keeps a refresh of twenty previews small. A minimised window has none.
      thumb: s.thumbnail.isEmpty() ? null : `data:image/jpeg;base64,${s.thumbnail.toJPEG(78).toString('base64')}`,
      icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
    }
  })
  if (portal) o.portalTiles = tiles
  return tiles
})

ipcMain.handle('share:choose', (event, value: unknown) => {
  const o = fromPicker(event)
  const choice = o ? parseChoice(value, o.shown) : null
  // A hidden control's value is not a choice: audio only if offered, and the
  // preview setting only where the web client asked first and can apply it.
  if (!o || !choice) return
  // Nor is a box this machine cannot honour: on Linux a screen's sound would
  // ask Electron for a loopback it does not have there.
  const audio = o.opts.audio && choice.audio && audioSupported(choice.kind, supportsPerAppAudio(), process.platform)
  // The pid is resolved here, not taken from the page: the page only ever
  // names a source, and which process that source belongs to is ours to say.
  const pid = audio && choice.kind === 'window' ? pidForSource(choice.sourceId) : null
  o.finish({ ...choice, audio, pid, hidePreview: o.opts.quality && choice.hidePreview })
})

ipcMain.handle('share:cancel', event => { fromPicker(event)?.finish(null) })

export const pickShareSource = (parent: BrowserWindow, opts: PickOptions): Promise<ShareChoice | null> => {
  // One picker at a time. A second request while it is open is refused.
  if (open) { open.win.focus(); return Promise.resolve(null) }

  const win = new BrowserWindow({
    ...centredOver(parent, SIZE),
    parent,
    modal: true,
    show: false,
    frame: false,
    minWidth: 640,
    // The settings menu is about 415 px tall with the bitrate row and opens upward from the footer.
    minHeight: 520,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Share your screen',
    backgroundColor: opts.dark ? '#1a1b1e' : '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, 'preload.js'),
    },
  })

  return new Promise(resolve => {
    const o: Open = {
      win, opts, shown: new Map(),
      finish: choice => {
        if (open !== o) return
        open = null
        resolve(choice)
        if (!win.isDestroyed()) win.close()
      },
    }
    open = o
    win.on('closed', () => o.finish(null))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.once('ready-to-show', () => win.show())
    void win.loadFile(SHARE, { query: { theme: opts.dark ? 'dark' : 'light' } })
  })
}
