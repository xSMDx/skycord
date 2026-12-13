import { describe, it, expect } from 'vitest'
import { opensAtLogin, setOpensAtLogin, type LoginApp } from '../loginItem'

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
})
