// Writes the spring tokens in src/styles/tokens.css from src/motion/palette.json.
// Run after changing the palette:  node scripts/gen-spring-tokens.mjs
// Only the text between the `/* <block>:start */` and `/* <block>:end */`
// markers is replaced. springTokens.test.ts checks the result against
// src/motion/springs.ts, which is what keeps this formula and that one equal.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const palette = JSON.parse(readFileSync(root + 'src/motion/palette.json', 'utf8'))
const tokensPath = root + 'src/styles/tokens.css'

function springCurve({ stiffness, damping, mass = 1 }) {
  const w0 = Math.sqrt(stiffness / mass), z = damping / (2 * Math.sqrt(stiffness * mass))
  let T = z < 0.999 ? Math.log(500) / (z * w0) : z <= 1.001 ? 9 / w0 : Math.log(500) / (w0 * (z - Math.sqrt(z * z - 1)))
  T = Math.min(T, 3)
  const x = t => {
    if (z < 0.999) { const wd = w0 * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)) }
    if (z <= 1.001) return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
    const wd = w0 * Math.sqrt(z * z - 1); return 1 - Math.exp(-z * w0 * t) * (Math.cosh(wd * t) + (z * w0 / wd) * Math.sinh(wd * t))
  }
  const points = Array.from({ length: 65 }, (_, i) => (i === 64 ? 1 : x((i / 64) * T)))
  return { durationMs: Math.round(T * 1000), easing: `linear(${points.map(v => +v.toFixed(4)).join(', ')})` }
}

const kebab = n => n.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
const names = Object.keys(palette)
const curves = Object.fromEntries(names.map(n => [n, springCurve(palette[n])]))

const blocks = {
  'spring tokens': (indent) => names.flatMap(n => [
    `${indent}--spring-${kebab(n)}: ${curves[n].easing};`,
    `${indent}--spring-${kebab(n)}-dur: ${curves[n].durationMs}ms;`,
  ]),
  'spring durations reduced': (indent) => names.map(n => `${indent}--spring-${kebab(n)}-dur: ${Math.round(curves[n].durationMs / 2)}ms;`),
  'spring durations off': (indent) => names.map(n => `${indent}--spring-${kebab(n)}-dur: 1ms;`),
  'spring durations os': (indent) => names.map(n => `${indent}--spring-${kebab(n)}-dur: 1ms;`),
}

let css = readFileSync(tokensPath, 'utf8')
for (const [name, lines] of Object.entries(blocks)) {
  const re = new RegExp(`([ \\t]*)/\\* ${name}:start \\*/[\\s\\S]*?/\\* ${name}:end \\*/`)
  const m = css.match(re)
  if (!m) throw new Error(`tokens.css has no "${name}" markers`)
  const indent = m[1]
  css = css.replace(re, [`${indent}/* ${name}:start */`, ...lines(indent), `${indent}/* ${name}:end */`].join('\n'))
}
writeFileSync(tokensPath, css)
console.log(`wrote ${names.length} springs into tokens.css`)
