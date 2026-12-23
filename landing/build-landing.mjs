#!/usr/bin/env node
/**
 * Deploy-time steps for the landing site that a plain rsync cannot do.
 *
 *     node ~/sykord/landing/build-landing.mjs /var/www/skycord.xyz
 *
 * Run it after the rsync and before stamp-assets.mjs, against the DEPLOYED
 * copy, so nothing generated is committed. It does two things:
 *
 * 1. Pre-renders /changelog/ and /roadmap/. Both used to be a 1.8 KB shell
 *    that content.js and pages.js filled in with JavaScript, which crawlers
 *    that do not run scripts (most AI crawlers) read as an empty page. The
 *    markup comes from render.js, the same functions the browser uses, so the
 *    pre-rendered page and the client-rendered one cannot drift. In a browser
 *    nothing changes: pages.js sees the hosts already filled and leaves them.
 *
 * 2. Writes <lastmod> in sitemap.xml from git: the date of the last commit
 *    that touched what each URL is made of. Outside a git checkout it falls
 *    back to today's date, which is what "modified at deploy" means.
 *
 * Idempotent: running it again produces the same files. The source files in
 * the repository carry an empty <!--ssr--> marker where the content goes.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { execFileSync } from 'child_process'
import { join, resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import vm from 'vm'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(process.argv[2] || '.')
if (!existsSync(join(root, 'index.html'))) {
  console.error(`build-landing: ${root} does not look like the landing site (no index.html)`)
  process.exit(1)
}

// content.js and render.js are browser scripts: run them in a sandbox.
const load = (file, sandbox) => vm.runInNewContext(readFileSync(join(here, file), 'utf8'), sandbox)
const win = {}
load('content.js', { window: win })
const mod = { exports: {} }
load('render.js', { module: mod })
const R = mod.exports
const releases = win.SKYCORD_RELEASES || []
const roadmap = win.SKYCORD_ROADMAP || []
if (!releases.length || !roadmap.length) {
  console.error('build-landing: content.js produced no releases or no roadmap')
  process.exit(1)
}

/** Replace the content between <!--ssr--> and <!--/ssr--> inside the element with this id. */
const fillHost = (html, id, inner, file) => {
  const re = new RegExp(`(id="${id}">)<!--ssr-->(?:[\\s\\S]*?<!--/ssr-->)?`)
  if (!re.test(html)) throw new Error(`build-landing: ${file} has no <!--ssr--> marker in #${id}`)
  return html.replace(re, (_, open) => `${open}<!--ssr-->${inner}<!--/ssr-->`)
}

let written = 0
const page = (file, active, feedId, feed, extra = (h) => h) => {
  const p = join(root, file)
  let html = readFileSync(p, 'utf8')
  html = fillHost(html, 'topbar', R.topbar(active), file)
  html = fillHost(html, feedId, feed, file)
  html = fillHost(html, 'foot', R.footer(), file)
  html = extra(html)
  writeFileSync(p, html)
  written++
}

page('changelog/index.html', 'changelog', 'changelog-feed', R.changelog(releases),
  (h) => h.replace(/(id="changelog-lede">)[^<]*(<\/p>)/, (_, a, b) => a + R.changelogLede(releases) + b)
    .replace(/(id="changelog-glance">)[^<]*(<\/p>)/, (_, a, b) => a + R.glance(releases) + b))
page('roadmap/index.html', 'roadmap', 'roadmap-feed', R.roadmap(roadmap))

// ── sitemap.xml ────────────────────────────────────────────────────────
const today = new Date().toISOString().slice(0, 10)
const lastCommit = (...paths) => {
  try {
    const out = execFileSync('git', ['-C', here, 'log', '-1', '--format=%cs', '--', ...paths],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : today
  } catch { return today }
}
const made = {
  'https://skycord.xyz/': lastCommit('.', ':(exclude)sitemap.xml', ':(exclude)llms.txt', ':(exclude)robots.txt'),
  'https://skycord.xyz/changelog/': lastCommit('content.js', 'render.js', 'pages.js', 'pages.css', 'world.css', 'world.js', 'changelog/index.html'),
  'https://skycord.xyz/roadmap/': lastCommit('content.js', 'render.js', 'pages.js', 'pages.css', 'world.css', 'world.js', 'roadmap/index.html'),
}
const smPath = join(root, 'sitemap.xml')
let xml = readFileSync(smPath, 'utf8')
for (const [loc, date] of Object.entries(made)) {
  const re = new RegExp(`(<loc>${loc.replace(/[./]/g, '\\$&')}</loc>\\s*<lastmod>)[^<]*(</lastmod>)`)
  if (!re.test(xml)) throw new Error(`build-landing: sitemap.xml has no <lastmod> for ${loc}`)
  xml = xml.replace(re, `$1${date}$2`)
}
writeFileSync(smPath, xml)

console.log(`build-landing: ${written} pages pre-rendered (${releases.length} releases, ${roadmap.length} roadmap cards), sitemap lastmod set`)
for (const [loc, date] of Object.entries(made)) console.log(`   ${date}  ${loc}`)
