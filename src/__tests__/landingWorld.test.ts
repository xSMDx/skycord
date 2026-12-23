/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, join } from 'path'
import vm from 'vm'

// The shared layer of the landing site (world.css and world.js): the night sky, the top bar,
// the phone menu, the button release and the one blur switch, used by the home page, the
// changelog, the roadmap and (inline) the 404. These tests pin what the pages rely on.

const LANDING = join(resolve(__dirname, '..', '..'), 'landing')
const read = (file: string) => readFileSync(join(LANDING, file), 'utf8')
const PAGES = ['index.html', 'changelog/index.html', 'roadmap/index.html']
const HREFS = ['#features', '#selfhost', '/roadmap/', '/changelog/', 'https://github.com/xSMDx/skycord']

/** The analytic spring from the taste skill's springs.md, sampled into CSS linear(). */
function springCurve(stiffness: number, damping: number, mass = 1) {
  const w0 = Math.sqrt(stiffness / mass), z = damping / (2 * Math.sqrt(stiffness * mass))
  let T = z < 0.999 ? Math.log(500) / (z * w0) : z <= 1.001 ? 9 / w0 : Math.log(500) / (w0 * (z - Math.sqrt(z * z - 1)))
  T = Math.min(T, 3)
  const x = (t: number) => {
    if (z < 0.999) { const wd = w0 * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)) }
    if (z <= 1.001) return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
    const wd = w0 * Math.sqrt(z * z - 1); return 1 - Math.exp(-z * w0 * t) * (Math.cosh(wd * t) + (z * w0 / wd) * Math.sinh(wd * t))
  }
  const pts = Array.from({ length: 65 }, (_, i) => (i === 64 ? 1 : x((i / 64) * T)))
  return { dur: `${Math.round(T * 1000)}ms`, easing: `linear(${pts.map(v => +v.toFixed(4)).join(', ')})` }
}

