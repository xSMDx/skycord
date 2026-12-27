import { describe, expect, it } from 'vitest'
import { MAX_LINKS, cacheKey, previewLinks } from '../previews/links'
import { cleanText, decodeEntities } from '../previews/text'

describe('previewLinks', () => {
  it('finds a plain link', () => {
    expect(previewLinks('look https://a.example/x?q=1 now')).toEqual(['https://a.example/x?q=1'])
  })

  it('keeps two links in the order written, markdown or bare', () => {
    expect(previewLinks('https://b.example/2 then [one](https://a.example/1)'))
      .toEqual(['https://b.example/2', 'https://a.example/1'])
  })

  it('lists a repeated link once, and a page with two hashes once', () => {
    expect(previewLinks('https://a.example/x https://a.example/x')).toEqual(['https://a.example/x'])
    expect(previewLinks('https://a.example/x#one https://a.example/x#two')).toEqual(['https://a.example/x#one'])
  })

  it('stops at four', () => {
    const five = [1, 2, 3, 4, 5].map(n => `https://a.example/${n}`)
    expect(MAX_LINKS).toBe(4)
    expect(previewLinks(five.join(' '))).toEqual(five.slice(0, 4))
  })

  it.each([
    '`https://a.example`',
    '```\nhttps://a.example\n```',
    '<https://a.example/x>',
    'http://localhost/x',
    'http://localhost./x',
    'http://[::1]/x',
    'https://u:p@a.example/',
    'https://u@a.example/',
    'ftp://a.example/x',
    'https://any.example/join/AbCdEf12',
    'https://any.example/invite/AbCdEf12',
    'https://any.example/theme/AbCdEf12',
    'https://static.klipy.com/x.gif',
    'https://klipy.com/x',
    'https:// nothing',
  ])('gives nothing for %s', content => {
    expect(previewLinks(content)).toEqual([])
  })

  it('leaves out its own hosts, on any port', () => {
    const ownHosts = ['chat.example']
    expect(previewLinks('https://chat.example/x', { ownHosts: ['chat.example:8443'] })).toEqual([])
    expect(previewLinks('https://chat.example/x https://CHAT.example:8443/y', { ownHosts })).toEqual([])
    expect(previewLinks('https://sub.chat.example/x', { ownHosts })).toEqual(['https://sub.chat.example/x'])
    expect(previewLinks('https://notklipy.com/x')).toEqual(['https://notklipy.com/x'])
  })

  it('takes the address out of a markdown link', () => {
    expect(previewLinks('[read](https://a.example/x)')).toEqual(['https://a.example/x'])
    expect(previewLinks('[[1] source](https://a.example/x)')).toEqual(['https://a.example/x'])
  })

  it('keeps brackets that belong to the link and drops those that do not', () => {
    expect(previewLinks('https://en.wiki.example/wiki/Foo_(bar)')).toEqual(['https://en.wiki.example/wiki/Foo_(bar)'])
    expect(previewLinks('(https://en.wiki.example/wiki/Foo_(bar))')).toEqual(['https://en.wiki.example/wiki/Foo_(bar)'])
    expect(previewLinks('(see https://a.example/x)')).toEqual(['https://a.example/x'])
    expect(previewLinks('(see https://a.example/x).')).toEqual(['https://a.example/x'])
  })

  it('drops sentence punctuation', () => {
    expect(previewLinks('https://a.example/x.')).toEqual(['https://a.example/x'])
    expect(previewLinks('https://a.example/x?!,;:')).toEqual(['https://a.example/x'])
  })

  it('stays quick on hostile text', () => {
    const inputs = [
      '('.repeat(4000) + 'https://a.example/' + ')'.repeat(4000),
      'https://a.example/' + ')'.repeat(50_000) + 'x',
      'https://a.example/' + '.'.repeat(50_000) + 'x',
      '['.repeat(50_000),
      '<https://'.repeat(5_000),
      '`'.repeat(50_000),
    ]
    previewLinks('https://a.example/')
    for (const input of inputs) {
      const t = performance.now()
      previewLinks(input)
      expect(performance.now() - t).toBeLessThan(250)
    }
    expect(previewLinks(inputs[0])).toEqual(['https://a.example/'])
  })

  it('cacheKey is the address without its hash', () => {
    expect(cacheKey('HTTPS://A.example/x?y=1#z')).toBe('https://a.example/x?y=1')
  })
})

describe('cleanText', () => {
  it('removes control and direction characters and keeps joiners', () => {
    expect(cleanText('a\u0000b\tc\r\nd\u0085e\u009ff', 50)).toBe('ab c def')
    expect(cleanText('\uFEFF\u202Eevil\u202C \u2066x\u2069', 50)).toBe('evil x')
    expect(cleanText('می\u200Cروم \u200D', 50)).toBe('می\u200Cروم \u200D')
  })

  it('collapses space, and empty is null', () => {
    expect(cleanText('  a   \n  b  ', 50)).toBe('a b')
    expect(cleanText(' \u0001 ', 50)).toBeNull()
    expect(cleanText('', 50)).toBeNull()
    expect(cleanText(null, 50)).toBeNull()
    expect(cleanText(undefined, 50)).toBeNull()
  })

  it('cuts on a whole code point with an ellipsis inside the limit', () => {
    expect(cleanText('abcdefgh', 5)).toBe('abcd…')
    expect(cleanText('abc\u{1F600}def', 5)).toBe('abc…')
    expect(cleanText('ab\u{1F600}def', 5)).toBe('ab\u{1F600}…')
    expect(cleanText('abcde', 5)).toBe('abcde')
  })

  it('replaces half a surrogate pair', () => {
    expect(cleanText('a\uD83Db', 10)).toBe('a\uFFFDb')
  })
})

describe('decodeEntities', () => {
  it('knows numbers and the short list of names, in one pass', () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&apos;&#39;&#x41;&#X42;&eacute;&mdash;&hellip;'))
      .toBe('&<>"\'\'ABé—…')
    expect(decodeEntities('&nbsp;&ndash;&lsquo;&rsquo;&ldquo;&rdquo;&copy;&reg;&trade;'))
      .toBe('\u00A0–‘’“”©®™')
    expect(decodeEntities('&amp;lt;')).toBe('&lt;')
    expect(decodeEntities('&unknown; &constructor; &amp')).toBe('&unknown; &constructor; &amp')
  })

  it('turns a number that is no character into U+FFFD', () => {
    expect(decodeEntities('&#0;&#xD800;&#x110000;&#99999999;')).toBe('\uFFFD\uFFFD\uFFFD\uFFFD')
  })
})
