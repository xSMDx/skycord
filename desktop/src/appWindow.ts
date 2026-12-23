/**
 * The app's window: Skycord's own title bar across the top, and the page (an
 * instance's web client, or the local server picker) in a view below it.
 *
 * The title bar is a local page the app draws, not part of the web client, so
 * it is there for every server, including ones whose client predates it. The
 * client only feeds it: the page title, back/forward, and its theme's colours.
 * Minimise, maximise/restore and close are the bar's own buttons too, drawn to
 * match: the window is frameless (`titleBarStyle: 'hidden'`, no overlay), so
 * Windows draws none. That gives up Snap Layouts' menu on hovering maximise;
 * Win+Z still opens it, and dragging to an edge still snaps. The frame stays
 * resizable from its edges, and the bar's drag region still maximises on a
 * double-click.
 *
 * Light turns the bar off (perf.ts, `skycordTitleBar`): the plain Windows
 * frame instead, one process fewer, and no local page to draw. The returned
 * shape — `win`, `page`, `setTitle`, `setColors`, `showWhenReady` — is the
 * same either way, so `main.ts` never has to know which one it got.
 */
import { app, BrowserWindow, WebContentsView, ipcMain, type WebContents } from 'electron'
import { join } from 'path'
import { DEFAULT_COLORS, type TitleColors, type TitleState } from './titleState'
import { APP_ICON } from './appIcon'

export const TITLEBAR_HEIGHT = 32
const TITLEBAR = join(app.getAppPath(), 'static', 'titlebar.html')

export interface AppWindow {
  win: BrowserWindow
  /** The page: an instance's web client, or the local picker. */
  page: WebContents
  setTitle(state: TitleState): void
  setColors(colors: TitleColors): void
  /** Show the window once the bar and the page have painted (or the page failed),
   *  then call `shown` — so the launch screen hands over to a painted app. */
  showWhenReady(shown: () => void): void
}

/** The plain Windows frame: no Skycord bar to draw, no `WebContentsView`, the
 *  page is the window's own `webContents`. One process fewer, for Light. */
const createFramedWindow = (preload: string, onNavigate: (dir: 'back' | 'forward') => void, claimed: (dir: 'back' | 'forward') => boolean): AppWindow => {
  let state: TitleState = { title: 'Skycord', kind: 'app', icon: null, canBack: false, canForward: false }
  const secure = { contextIsolation: true, nodeIntegration: false, sandbox: true, preload }

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 940,
    minHeight: 560,
    show: false,
    title: 'Skycord',
    icon: APP_ICON,
    frame: true,
    webPreferences: secure,
  })
  const page = win.webContents

  const navigate = (dir: 'back' | 'forward') => { onNavigate(dir); page.focus() }
  // The mouse's own back and forward buttons, unless one is bound to an action.
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward' && !claimed('back')) navigate('back')
    if (cmd === 'browser-forward' && !claimed('forward')) navigate('forward')
  })

  return {
    win,
    page,
    setTitle(next) {
      state = next
      win.setTitle(next.title && next.title !== 'Skycord' ? `${next.title} - Skycord` : 'Skycord')
    },
    // No bar, nothing to recolour.
    setColors() {},
    showWhenReady(shown) {
      let done = false
      const show = () => {
        if (done) return
        done = true
        win.show()
        page.focus()
        shown()
      }
      page.once('did-finish-load', show)
      page.once('did-fail-load', show)
      // A slow server still gets a window.
      setTimeout(show, 8000)
    },
  }
}

/** Skycord's own title bar: a local page drawn above the instance's page,
 *  which sits below it in its own `WebContentsView`. */