/** The declarations of the first rule whose selector is exactly this one. */
const rule = (css: string, selector: string): string => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`))
  return m ? m[1] : ''
}
const token = (css: string, name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim()

describe('pages load the shared layer', () => {
  for (const f of PAGES) {
    it(`${f} links world.css after site.css, and world.js`, () => {
      const html = read(f)
      expect(html).toMatch(/<link rel="stylesheet" href="\/?world\.css" \/>/)
      expect(html).toMatch(/<script src="\/?world\.js"><\/script>/)
      expect(html.indexOf('world.css')).toBeGreaterThan(html.indexOf('site.css'))
    })
  }
})

describe('the phone menu', () => {
  const menuOf = (html: string) => html.slice(html.indexOf('<details class="menu">'), html.indexOf('</details>'))

  it('is in the home top bar with the same five links as the bar', () => {
    const menu = menuOf(read('index.html'))
    expect(menu).toContain('aria-label="Menu"')
    for (const h of HREFS) expect(menu).toContain(`href="${h}"`)
  })

  it('opens and closes without script: it is a <details>', () => {
    for (const html of [read('index.html')]) {
      expect(html).toMatch(/<details class="menu"><summary class="menu-btn"/)
    }
  })
})

describe('world.css', () => {
  // Comments out, so a rule is found whatever is written above it.
  const css = read('world.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('has one blur switch that is off under reduced motion and reduced transparency', () => {
    expect(token(css, '--fx-blur')).toBe('4px')
    expect(css).toMatch(/@media[^{]*prefers-reduced-motion[^{]*\{[^@]*:root\s*\{[^}]*--fx-blur:\s*0(px)?/)
    expect(css).toMatch(/@media[^{]*prefers-reduced-transparency/)
  })

  it('carries the press-release and house-arrival springs from the palette, to the digit', () => {
    const press = springCurve(550, 30), arrive = springCurve(180, 21.5)
    expect(token(css, '--spring-press')).toBe(press.easing)
    expect(token(css, '--spring-press-dur')).toBe(press.dur)
    expect(token(css, '--spring-arrive')).toBe(arrive.easing)
    expect(token(css, '--spring-arrive-dur')).toBe(arrive.dur)
  })

  it('keeps the key sink instant and springs only the release', () => {
    expect(rule(css, '.btn:active')).toMatch(/transition:\s*none/)
    const base = rule(css, '.btn')
    expect(base).toMatch(/transition:[^;]*transform var\(--spring-press-dur\) var\(--spring-press\)/)
    expect(base).toMatch(/transition:[^;]*box-shadow var\(--spring-press-dur\) var\(--spring-press\)/)
  })

  it('takes the spring away from the release under reduced motion', () => {
    const reduced = css.slice(css.search(/@media[^{]*prefers-reduced-motion[^{]*\{\s*:root/))
    expect(rule(reduced, '.btn')).not.toMatch(/transform/)
  })

  it('has the night header, its stars and the cloud edge, and a fixed bar over them', () => {
    expect(css).toMatch(/\.c-night\s*\{/)
    expect(css).toMatch(/\.c-cloud-edge\s*\{/)
    expect(css).toMatch(/\.c-world::before,\s*\.c-night::before/)
    expect(css).toMatch(/\.topbar\.on-night/)
  })

  it('hides the menu button above 900px and the links below it', () => {
    expect(rule(css, '.menu')).toMatch(/display:\s*none/)
    expect(css).toMatch(/@media \(max-width: 900px\)\s*\{[^@]*\.menu\s*\{\s*display:\s*block/)
  })
})

describe('home.css no longer owns what world.css now does', () => {
  it('does not redefine the sky tokens, the stars or the bar', () => {
    const home = read('home.css')
    expect(home).not.toMatch(/--w1:\s*#/)
    expect(home).not.toMatch(/\.c-world::before/)
    expect(home).not.toMatch(/\.c-world \.topbar/)
    expect(read('world.css')).toMatch(/--w1:\s*#0a1a45/)
  })
})

describe('world.js', () => {
  const load = () => {
    const win: any = {}
    vm.runInNewContext(read('world.js'), { window: win })
    return win.SkycordWorld as {
      highlightBox: (item: any, group: any, pad?: any) => any
      springCurve: (stiffness: number, damping: number) => { durationMs: number; easing: string }
    }
  }

  it('loads in a bare sandbox (no document) and exposes the pure helper', () => {
    expect(typeof load().highlightBox).toBe('function')
  })

  it('places the highlight over the item, relative to its group', () => {
    const W = load()
    expect(W.highlightBox({ left: 40, top: 10, width: 60, height: 30 }, { left: 20, top: 0 }))
      .toEqual({ x: 20, y: 10, w: 60, h: 30 })
  })

  it('samples a palette spring the same way the CSS tokens were sampled', () => {
    const c = load().springCurve(550, 30), want = springCurve(550, 30)
    expect(c.easing).toBe(want.easing)
    expect(`${c.durationMs}ms`).toBe(want.dur)
  })

  it('grows the highlight by a padding on each side', () => {
    const W = load()
    expect(W.highlightBox({ left: 40, top: 10, width: 60, height: 44 }, { left: 20, top: 0 }, { x: 12, y: -4 }))
      .toEqual({ x: 8, y: 14, w: 84, h: 36 })
  })
})

/* ── Home: the panel rhythm and the hero's springs ───────────────────── */
const TITLES = [
  'Pick up when the crew calls', "Show them, don't describe it", "Sound like you're in the room",
  'Press play for the whole call', 'Make it look like yours', 'Kind to an older PC',
  'Answer without typing a word', "Know why it's being weird", 'Or run the whole thing yourself',
]

/** The whole `<div class="name">…</div>`, found by counting the divs inside it. */
function divBlock(html: string, name: string): string {
  const start = html.indexOf(`<div class="${name}">`)
  if (start < 0) return ''
  const tags = /<div\b|<\/div>/g
  tags.lastIndex = start
  let depth = 0
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[0] === '</div>' ? -1 : 1
    if (depth === 0) return html.slice(start, tags.lastIndex)
  }
  return ''
}
const titlesIn = (html: string) => [...html.matchAll(/<h2 class="c-h2">([^<]+)<\/h2>/g)].map(m => m[1])
const panelTags = (html: string) => [...html.matchAll(/<article class="c-panel"[^>]*>/g)].map(m => m[0])

describe('home: nine panels in the new rhythm', () => {
  const html = read('index.html')
  const features = html.slice(html.indexOf('<section class="c-panels"'), html.indexOf('<section class="c-end"'))

  it('keeps the nine titles in their order', () => {
    expect(panelTags(features)).toHaveLength(9)
    expect(titlesIn(features)).toEqual(TITLES)
  })

  it('pairs noise with listening together, and squares off the four that follow', () => {
    expect(titlesIn(divBlock(features, 'c-pair'))).toEqual(TITLES.slice(2, 4))
    expect(titlesIn(divBlock(features, 'c-quad'))).toEqual(TITLES.slice(4, 8))
  })

  it('sizes calls, sharing and self-hosting wide, the rest half, and never flips a half', () => {
    const tags = panelTags(features)
    expect(tags.map(t => t.match(/data-size="(\w+)"/)?.[1]))
      .toEqual(['wide', 'wide', 'half', 'half', 'half', 'half', 'half', 'half', 'wide'])
    for (const t of tags.slice(2, 8)) expect(t).not.toContain('data-flip')
  })

  // The colours the panels had before; each light stop steps down so the demo stands out.
  const BEFORE: Record<string, string> = { blue: '#2a5bd6', violet: '#5a3fd2', green: '#0c7050', magenta: '#a3236a' }
  const lin = (c: number) => (c <= 0.04045 * 255 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
  const lum = (rgb: number[]) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

  it('darkens each light stop and keeps the body text readable on it', () => {
    const css = read('home.css')
    for (const [tone, was] of Object.entries(BEFORE)) {
      const sel = tone === 'blue' ? '\\.c-panel\\s*' : `\\.c-panel\\[data-tone="${tone}"\\]\\s*`
      const now = css.match(new RegExp(`${sel}\\{[^}]*?--pa:\\s*(#[0-9a-f]{6})`))?.[1] ?? ''
      expect(now, `${tone} has a light stop`).not.toBe('')
      expect(lum(rgb(now)), `${tone} is darker than it was`).toBeLessThan(lum(rgb(was)))
      const text = rgb(now).map(c => 255 * 0.88 + c * 0.12)   // --on-world-2 over the stop
      expect((lum(text) + 0.05) / (lum(rgb(now)) + 0.05), `${tone} text contrast`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps three of the six characters in the hero on a phone', () => {
    const phone = read('home.css').split('@media (max-width: 760px)')[1].split('@media')[0]
    expect(phone).toMatch(/\.c-scene \.pc-chat,\s*\.c-scene \.pc-star,\s*\.c-scene \.pc-heart\s*\{\s*display:\s*none/)
  })
})

