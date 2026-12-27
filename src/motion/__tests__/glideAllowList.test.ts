/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { resolve, join, relative, sep } from 'path'

// Height and width animation makes the browser redo layout every frame, which
// noLayoutAnimation.test.ts bans in CSS. The owner approved exactly five
// places where the smoother glide is worth it (category fold N-06, member list
// N-07, tab panels K-04, the letter widths of a swapping status label S-01,
// picked in pass 3, and the gap a removed link card leaves, the fourth named
// exception in DESIGN.md, 2026-12-27). Those go through glideHeight / glideWidth, and this
// test keeps the list from growing quietly: a new caller has to be added here,
// next to its reason, and has to say why in a `layout glide:` comment.
//
// One more size follows the pointer instead of a tween: the slider thumb, a
// circle at rest that opens into a pill holding the value while it is held
// (owner's pick, 2026-12-13). The pointer can reverse it at any moment, so it
// runs on a spring that keeps its velocity (createSpring), not on
// glideWidth. It is out of flow, so nothing around it moves, and it is named
// here so the exception stays one.
const SRC = resolve(__dirname, '../..')
const ALLOWED = ['views/ChatApp.vue', 'components/ui/AnimatedTabs.vue', 'components/ui/SwapText.vue', 'components/chat/LinkPreviews.vue']

const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  if (name === '__tests__' || name === 'node_modules') return []
  const p = join(dir, name)
  return statSync(p).isDirectory() ? filesUnder(p) : /\.(vue|ts)$/.test(name) ? [p] : []
})

const callers = () => filesUnder(SRC)
  .map(f => ({ rel: relative(SRC, f).split(sep).join('/'), text: readFileSync(f, 'utf8') }))
  .filter(f => !f.rel.startsWith('motion/'))
  .filter(f => /\bglide(Height|Width)\b/.test(f.text))

describe('layout glides', () => {
  it('reads the source it checks', () => {
    expect(filesUnder(SRC).length).toBeGreaterThan(50)
  })

  it('happen only in the approved places', () => {
    for (const f of callers()) expect(ALLOWED, f.rel).toContain(f.rel)
  })

  it('name the slider thumb, the one size that follows a spring', () => {
    const slider = readFileSync(resolve(SRC, 'components/ui/SpringSlider.vue'), 'utf8')
    expect(slider).toMatch(/\/\/ layout glide: slider thumb \(owner's pick, 2026-12-13\)/)
  })

  it('say why next to every use', () => {
    for (const f of callers()) {
      const lines = f.text.split('\n')
      lines.forEach((line, i) => {
        if (!/\bglide(Height|Width)\(/.test(line)) return
        const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n')
        expect(near, `${f.rel}:${i + 1}`).toMatch(/layout glide:/)
      })
    }
  })
})