const createBarredWindow = (preload: string, onNavigate: (dir: 'back' | 'forward') => void, claimed: (dir: 'back' | 'forward') => boolean): AppWindow => {
  let state: TitleState = { title: 'Skycord', kind: 'app', icon: null, canBack: false, canForward: false }
  let colors = DEFAULT_COLORS
  const secure = { contextIsolation: true, nodeIntegration: false, sandbox: true, preload }

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 940,
    minHeight: 560,
    show: false,
    title: 'Skycord',
    icon: APP_ICON,
    backgroundColor: colors.bar,
    // Frameless, but still a resizable, snappable window: no native caption buttons.
    titleBarStyle: 'hidden',
    webPreferences: secure,
  })
  const view = new WebContentsView({ webPreferences: secure })
  view.setBackgroundColor('#111214')
  win.contentView.addChildView(view)
  const page = view.webContents

  // The page fills everything below the bar; in full screen, everything.
  const layout = () => {
    const [width, height] = win.getContentSize()
    const top = win.isFullScreen() ? 0 : TITLEBAR_HEIGHT
    view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) })
  }
  // (One cast: TypeScript can't pick an overload for a union of event names.)
  for (const e of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(e as 'resize', layout)
  // A video the page puts in full screen takes the whole window with it.
  page.on('enter-html-full-screen', () => win.setFullScreen(true))
  page.on('leave-html-full-screen', () => win.setFullScreen(false))
  layout()

  // The bar is a fixed local page: it never navigates and opens nothing.
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Whether the window is maximised (maximise or restore) and in full screen (no buttons).
  const pushWindow = () => {
    if (win.isDestroyed()) return
    win.webContents.send('titlebar:maximized', win.isMaximized())
    win.webContents.send('titlebar:fullscreen', win.isFullScreen())
  }
  for (const e of ['maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(e as 'maximize', pushWindow)
  const push = () => {
    win.webContents.send('titlebar:state', state)
    win.webContents.send('titlebar:colors', colors)
    pushWindow()
  }
  win.webContents.on('did-finish-load', push)
  void win.webContents.loadFile(TITLEBAR)

  // Keys belong to the page: give it focus whenever the window has it.
  win.on('focus', () => page.focus())
  let barReady = false
  let whenBarReady: (() => void) | null = null
  win.once('ready-to-show', () => { barReady = true; whenBarReady?.() })

  const navigate = (dir: 'back' | 'forward') => { onNavigate(dir); page.focus() }
  ipcMain.on('titlebar:nav', (event, dir: unknown) => {
    if (event.sender === win.webContents && (dir === 'back' || dir === 'forward')) navigate(dir)
  })
  // The bar's own minimise, maximise/restore and close. Close is win.close(), so
  // main.ts's close handler still decides between hiding to the tray and quitting.
  ipcMain.on('titlebar:window', (event, action: unknown) => {
    if (event.sender !== win.webContents) return
    if (action === 'minimize') win.minimize()
    else if (action === 'toggle-maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
    else if (action === 'close') win.close()
  })
  // The mouse's own back and forward buttons, unless one is bound to an action.
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward' && !claimed('back')) navigate('back')
    if (cmd === 'browser-forward' && !claimed('forward')) navigate('forward')
  })

  return {
    win,
    page,
    setTitle(next) {
      state = next
      win.setTitle(next.title && next.title !== 'Skycord' ? `${next.title} - Skycord` : 'Skycord')
      push()
    },
    showWhenReady(shown) {
      let pageReady = false
      let done = false
      const show = () => {
        if (done || !barReady || !pageReady) return
        done = true
        win.show()
        page.focus()
        shown()
      }
      const ready = () => { pageReady = true; show() }
      whenBarReady = show
      page.once('did-finish-load', ready)
      page.once('did-fail-load', ready)
      // A slow server still gets a window.
      setTimeout(() => { pageReady = true; barReady = true; show() }, 8000)
    },
    setColors(next) {
      colors = next
      win.setBackgroundColor(next.bar)
      push()
    },
  }
}

export const createAppWindow = (preload: string, onNavigate: (dir: 'back' | 'forward') => void, skycordTitleBar: boolean, claimed: (dir: 'back' | 'forward') => boolean = () => false): AppWindow =>
  skycordTitleBar ? createBarredWindow(preload, onNavigate, claimed) : createFramedWindow(preload, onNavigate, claimed)