describe('home: the hero and panels arrive on the house springs', () => {
  const js = read('site-motion.js')

  it('has no timeline or exponential easing left', () => {
    expect(js).not.toMatch(/createTimeline|outExpo|splitText/)
  })

  it('uses the house arrival, and the expressive one for the crew', () => {
    expect(js).toContain('stiffness: 180, damping: 21.5')
    expect(js).toContain('stiffness: 250, damping: 19')
  })

  it('takes its blur from the one switch, and always takes it off again', () => {
    expect(js).toContain("getPropertyValue('--fx-blur')")
    expect(js).toMatch(/el\.style\.filter = ''/)
    expect(read('home.css').split('@media print')[1].split('@media')[0]).toContain('filter: none !important')
  })
})

/* ── The 404: one file that needs nothing but the fonts ──────────────── */
describe('404', () => {
  const html = read('404.html')

  it('offers Home, Download, Changelog and Roadmap', () => {
    const hrefs = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(m => m[1])
    expect(hrefs).toEqual(['/', 'https://github.com/xSMDx/skycord-desktop-releases/releases/latest', '/changelog/', '/roadmap/'])
  })

  it('renders the same at any depth: every address is absolute', () => {
    const addresses = [
      ...[...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(m => m[1]),
      ...[...html.matchAll(/url\(\s*['"]?([^'")]+)/g)].map(m => m[1]),
    ]
    expect(addresses.length).toBeGreaterThan(4)
    for (const a of addresses) expect(a).toMatch(/^(\/|https:\/\/)/)
  })

  it('loads no stylesheet and no script', () => {
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"|<script/)
  })

  it('brings the ghost in on the expressive spring, and holds still when asked', () => {
    const c = springCurve(250, 19)
    expect(html).toContain(`--spring-ghost: ${c.easing};`)
    expect(html).toContain(`--spring-ghost-dur: ${c.dur};`)
    const reduced = html.split('@media (prefers-reduced-motion: reduce)')[1].split('</style>')[0]
    expect(reduced).toMatch(/\.ghost[^{]*\{[^}]*animation:\s*none/)
  })
})

describe('home: panel copy styles stay out of the demos', () => {
  it('styles only the paragraph beside a demo, never one inside it', () => {
    const css = read('home.css')
    expect(css).not.toMatch(/\.c-panel(\[[^\]]*\])? p\b/)
    expect(css).toMatch(/\.c-panel-copy p\s*\{[^}]*font-size:\s*18px/)
  })

  it('gives the noise waveform the height a half panel has to spare', () => {
    expect(read('home.css')).toMatch(/\.c-panel\[data-size="half"\] \.wave canvas\s*\{\s*height:\s*220px/)
  })
})

describe('press lands at once and springs back', () => {
  for (const [file, sel] of [['pages.css', '.rel-toggle'], ['home.css', '.term-copy']] as const) {
    it(`${sel} has no transition on the way down and releases on the press spring`, () => {
      const css = read(file)
      const esc = sel.replace('.', '\\.')
      expect(css).toMatch(new RegExp(esc + ':active\\s*\\{[^}]*transition:\\s*none'))
      expect(css).toMatch(new RegExp(esc + '\\s*\\{[^}]*transform var\\(--spring-press-dur\\) var\\(--spring-press\\)'))
    })
  }
})

describe('the spring release reaches the buttons', () => {
  it('is not re-timed by a stylesheet loaded after world.css', () => {
    for (const page of ['index.html', 'changelog/index.html', 'roadmap/index.html']) {
      const sheets = [...read(page).matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1].replace(/^(\.\.\/|\/)/, ''))
      const after = sheets.slice(sheets.findIndex(s => s.endsWith('world.css')) + 1)
      for (const sheet of after) expect(read(sheet), `${sheet} on ${page}`).not.toMatch(/\.btn\s*\{[^}]*transition:[^;}]*transform/)
    }
  })

  it('leaves the install copy button still under reduced motion', () => {
    const reduce = read('home.css').match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/)![0]
    expect(reduce).toMatch(/\.term-copy\s*\{\s*transition:(?![^;}]*transform)[^;}]*;\s*\}/)
  })
})
