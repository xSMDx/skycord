/** The first lines of an uploaded file: which files have them, and what is taken out. */
import { describe, expect, it } from 'vitest'
import { textSnippet } from '../utils/textSnippet'

const snip = (text: string | Buffer, name = 'a.txt') => textSnippet(Buffer.from(text), name)

describe('textSnippet', () => {
  it('reads text and code by their ending, in any case', () => {
    const endings = 'txt md log csv tsv json js ts jsx tsx vue css scss html xml svg yml yaml toml ini cfg conf env '
      + 'py go rs java kt c cpp h hpp cs sh bat ps1 sql lua srt vtt diff patch'
    for (const ext of endings.split(' ')) expect(snip('hi', `a.${ext}`)).toBe('hi')
    expect(snip('hi', 'README.MD')).toBe('hi')
    expect(snip('A=1', '.env')).toBe('A=1')
  })

  it.each(['a.bin', 'a.pdf', 'a.png', 'txt', 'a.txt.zip', 'a.'])('has none for %s', name => {
    expect(snip('hi', name)).toBeNull()
  })

  it('has none for bytes that are not text', () => {
    expect(snip(Buffer.from([0x68, 0xff, 0xfe, 0x69]))).toBeNull()
    expect(snip(Buffer.from([0x68, 0, 0x69]))).toBeNull()
    expect(snip(Buffer.from([0x68, 0xf0, 0x9f]))).toBeNull()
  })

  it('looks at the first 8 KB only, where a cut character is no error', () => {
    const cut = Buffer.concat([Buffer.from('first\n'), Buffer.alloc(8192 - 6 - 2, 'a'), Buffer.from('😀 and more')])
    expect(snip(cut)).toBe(`first\n${'a'.repeat(200)}`)
    expect(snip(Buffer.concat([Buffer.alloc(8192, 'a'), Buffer.from([0, 0xff])]))).toBe('a'.repeat(200))
  })

  it('drops a byte order mark', () => expect(snip('\ufeffhi')).toBe('hi'))

  it('keeps lines and tabs, and makes CRLF one break', () => {
    expect(snip('a\r\n\tb\r\n\r\nc')).toBe('a\n\tb\n\nc')
  })

  it('removes control, direction and zero-width characters', () => {
    expect(snip('a\u0001\u0008\u000b\u000c\r\u001b\u007f\u0085\u009fb')).toBe('ab')
    expect(snip('a\u00ad\u061c\u180e\u200b\u200e\u200f\u2028\u2029b')).toBe('ab')
    // The two joiners stay: Persian is misspelled and joined emoji fall apart without them.
    expect(snip('\u0645\u06cc\u200c\u0634\u0648\u062f \u{1f469}\u200d\u{1f4bb}')).toBe('\u0645\u06cc\u200c\u0634\u0648\u062f \u{1f469}\u200d\u{1f4bb}')
    expect(snip('a\u202a\u202e\u2060\u2064\u2066\u2069\u206f\ufeff\ufff9\u{e0041}b')).toBe('ab')
  })

  it('cuts lines at 200 characters and shows 12', () => {
    expect(snip('x'.repeat(500))).toBe('x'.repeat(200))
    expect(snip(Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n'))?.split('\n')).toHaveLength(12)
  })

  it('is 1,000 characters at most, never half of one', () => {
    const out = snip(Array.from({ length: 12 }, () => '😀'.repeat(300)).join('\n'))!
    expect(Array.from(out)).toHaveLength(1000)
    expect(out.isWellFormed()).toBe(true)
    expect(out.split('\n')[0]).toBe('😀'.repeat(200))
  })

  it('ends on a line with something in it, and is null when nothing has', () => {
    expect(snip('a\n\n  \n\t\n')).toBe('a')
    expect(snip('')).toBeNull()
    expect(snip('\n \r\n\t\n')).toBeNull()
    expect(snip('\u200b\u202e')).toBeNull()
  })
})
