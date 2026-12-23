/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve, relative, sep } from 'path'

// S-03 (owner-approved): one spinner. Thirteen files each carried their own
// copy of a full turn under seven names; there is one keyframe now.
const SRC = resolve(__dirname, '../..')
const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  if (n === '__tests__' || n === 'node_modules') return []
  const p = join(dir, n)
  return statSync(p).isDirectory() ? walk(p) : /\.(vue|css)$/.test(n) ? [p] : []
})

describe('one spinner', () => {
  it('has exactly one keyframe that is just a full turn, in style.css', () => {
    const turns: string[] = []
    for (const f of walk(SRC)) {
      for (const m of readFileSync(f, 'utf8').matchAll(/@keyframes\s+([\w-]+)\s*\{\s*(?:to|100%)\s*\{\s*transform:\s*rotate\(360deg\);?\s*\}\s*\}/g)) {
        turns.push(`${relative(SRC, f).split(sep).join('/')}:${m[1]}`)
      }
    }
    expect(turns).toEqual(['style.css:spin'])
  })
  it('keeps spinners turning under the motion switches', () => {
    expect(readFileSync(join(SRC, 'styles/tokens.css'), 'utf8')).toMatch(/:root\[data-motion="off"\] \.spin,/)
  })
})
