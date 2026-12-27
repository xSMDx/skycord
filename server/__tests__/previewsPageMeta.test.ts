import { describe, expect, it } from 'vitest'
import { decodeHtml, readMeta } from '../previews/pageMeta'

const BASE = 'https://site.example/a/b'
const read = (head: string) => readMeta(`<html><head>${head}</head></html>`, BASE)
const og = (name: string, value: string) => `<meta property="og:${name}" content="${value}">`

describe('readMeta', () => {
  it('prefers og over twitter over the title tag', () => {
    const all = '<title>Plain</title><meta name="twitter:title" content="Tweet">' + og('title', 'Open')
    expect(read(all).title).toBe('Open')
    expect(read('<title>Plain</title><meta name="twitter:title" content="Tweet">').title).toBe('Tweet')
    expect(read('<title>Plain</title>').title).toBe('Plain')
    expect(read(og('title', '  ') + '<title>Plain</title>').title).toBe('Plain')
    expect(read(og('title', 'First') + og('title', 'Second')).title).toBe('First')
  })

  it('orders description, site name and image the same way', () => {
    const meta = read(
      '<meta name="description" content="d3"><meta name="twitter:description" content="d2">' + og('description', 'd1') +
      '<meta name="application-name" content="s2">' + og('site_name', 's1') +
      '<meta name="twitter:image" content="/t.png">' + og('image', '/i.png') + og('image:secure_url', '/s.png'),
    )
    expect(meta).toMatchObject({ description: 'd1', site: 's1', image: 'https://site.example/s.png' })
    expect(read('<meta name="twitter:image:src" content="/src.png">').image).toBe('https://site.example/src.png')
  })

  it('reads attributes in any order, quoting and case', () => {
    expect(read('<meta content="A" property="og:title">').title).toBe('A')
    expect(read("<meta property='og:title' content='B \"quoted\" > x'>").title).toBe('B "quoted" > x')
    expect(read('<meta property=og:title content=C>').title).toBe('C')
    expect(read('<META PROPERTY="OG:TITLE" CONTENT="D"/>').title).toBe('D')
    expect(read('<meta name="og:title" content="E">').title).toBe('E')
    expect(read('<TITLE lang="x">F</TiTlE>').title).toBe('F')
  })

  it('decodes text escaped once or twice', () => {
    expect(read(og('title', '&amp;quot;Hi&amp;quot; &amp;amp; bye')).title).toBe('"Hi" & bye')
    expect(read('<title>Tom &amp; Jerry &#x2014; 1</title>').title).toBe('Tom & Jerry — 1')
  })

  it('resolves the picture against the address and takes only http', () => {
    expect(read(og('image', 'pic.jpg')).image).toBe('https://site.example/a/pic.jpg')
    expect(read(og('image', '//cdn.example/p.jpg?a=1&amp;b=2')).image).toBe('https://cdn.example/p.jpg?a=1&b=2')
    expect(read(og('image', 'javascript:alert(1)')).image).toBeNull()
    expect(read(og('image', 'data:image/png;base64,AAAA')).image).toBeNull()
    expect(read(og('image', 'http://[bad')).image).toBeNull()
    expect(read(og('image', '/' + 'a'.repeat(5000))).image).toBeNull()
  })

  it('ignores what is inside comments, scripts, styles and noscript', () => {
    for (const head of [
      '<!-- <title>No</title> -->',
      '<script>var s = "<title>No</title></scripts>"</script>',
      '<style><title>No</title></style>',
      '<noscript><title>No</title></noscript>',
    ]) {
      expect(read(head + '<title>Yes</title>').title).toBe('Yes')
    }
    expect(read('<!-- never closed <title>No</title>').title).toBeNull()
    expect(read('<div data-x="<title>No</title>"></div><title>Yes</title>').title).toBe('Yes')
  })

  it('stops at the end of the head', () => {
    for (const end of ['</head>', '</HEAD >', '<body class=x>']) {
      const meta = readMeta('<head>' + og('title', 'T') + end + og('description', 'from the body'), BASE)
      expect(meta).toMatchObject({ title: 'T', description: null })
    }
  })

  it('copes with a page cut in the middle', () => {
    for (const tail of ['<meta property="og:desc', '<meta property="og:description" content="half', '<title>half', '<']) {
      const meta = readMeta('<head>' + og('title', 'T') + tail, BASE)
      expect(meta.title).toBe('T')
      expect(meta.description).toBeNull()
    }
  })

  it.each(['adult', 'Mature', 'restricted', 'RTA-5042-1996-1400-1577-RTA'])('rating %s is adult', value => {
    expect(read(`<meta name="rating" content="${value}">`).adult).toBe(true)
  })

  it('other ratings are not', () => {
    expect(read('<meta name="rating" content="general">').adult).toBe(false)
    expect(read('').adult).toBe(false)
  })

  it('declared needs more than a bare title', () => {
    expect(read('<title>Only</title>').declared).toBe(false)
    expect(read(og('site_name', 'S')).declared).toBe(false)
    expect(read(og('title', 'T')).declared).toBe(true)
    expect(read('<meta name="twitter:title" content="T">').declared).toBe(true)
    expect(read('<meta name="description" content="D">').declared).toBe(true)
    expect(read(og('image', '/i.png')).declared).toBe(true)
  })

  it('keeps joiners, removes direction overrides', () => {
    expect(read(og('title', 'می\u200Cروم')).title).toBe('می\u200Cروم')
    expect(read(og('title', 'a\u202Eb &#x202E;c')).title).toBe('ab c')
  })

  it('cuts title, description and site, whole emoji only', () => {
    const meta = read(og('title', 'a'.repeat(198) + '\u{1F600}tail') + og('description', 'd'.repeat(900)) + og('site_name', 's'.repeat(90)))
    expect(meta.title).toBe('a'.repeat(198) + '…')
    expect(meta.description).toHaveLength(350)
    expect(meta.site).toHaveLength(60)
  })

  it.each([
    ['<meta '], ['<'], ['<!--'], ['</'], ['<!'], ['<a '], ['<meta a="'], ['<meta content='], ['<script>'],
    ['<title>'], ['<meta property=og:title content="">'], ['<script></scrip'], ['<meta a = = '],
  ])('reads 512 KB of %s quickly', piece => {
    const html = piece.repeat(Math.ceil(524_288 / piece.length))
    readMeta('<title>warm</title>', BASE)
    const t = performance.now()
    readMeta(html, BASE)
    // A linear reader takes a few ms; a quadratic one takes many seconds.
    expect(performance.now() - t).toBeLessThan(300)
  })
})

