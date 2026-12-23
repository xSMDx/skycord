/// <reference types="node" />
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, mkdtempSync, cpSync } from 'fs'
import { execFileSync } from 'child_process'
import { resolve, join } from 'path'
import { tmpdir } from 'os'
import vm from 'vm'

// What a search engine or an AI crawler sees of the landing site, as opposed
// to what a browser makes of it: structured data, content present in the raw
// HTML (no JavaScript), a sitemap with honest dates, and real icon files.

const ROOT = resolve(__dirname, '..', '..')
const LANDING = join(ROOT, 'landing')
const read = (file: string, base = LANDING) => readFileSync(join(base, file), 'utf8')
const PAGES = ['index.html', 'changelog/index.html', 'roadmap/index.html']

/** Every <script type="application/ld+json"> in a page, parsed. */
const jsonLd = (html: string): any[] =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]))
const graph = (html: string): any[] => jsonLd(html).flatMap(b => b['@graph'] ?? [b])

/** content.js assigns to window; run it in a sandbox to get the data. */
const content = () => {
  const w: any = {}
  vm.runInNewContext(read('content.js'), { window: w })
  return w as { SKYCORD_RELEASES: any[]; SKYCORD_ROADMAP: any[] }
}

describe('structured data', () => {
  it('the home page describes Organization, WebSite and SoftwareApplication', () => {
    const types = graph(read('index.html')).map(n => n['@type'])
    expect(types).toEqual(expect.arrayContaining(['Organization', 'WebSite', 'SoftwareApplication']))
  })

  it('sameAs points at the repository and both release pages', () => {
    const org = graph(read('index.html')).find(n => n['@type'] === 'Organization')
    expect(org.sameAs).toEqual(expect.arrayContaining([
      'https://github.com/xSMDx/skycord',
      'https://github.com/xSMDx/skycord-desktop-releases/releases',
      'https://github.com/xSMDx/skycord-android-releases/releases',
    ]))
  })

  it('every @id that is referenced is defined, and urls are https', () => {
    const nodes = graph(read('index.html'))
    const defined = new Set(nodes.map(n => n['@id']).filter(Boolean))
    const text = JSON.stringify(nodes)
    for (const m of text.matchAll(/"@id":"([^"]+)"/g)) expect(defined.has(m[1])).toBe(true)
    for (const m of text.matchAll(/"(?:url|sameAs|downloadUrl|license)":"([^"]+)"/g)) expect(m[1]).toMatch(/^https:\/\//)
    const app = nodes.find(n => n['@type'] === 'SoftwareApplication')
    expect(app.offers.price).toBe('0')
    expect(app.applicationCategory).toBeTruthy()
  })

  it('changelog and roadmap carry a page node and breadcrumbs', () => {
    for (const [file, url] of [['changelog/index.html', 'https://skycord.xyz/changelog/'], ['roadmap/index.html', 'https://skycord.xyz/roadmap/']]) {
      const nodes = graph(read(file))
      expect(nodes.some(n => n['@type'] === 'BreadcrumbList')).toBe(true)
      const page = nodes.find(n => /WebPage|CollectionPage/.test(n['@type']))
      expect(page.url).toBe(url)
    }
  })

  it('nothing private leaks into the markup', () => {
    for (const f of PAGES) expect(read(f)).not.toMatch(/skycord\.xyz:\d+/)
  })
})

describe('pre-rendered changelog and roadmap', () => {
  let out: string
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'landing-'))
    cpSync(LANDING, out, { recursive: true })
    execFileSync('node', [join(LANDING, 'build-landing.mjs'), out], { stdio: 'pipe' })
  })

  it('the changelog carries every release in the raw HTML', () => {
    const html = read('changelog/index.html', out)
    for (const r of content().SKYCORD_RELEASES) {
      expect(html).toContain(r.v)
      expect(html).toContain(r.title)
    }
    expect(html.length).toBeGreaterThan(20000)
  })

  it('the roadmap carries every card title in the raw HTML', () => {
    const html = read('roadmap/index.html', out)
    for (const c of content().SKYCORD_ROADMAP) expect(html).toContain(c.title)
    expect(html).toContain('Building now')
  })

  it('both pages carry the nav and footer links without JavaScript', () => {
    for (const f of ['changelog/index.html', 'roadmap/index.html']) {
      const html = read(f, out)
      expect(html).toContain('href="/roadmap/"')
      expect(html).toContain('href="/changelog/"')
      expect(html).toContain('Built by SMD')
    }
  })

  it('is idempotent, and leaves the source files alone', () => {
    const once = read('changelog/index.html', out)
    execFileSync('node', [join(LANDING, 'build-landing.mjs'), out], { stdio: 'pipe' })
    expect(read('changelog/index.html', out)).toBe(once)
    expect(read('changelog/index.html').length).toBeLessThan(6000)
  })

  it('the first release is open, as the browser renders it', () => {
    const html = read('changelog/index.html', out)
    expect(html).toMatch(/<li class="rel"[^>]*data-open>/)
    expect(html.match(/data-open/g)!.length).toBe(1)
  })
})

describe('sitemap lastmod at deploy', () => {
  it('writes a real date per URL instead of the hard-coded one', () => {
    const out = mkdtempSync(join(tmpdir(), 'landing-'))
    cpSync(LANDING, out, { recursive: true })
    execFileSync('node', [join(LANDING, 'build-landing.mjs'), out], { stdio: 'pipe' })
    const xml = read('sitemap.xml', out)
    const dates = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(m => m[1])
    expect(dates).toHaveLength(3)
    for (const d of dates) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(xml).not.toContain('2026-11-07')
  })

  it('falls back to today when the script is not inside a git checkout', () => {
    const tool = mkdtempSync(join(tmpdir(), 'tool-'))
    cpSync(LANDING, tool, { recursive: true })
    const today = new Date().toISOString().slice(0, 10)
    execFileSync('node', [join(tool, 'build-landing.mjs'), tool], { stdio: 'pipe' })
    expect(read('sitemap.xml', tool)).toContain(`<lastmod>${today}</lastmod>`)
  })
})

describe('icons at crawlable URLs', () => {
  it('the files exist and are what they claim to be', () => {
    const png = readFileSync(join(LANDING, 'apple-touch-icon.png'))
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180])
    expect(read('favicon.svg')).toBe(read('public/skycord-icon.svg', ROOT))
    const ico = readFileSync(join(LANDING, 'favicon.ico'))
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 1])
  })

  it.each(['index.html', '404.html', 'changelog/index.html', 'roadmap/index.html'])('%s links them, with no data: icon', file => {
    const html = read(file)
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />')
    expect(html).toContain('<link rel="icon" sizes="any" href="/favicon.ico" />')
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
    expect(html).not.toMatch(/rel="icon"[^>]*href="data:/)
  })
})

describe('the home page says what Skycord is', () => {
  const html = read('index.html')
  it('puts the category in the title and the social titles', () => {
    expect(html).toContain('<title>Skycord — voice-first chat you can self-host</title>')
    expect(html).toContain('<meta property="og:title"        content="Skycord — voice-first chat you can self-host" />')
    expect(html).toContain('<meta name="twitter:title"       content="Skycord — voice-first chat you can self-host" />')
  })
  it('has one H1 that names it, and a plain first sentence', () => {
    expect(html.match(/<h1[ >]/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Voice-first chat you can host yourself\.<\/h1>/)
    expect(html).toContain('Skycord is a voice-first chat app for people who already know each other')
  })
})
