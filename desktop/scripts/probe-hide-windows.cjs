/**
 * Preloaded into the app by the probes (electron -r): nothing may appear on screen.
 *
 * The app creates its splash and main window as usual, but each is made invisible the moment it
 * exists (off every screen, fully transparent, no taskbar button) and show/focus do nothing.
 * Electron has no true headless mode on Windows, so this is as far as it goes: a window can
 * exist for a few milliseconds before the first of these lands.
 */
const { app, BrowserWindow } = require('electron')
for (const m of ['show', 'showInactive', 'focus']) BrowserWindow.prototype[m] = function () {}
app.on('browser-window-created', (_e, w) => {
  try { w.setSkipTaskbar(true); w.setOpacity(0); w.setPosition(-32000, -32000); w.hide() } catch { /* the window may already be going */ }
})
