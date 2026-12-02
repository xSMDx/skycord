/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 1 of the approved motion (navigation). The node environment cannot
// mount ChatApp, so these read its source and pin the owner's card decisions
// (review passes 1–3, 2026-12; see DESIGN.md "Motion").
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const chat = () => read('views/ChatApp.vue')
/** The declaration block of the first rule whose selector is exactly `sel`. */
const rule = (css: string, sel: string): string => {
  const i = css.indexOf(`\n${sel}{`)
  if (i < 0) return ''
  return css.slice(i + sel.length + 2, css.indexOf('}', i))
}

describe('N-02 / N-03 server icon hover and press', () => {
  it('hover changes the corners only, quicker, with no growth', () => {
    const c = chat()
    expect(rule(c, '.ri:hover .ri-icon')).not.toMatch(/scale\(/)
    expect(rule(c, '.ri-icon')).toMatch(/border-radius var\(--dur-2\)/)
    expect(rule(c, '.ri-icon')).toMatch(/box-shadow var\(--dur-3\)/)
  })

  it('press comes after hover in the file, so it wins with a mouse, and lands at once', () => {
    const c = chat()
    expect(c.indexOf('\n.ri:active .ri-icon{')).toBeGreaterThan(c.indexOf('\n.ri:hover .ri-icon{'))
    const press = rule(c, '.ri:active .ri-icon')
    expect(press).toMatch(/scale\(\.94\)/)
    expect(press).toMatch(/transform 0s/)
  })

  it('release springs back on the rail-press spring', () => {
    expect(rule(chat(), '.ri-icon')).toMatch(/transform var\(--spring-rail-press-dur\) var\(--spring-rail-press\)/)
  })
})