describe('decodeHtml', () => {
  const hex = (h: string) => Buffer.from(h, 'hex')
  const titled = (before: string, bytes: Buffer) =>
    Buffer.concat([Buffer.from(before + '<title>'), bytes, Buffer.from('</title>')])
  const arabic = hex('d3e1c7e3')
  const japanese = hex('836583588367')

  it('uses the charset of the answer', () => {
    expect(decodeHtml(titled('', arabic), 'windows-1256')).toContain('<title>سلام</title>')
    expect(decodeHtml(titled('', japanese), 'shift_jis')).toContain('<title>テスト</title>')
  })

  it('reads the charset from the page when the answer names none', () => {
    expect(decodeHtml(titled('<meta charset="windows-1256">', arabic), null)).toContain('سلام')
    expect(decodeHtml(titled('<meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS">', japanese), null))
      .toContain('テスト')
  })

  it('lets a byte order mark win, and drops it', () => {
    const utf8 = Buffer.concat([hex('efbbbf'), Buffer.from('é')])
    expect(decodeHtml(utf8, 'windows-1256')).toBe('é')
    expect(decodeHtml(hex('fffe6100'), null)).toBe('a')
    expect(decodeHtml(hex('feff0061'), null)).toBe('a')
  })

  it('falls back to UTF-8', () => {
    expect(decodeHtml(Buffer.from('é'), null)).toBe('é')
    expect(decodeHtml(Buffer.from('é'), 'no-such-set')).toBe('é')
    expect(decodeHtml(Buffer.from('<meta charset=utf-16>é'), null)).toContain('é')
    expect(decodeHtml(Buffer.from(' '.repeat(2000) + '<meta charset=windows-1256>é'), null)).toContain('é')
  })
})
