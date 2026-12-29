/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// The network choice crosses the shell, the preload bridge and two kinds of page. These pin the
// wiring the pure tests cannot see: who may read or change it, and what it covers.
const root = resolve(__dirname, '..', '..')
const read = (f: string) => readFileSync(resolve(root, f), 'utf8').replace(/\r\n/g, '\n')
const main = read('src/main.ts')
const preload = read('src/preload.ts')

const block = (src: string, marker: string, len = 260) => {
  const at = src.indexOf(marker)
  expect(at).toBeGreaterThan(-1)
  return src.slice(at, at + len)
}

describe('who may touch the choice', () => {
  it.each(['network:state', 'network:save'])('%s is for the shell\'s own pages only: the Network window and the picker', channel => {
    expect(block(main, `'${channel}'`)).toContain('fromNetworkUi(event)')
  })
  it('network:close is for the Network window only', () => {
    expect(block(main, "'network:close'")).toContain('fromNetworkPage(event.senderFrame?.url)')
  })
  it('the picker counts as the shell\'s own page, nothing else does', () => {
    expect(main).toContain('const fromNetworkUi = (event: IpcMainInvokeEvent) => fromNetworkPage(event.senderFrame?.url) || fromPicker(event)')
  })

  it('a server page can only open the window, and only the page on screen', () => {
    expect(block(main, "'desktop:openNetwork'")).toContain('fromInstance(event)')
    const bridge = block(preload, "Opens the app's Network window", 500)
    expect(bridge).toContain("'desktop:openNetwork'")
    expect(bridge).not.toMatch(/network:(state|save)/)
  })

  it('the Network window page gets its own surface, not the picker\'s', () => {
    expect(preload).toMatch(/page === 'network\.html'[\s\S]{0,200}skycordNetwork/)
    expect(preload.indexOf("page === 'network.html'")).toBeLessThan(preload.indexOf('} else if (local) {'))
  })

  it('the picker can open it (the way back when a server will not load) behind the picker check', () => {
    expect(block(main, "'network:open'")).toContain('fromPicker(event)')
  })

  it('a chosen adapter must be one the machine has, or the one already chosen', () => {
    expect(block(main, "'network:save'", 1200)).toMatch(/listAdapters\(networkInterfaces\(\)\)\.some\(a => a\.name === next\.adapter\)/)
  })
})

describe('what the choice covers', () => {
  it('looks the server\'s name up through the chosen adapter\'s own DNS, not the system resolver a VPN rewrites', () => {
    expect(main).toMatch(/readAdapterDns\(adapterName\)/)
    expect(main).not.toMatch(/await readAdapterDns/)
    expect(main).toMatch(/startForwarder\(\{ localAddress, onConnectError, lookup: createAdapterLookup\(\{ servers, localAddress \}\) \}\)/)
  })

  it('is in force before the first page and the update check', () => {
    const ready = main.slice(main.indexOf('app.whenReady()'))
    expect(ready.indexOf('await startNetwork()')).toBeGreaterThan(-1)
    expect(ready.indexOf('await startNetwork()')).toBeLessThan(ready.indexOf('openInstance(startupOrigin)'))
    expect(ready.indexOf('await startNetwork()')).toBeLessThan(ready.indexOf('startUpdates('))
  })

  it("the server lookup uses Chromium's network stack, which follows the session's proxy; Node's fetch would not", () => {
    expect(main).toMatch(/lookupInstance\(address, \(url, init\) => net\.fetch\(url, init\)\)/)
    expect(main).not.toMatch(/lookupInstance\(\w+\)/)
  })

  it('covers the updater too: electron-updater makes its requests on a session of its own', () => {
    expect(main).toContain('sessions: [session.defaultSession, updaterSession()]')
    expect(read('src/updates.ts')).toContain('export const updaterSession = () => autoUpdater.netSession')
  })

  it('is Windows only, and the tray offers a way in', () => {
    expect(main).toContain("const NETWORK = process.platform === 'win32'")
    expect(main).toMatch(/network: NETWORK \? \(\) => openNetwork\(\) : undefined/)
  })

  it('a fall back to Automatic is told to the person', () => {
    expect(main).toContain('Network adapter not available')
    expect(main).toMatch(/if \(startupNetwork\) tellNetwork\(null, startupNetwork\)/)
  })
})
