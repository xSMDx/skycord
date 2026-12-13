import { describe, it, expect } from 'vitest'
import { opensAtLogin, setOpensAtLogin, repointLoginItem, type LoginApp } from '../loginItem'

type Item = { name: string; path: string; args: string[]; scope: 'user' | 'machine'; enabled: boolean }

const NAME = 'xyz.skycord.desktop'
const EXE = 'C:\\S\\Skycord.exe'
const item = (over: Partial<Item> = {}): Item =>
  ({ name: NAME, path: EXE, args: [], scope: 'user', enabled: true, ...over })

const fake = (launchItems: Item[], isPackaged = true) => {
  const calls: unknown[] = []
  const app = {
    isPackaged,
    getLoginItemSettings: () => ({ launchItems }),
    setLoginItemSettings: (s: unknown) => { calls.push(s) },
  } as unknown as LoginApp
  return { app, calls }
}

describe('login item', () => {
  it('not offered on Linux or in a dev run', () => {
    for (const [platform, packaged] of [['linux', true], ['win32', false]] as const) {
      const { app, calls } = fake([item()], packaged)
      expect(opensAtLogin(app, platform)).toBeNull()
      setOpensAtLogin(app, platform, 'D:\\New\\Skycord.exe', true)
      repointLoginItem(app, platform, 'D:\\New\\Skycord.exe')
      expect(calls).toEqual([])
    }
  })

  it('off with no item, on with our enabled item, off when Task Manager disabled it', () => {
    expect(opensAtLogin(fake([]).app, 'win32')).toBe(false)
    expect(opensAtLogin(fake([item()]).app, 'win32')).toBe(true)
    expect(opensAtLogin(fake([item({ enabled: false })]).app, 'win32')).toBe(false)
    expect(opensAtLogin(fake([item({ name: 'other' })]).app, 'win32')).toBe(false)
  })

  it('turning it on writes an enabled entry for this executable', () => {
    const { app, calls } = fake([])
    setOpensAtLogin(app, 'win32', EXE, true)
    expect(calls).toEqual([{ openAtLogin: true, enabled: true, name: NAME, path: EXE }])
  })

  it('turning it off removes the entry', () => {
    const { app, calls } = fake([item()])
    setOpensAtLogin(app, 'win32', EXE, false)
    expect(calls).toEqual([{ openAtLogin: false, name: NAME, path: EXE }])
  })

  it('a moved install is pointed at the running executable, keeping its state', () => {
    const on = fake([item({ path: 'C:\\Old\\Skycord.exe' })])
    repointLoginItem(on.app, 'win32', 'D:\\New\\Skycord.exe')
    expect(on.calls).toEqual([{ openAtLogin: true, enabled: true, name: NAME, path: 'D:\\New\\Skycord.exe' }])

    const off = fake([item({ path: 'C:\\Old\\Skycord.exe', enabled: false })])
    repointLoginItem(off.app, 'win32', 'D:\\New\\Skycord.exe')
    expect(off.calls).toEqual([{ openAtLogin: true, enabled: false, name: NAME, path: 'D:\\New\\Skycord.exe' }])
  })

  it('no rewrite when nothing moved', () => {
    const same = fake([item({ path: 'c:\\s\\skycord.exe' })])
    repointLoginItem(same.app, 'win32', EXE)
    expect(same.calls).toEqual([])

    const none = fake([])
    repointLoginItem(none.app, 'win32', EXE)
    expect(none.calls).toEqual([])
  })
})
