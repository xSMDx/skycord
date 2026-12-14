/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { LOGIN_ITEM_NAME } from '../loginItem'

// The "open Skycord when you sign in to Windows" switch crosses three places: the
// shell (IPC), the preload bridge and the installer script. These pin the wiring.
const root = resolve(__dirname, '..', '..')
const read = (f: string) => readFileSync(resolve(root, f), 'utf8')

describe('the sign-in switch is wired through the shell', () => {
  it('main answers only the instance page', () => {
    expect(read('src/main.ts')).toMatch(
      /ipcMain\.handle\('desktop:opensAtLogin', event => \(fromInstance\(event\) \? opensAtLogin\(app, process\.platform\) : null\)\)/,
    )
  })

  it('main changes it only for the instance page, with a boolean, for this executable', () => {
    const main = read('src/main.ts')
    expect(main).not.toContain("ipcMain.on('desktop:setOpensAtLogin'")
    expect(main).toMatch(
      /ipcMain\.handle\('desktop:setOpensAtLogin', \(event, value: unknown\) => \{\s*if \(!fromInstance\(event\) \|\| typeof value !== 'boolean'\) return null\s*setOpensAtLogin\(app, process\.platform, process\.execPath, value\)/,
    )
  })

  it('main answers with what Windows reports after the change, not with what was asked', () => {
    // The write returns nothing and can be refused (security software, policy), so the
    // page is told the state read back from Windows and the switch cannot claim more.
    expect(read('src/main.ts')).toMatch(
      /setOpensAtLogin\(app, process\.platform, process\.execPath, value\)\s*return opensAtLogin\(app, process\.platform\)\s*\}\)/,
    )
  })

  it('preload hands both to the page', () => {
    const preload = read('src/preload.ts')
    expect(preload).toContain("opensAtLogin: () => ipcRenderer.invoke('desktop:opensAtLogin')")
    expect(preload).toContain("setOpensAtLogin: (on: boolean) => ipcRenderer.invoke('desktop:setOpensAtLogin', on)")
  })
})

describe('the installer keeps the sign-in entry honest', () => {
  it('uses the same entry name as the code', () => {
    expect(LOGIN_ITEM_NAME).toBe('xyz.skycord.desktop')
  })

  it('an install re-points an existing entry, and creates none', () => {
    const nsh = read('build/installer.nsh')
    expect(nsh).toMatch(
      /!macro customInstall[\s\S]*ReadRegStr \$0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop"[\s\S]*\$\{if\} \$0 != ""[\s\S]*WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop" '"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"'[\s\S]*\$\{endIf\}[\s\S]*?!macroend/,
    )
    const install = nsh.slice(nsh.indexOf('!macro customInstall'), nsh.indexOf('!macroend', nsh.indexOf('!macro customInstall')))
    expect(install).not.toContain('StartupApproved')
  })

  it('uninstalling removes the entry, updating does not', () => {
    expect(read('build/installer.nsh')).toMatch(
      /!macro customUnInstall[\s\S]*\$\{ifNot\} \$\{isUpdated\}[\s\S]*DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "xyz\.skycord\.desktop"[\s\S]*DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run" "xyz\.skycord\.desktop"[\s\S]*\$\{endIf\}[\s\S]*!macroend/,
    )
  })
})
