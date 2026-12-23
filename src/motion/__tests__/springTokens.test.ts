/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { PALETTE, springCurve, type PaletteName } from '../springs'

// CSS springs are tokens generated from the palette (scripts/gen-spring-tokens.mjs),
// so a CSS transition and a JS spring of the same name move identically and
// the duration test still sees tokens, never literals. This guards the copy:
// if the palette changes and nobody re-runs the generator, it fails here.
const css = readFileSync(resolve(__dirname, '../../styles/tokens.css'), 'utf8')
const kebab = (n: string) => n.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
const block = (name: string) => {
  const m = css.match(new RegExp(`/\\* ${name}:start \\*/([\\s\\S]*?)/\\* ${name}:end \\*/`))
  if (!m) throw new Error(`no ${name} block in tokens.css`)
  return m[1]
}
const prop = (text: string, p: string) => text.match(new RegExp(`${p}:\\s*([^;]+);`))?.[1].trim()

describe('spring tokens', () => {
  const names = Object.keys(PALETTE) as PaletteName[]

  it('has a curve and a duration for every palette spring', () => {
    const b = block('spring tokens')
    for (const n of names) {
      const c = springCurve(PALETTE[n])
      expect(prop(b, `--spring-${kebab(n)}`), n).toBe(c.easing)
      expect(prop(b, `--spring-${kebab(n)}-dur`), n).toBe(`${c.durationMs}ms`)
    }
  })

  it('halves the durations under the Reduced motion setting', () => {
    const b = block('spring durations reduced')
    expect(prop(b, '--spring-highlight-dur')).toBe(`${Math.round(springCurve(PALETTE.highlight).durationMs / 2)}ms`)
    for (const n of names) expect(prop(b, `--spring-${kebab(n)}-dur`), n).toMatch(/^\d+ms$/)
  })

  it('collapses the durations when motion is off or the OS asks for less', () => {
    for (const which of ['spring durations off', 'spring durations os']) {
      const b = block(which)
      for (const n of names) expect(prop(b, `--spring-${kebab(n)}-dur`), `${which} ${n}`).toBe('1ms')
    }
  })

  it('has a linger band for things that stay to be noticed', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--dur-linger:\s*1200ms/)
    expect(css).toMatch(/\[data-motion="reduced"\]\s*\{[^}]*--dur-linger:\s*600ms/)
  })
})
