/// <reference types="node" />
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, mkdtempSync, cpSync } from 'fs'
import { execFileSync } from 'child_process'
import { tmpdir } from 'os'
import { resolve, join } from 'path'
import vm from 'vm'

// The changelog, roadmap and top bar are pure string functions in landing/render.js,
// shared by the browser and by build-landing.mjs (which runs them in a bare vm sandbox).
// These tests load them the same way, so what passes here is what the deploy renders.

const LANDING = join(resolve(__dirname, '..', '..'), 'landing')
const read = (file: string) => readFileSync(join(LANDING, file), 'utf8')

const load = () => {
  const win: any = {}
  vm.runInNewContext(read('content.js'), { window: win })
  const mod: any = { exports: {} }
  vm.runInNewContext(read('render.js'), { module: mod })
  return { R: mod.exports, releases: win.SKYCORD_RELEASES as any[], roadmap: win.SKYCORD_ROADMAP as any[] }
}
const KINDS = ['add', 'imp', 'fix']

describe('changelog helpers', () => {
  const { R } = load()

  it('turns a version into an anchor id', () => {
    expect(R.relId('v0.24.0')).toBe('v0-24-0')
    expect(R.relId('v0.9.12')).toBe('v0-9-12')
  })

  it('counts the changes by kind, in a fixed order, leaving out the empty kinds', () => {
    const items = [
      ...Array.from({ length: 12 }, () => ['add', 'x']),
      ['imp', 'x'],
      ['fix', 'x'], ['fix', 'x'],
    ]
    expect(R.countLine(items)).toBe('15 changes: 12 added, 1 improved, 2 fixed')
    expect(R.countLine([['fix', 'x']])).toBe('1 change: 1 fixed')
    expect(R.countLine([['add', 'x'], ['fix', 'x']])).toBe('2 changes: 1 added, 1 fixed')
  })

  it('says which release is the latest, and leaves the count to the lede', () => {
    const { R, releases } = load()
    expect(R.glance(releases)).toBe(`Latest ${releases[0].v}, ${releases[0].date}`)
    expect(R.changelogLede(releases)).toContain(`${releases.length} releases`)
  })
})

