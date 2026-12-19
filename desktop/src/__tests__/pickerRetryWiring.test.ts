/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// The retry's timing is tested in pickerRetry.test.ts. The picker page is a plain
// script with no DOM here, so what it does with that timing is pinned by reading it:
// it starts only for a server that did not answer, and it never lets a try switch the
// window away from something the person chose or is in the middle of.
const root = resolve(__dirname, '..', '..')
const read = (f: string) => readFileSync(resolve(root, f), 'utf8')
const page = read('src/pickerPage.ts')

describe('the picker retries a server that did not answer', () => {
  it('loads the retry script before the page script', () => {
    const html = read('static/picker.html')
    const retry = html.indexOf('<script src="../dist/pickerRetry.js"></script>')
    const picker = html.indexOf('<script src="../dist/pickerPage.js"></script>')
    expect(retry).toBeGreaterThan(-1)
    expect(picker).toBeGreaterThan(retry)
  })

  it('still gets there only through a load failure of the saved server', () => {
    expect(read('src/main.ts')).toContain('showPicker({ unreachable: current })')
  })

  it('starts only inside the unreachable branch, and says so', () => {
    const branch = page.slice(page.indexOf("const unreachable = params.get('unreachable')"))
    expect(branch).toContain('retry.start()')
    expect(page.match(/retry\.start\(\)/g)).toHaveLength(1)
    expect(branch).toContain('Trying again in the background. Press Check to try now, or choose a different server.')
  })

  it('falls back to the old message when it gives up, is stopped by typing, or is missing', () => {
    const manual = 'Press Check to try again, or choose a different server.'
    expect(page).toContain(manual)
    expect(page).toMatch(/giveUp: \(\) => say\(\$\('msg'\), manual, true\)/)
    expect(page).toMatch(/address\.addEventListener\('input', \(\) => \{\s*if \(retry\?\.active\(\)\) \{\s*retry\.stop\(\)\s*say\(\$\('msg'\), manual, true\)/)
    expect(page).toMatch(/if \(!makeRetry \|\| log\?\.tooMany\(\)\) \{[^}]*say\(\$\('msg'\), manual, true\)/)
  })

  it('waits while a saved server is being edited or removed', () => {
    expect(page).toMatch(/busy: \(\) => editing !== null \|\| confirming !== null/)
  })

  it('checks again before switching, and only while still running', () => {
    expect(page).toMatch(/const r = await api\.lookup\(unreachable\)\s*if \(!r\.ok \|\| !retry\?\.active\(\) \|\| editing !== null \|\| confirming !== null\) return false/)
    expect(page).toMatch(/await api\.choose\(r\.origin, \{ name: nameOf\(r\.profile\), icon: iconOf\(r\.profile, r\.origin\) \}\)/)
  })

  it('stops the moment the person presses Check or picks a server', () => {
    expect(page).toMatch(/\$\('form'\)\.addEventListener\('submit', async e => \{\s*e\.preventDefault\(\)\s*const wasRetrying = retry\?\.active\(\) === true\s*retry\?\.stop\(\)/)
    expect(page).toMatch(/const connect = async \(origin: string\) => \{\s*retry\?\.stop\(\)/)
    expect(page).toMatch(/\$\('hosted'\)\.addEventListener\('click', async \(\) => \{\s*retry\?\.stop\(\)/)
  })

  it('goes on trying when a Check pressed too early misses on the same address', () => {
    // Pressing Check is what the message invites; with the network still down it must not end the retry.
    expect(page).toMatch(/if \(wasRetrying\) resumeRetry\?\.\(typed\)/)
    expect(page).toMatch(/resumeRetry = typed => \{\s*if \(originOf\(typed\) !== originOf\(unreachable\)\) return\s*say\(\$\('msg'\), trying, true\)\s*retry\?\.start\(\)/)
  })

  it('stops opening on its own after three opens that came straight back', () => {
    expect(page).toMatch(/if \(!makeRetry \|\| log\?\.tooMany\(\)\) \{[^}]*say\(\$\('msg'\), manual, true\)/)
    expect(page).toMatch(/log\?\.record\(\)\s*const opened = await api\.choose\(/)
    expect(page).toContain('createPickerOpenLog?.(sessionStorage)')
  })

  it('ships in the installer with the other scripts', () => {
    expect(read('electron-builder.yml')).toMatch(/- dist\/\*\*\/\*/)
  })
})
