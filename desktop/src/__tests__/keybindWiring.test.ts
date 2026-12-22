/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// The keybinds cross the shell, the preload bridge and the window. These pin the
// wiring the pure tests cannot see: who may ask, and when listening ends.
const root = resolve(__dirname, '..', '..')
const read = (f: string) => readFileSync(resolve(root, f), 'utf8').replace(/\r\n/g, '\n')
const main = read('src/main.ts')

describe('only the server page on screen may ask', () => {
  it.each(['desktop:keybindsGet', 'desktop:keybindsSet', 'desktop:keybindsListen', 'desktop:keybindsRecording'])(
    '%s checks the sender first', channel => {
      const at = main.indexOf(`'${channel}'`)
      expect(at).toBeGreaterThan(-1)
      expect(main.slice(at, at + 200)).toContain('fromInstance(event)')
    })

  it('the page is told the action that fired, and nothing else', () => {
    expect(main).toMatch(/fire: action => shellWin\?\.page\.send\('desktop:keybind', action\)/)
  })
})

describe('listening ends with the page', () => {
  it('a new document, or a dead renderer, stops listening and recording', () => {
    expect(main).toMatch(/const hush = \(\) => \{ keybinds\?\.listen\(false\); keybinds\?\.recording\(false\) \}/)
    expect(main).toMatch(/page\.on\('did-navigate', hush\)/)
    expect(main).toMatch(/page\.on\('render-process-gone', hush\)/)
    // A load that failed replaced the page too.
    expect(main).toMatch(/if \(!isMainFrame \|\| code === -3[^\n]*\) return\n    hush\(\)/)
  })

  it('a link the shell cancels, or one that downloads, leaves the page listening', () => {
    // These start a navigation that never replaces the page, so nothing would ask again.
    expect(main).not.toContain("'did-start-navigation'")
  })
})

describe('the side buttons', () => {
  it('the window does not go Back or Forward on a bound one', () => {
    expect(main).toMatch(/dir => keybinds\?\.usesSideButton\(dir\) === true/)
    const win = read('src/appWindow.ts')
    expect(win.match(/cmd === 'browser-backward' && !claimed\('back'\)/g)).toHaveLength(2)
    expect(win.match(/cmd === 'browser-forward' && !claimed\('forward'\)/g)).toHaveLength(2)
  })
})

describe('the preload bridge', () => {
  it('offers the five calls to the server page', () => {
    const preload = read('src/preload.ts')
    expect(preload).toContain("get: () => ipcRenderer.invoke('desktop:keybindsGet')")
    expect(preload).toContain("set: (action: string, chord: unknown) => ipcRenderer.invoke('desktop:keybindsSet', action, chord)")
    expect(preload).toContain("listen: (on: boolean) => ipcRenderer.send('desktop:keybindsListen', on)")
    expect(preload).toContain("recording: (on: boolean) => ipcRenderer.send('desktop:keybindsRecording', on)")
    expect(preload).toContain("ipcRenderer.on('desktop:keybind', h)")
  })
})