describe('changelog markup', () => {
  const { R, releases } = load()
  const html: string = R.changelog(releases)
  const ids = [...html.matchAll(/<li class="rel"[^>]*\bid="([^"]+)"/g)].map(m => m[1])

  it('gives every release a unique anchor id on its list item', () => {
    expect(ids).toEqual(releases.map(r => R.relId(r.v)))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('lists the kinds each release carries, so a filter can hide the rest', () => {
    const attrs = [...html.matchAll(/<li class="rel"[^>]*\bdata-kinds="([^"]*)"/g)].map(m => m[1])
    expect(attrs).toEqual(releases.map(r => KINDS.filter(k => r.items.some((i: string[]) => i[0] === k)).join(' ')))
  })

  it('opens only the newest release', () => {
    expect(html.match(/data-open/g)!.length).toBe(1)
    expect(html).toMatch(/<li class="rel"[^>]*data-open[^>]*>/)
    expect(html.indexOf('data-open')).toBeLessThan(html.indexOf(`id="${ids[1]}"`))
  })

  it('carries a count line and a copy-link anchor per release', () => {
    expect(html).toContain(R.countLine(releases[0].items))
    const links = [...html.matchAll(/<a [^>]*data-copy-link[^>]*href="#([^"]+)"|<a [^>]*href="#([^"]+)"[^>]*data-copy-link/g)]
    expect(links.map(m => m[1] || m[2])).toEqual(ids)
  })

  it('has the filter, expand-all and a version index, all plain markup', () => {
    expect(html).toContain('class="log-tools"')
    for (const k of ['all', ...KINDS]) expect(html).toContain(`data-kind="${k}"`)
    const index = html.slice(html.indexOf('class="log-index"'))
    for (const id of ids) expect(index).toContain(`href="#${id}"`)
  })

  it('keeps every release title and change in the markup, filter or not', () => {
    for (const r of releases) {
      expect(html).toContain(r.title)
      expect(html).toContain(r.items[0][1].slice(0, 40))
    }
  })
})

describe('roadmap markup', () => {
  const { R, roadmap } = load()
  const html: string = R.roadmap(roadmap)
  const stages = [...new Set(roadmap.map(c => c.stage))]

  it('still carries every card title', () => {
    for (const c of roadmap) expect(html).toContain(c.title)
  })

  it('has a chip per stage whose number is that stage\'s card count', () => {
    for (const st of stages) {
      const n = roadmap.filter(c => c.stage === st).length
      expect(html).toMatch(new RegExp(`href="#stage-${st}"[^>]*>[^<]*<span class="n">${n}</span>`))
      expect(html).toContain(`id="stage-${st}"`)
    }
  })

  it('folds "Live now" away until asked, without hiding it from a crawler', () => {
    expect(html).toMatch(/<details class="stage-fold"[^>]*id="stage-shipped"|<details class="stage-fold" id="stage-shipped"/)
    expect(html).not.toMatch(/<details class="stage-fold"[^>]*\bopen/)
    expect(html).toContain(roadmap.find(c => c.stage === 'shipped').title)
  })
})

describe('top bar', () => {
  const { R } = load()
  const html: string = R.topbar('changelog')
  const HREFS = ['/#features', '/#selfhost', '/roadmap/', '/changelog/', 'https://github.com/xSMDx/skycord']

  it('keeps the five links in the bar', () => {
    const nav = html.slice(html.indexOf('<nav class="links"'), html.indexOf('</nav>'))
    for (const h of HREFS) expect(nav).toContain(`href="${h}"`)
    expect(nav.match(/aria-current="page"/g)!.length).toBe(1)
  })

  it('has a menu for a phone, with the same five links and one current page', () => {
    expect(html).toContain('<details class="menu">')
    const menu = html.slice(html.indexOf('<details class="menu">'), html.indexOf('</details>'))
    for (const h of HREFS) expect(menu).toContain(`href="${h}"`)
    expect(menu.match(/aria-current="page"/g)!.length).toBe(1)
    expect(menu).toContain('aria-label="Menu"')
  })
})

describe('the inner pages as deployed', () => {
  let out: string
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'landing-pages-'))
    cpSync(LANDING, out, { recursive: true })
    execFileSync('node', [join(LANDING, 'build-landing.mjs'), out], { stdio: 'pipe' })
  })
  const built = (file: string) => readFileSync(join(out, file), 'utf8')

  it('says how many releases there are and the latest one, in the raw HTML', () => {
    const { R, releases } = load()
    expect(built('changelog/index.html')).toContain(`id="changelog-glance">${R.glance(releases)}</p>`)
  })

  it('has every release anchor and its kinds in the raw HTML', () => {
    const { releases } = load()
    const html = built('changelog/index.html')
    expect(html.match(/<li class="rel"/g)!.length).toBe(releases.length)
    expect(html.match(/data-kinds="/g)!.length).toBe(releases.length)
  })

  it('both pages have the night header, the cloud edge and the bar over the sky', () => {
    for (const f of ['changelog/index.html', 'roadmap/index.html']) {
      const html = built(f)
      expect(html).toContain('class="page-hero c-night"')
      expect(html).toContain('class="c-cloud-edge"')
      expect(html).toContain('class="topbar on-night"')
      expect(html.indexOf('/world.js')).toBeLessThan(html.indexOf('/pages.js'))
    }
  })

  it('keeps the filter out of sight until scripts run, and hidden rows really hidden', () => {
    const css = read('pages.css')
    expect(css).toMatch(/\.log-tools\s*\{[^}]*display:\s*none/)
    expect(css).toMatch(/\.js \.log-tools\s*\{[^}]*display:\s*flex/)
    // .rel and .ch are grids, which beat the hidden attribute unless said otherwise.
    expect(css).toMatch(/\.rel\[hidden\],\s*\.ch\[hidden\][^{]*\{[^}]*display:\s*none/)
  })
})

describe('the changelog without scripts', () => {
  it('shows every change, and no button that would do nothing', () => {
    const css = read('pages.css')
    expect(css).toMatch(/html:not\(\.js\) \.changes-wrap\s*\{[^}]*grid-template-rows:\s*1fr/)
    expect(css).toMatch(/html:not\(\.js\) \.rel-toggle\s*\{[^}]*display:\s*none/)
    // Said in the head, so a visitor with scripts never sees them all open first.
    expect(read('changelog/index.html').split('</head>')[0]).toContain("document.documentElement.classList.add('js')")
  })
})

describe('the copy-link control', () => {
  it('is named by the words it shows, so it can be clicked by voice', () => {
    expect(read('render.js')).toContain(`aria-label="Copy link to ' + r.v + '"><span>Copy link</span>`)
  })
})
