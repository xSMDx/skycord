/**
 * The long lists' rows cost no layout while they are out of view. Read from the
 * source: nothing here can lay out a page.
 */
import { describe, it, expect } from 'vitest'
import row from '../PhoneChatRow.vue?raw'
import voice from '../PhoneVoiceTab.vue?raw'

const rule = (source: string, selector: string): string =>
  new RegExp(`\\n${selector.replace('.', '\\.')} \\{[^}]*\\}`).exec(source.replace(/\r\n/g, '\n'))?.[0] ?? ''

describe.each([
  ['a chat row', row, '.pc-row', 66],
  ['a quiet room', voice, '.pvt-quiet', 52],
])('%s out of view', (_, source, selector, high) => {
  it('is skipped, and holds its place at the height of a row', () => {
    const css = rule(source as string, selector as string)
    expect(css).toContain('content-visibility: auto;')
    // The plain length first: up to Chromium 97 (the Android app's is 86) `auto` is not known,
    // and a row with no height of its own would shorten the list.
    expect(css).toMatch(new RegExp(`contain-intrinsic-size: ${high}px;\\s*contain-intrinsic-size: auto ${high}px;`))
  })
})
