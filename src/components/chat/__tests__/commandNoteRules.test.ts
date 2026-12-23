import { describe, it, expect } from 'vitest'
import { createRefusalWindow } from '../commandNoteRules'

const clock = () => { let t = 1000; return { now: () => t, tick: (ms: number) => { t += ms } } }

describe('the refusal window', () => {
  it('takes a refusal inside 2.5 s of the command and not after', () => {
    const c = clock(); const w = createRefusalWindow(c.now)
    expect(w.accepts()).toBe(false)
    w.open(); c.tick(2499); expect(w.accepts()).toBe(true)
    c.tick(1); expect(w.accepts()).toBe(false)
  })
  it('a slow command: the window restarts when its answer arrives', () => {
    const c = clock(); const w = createRefusalWindow(c.now)
    w.open(); c.tick(3000)
    expect(w.accepts()).toBe(false)
    w.answered()
    c.tick(500); expect(w.accepts()).toBe(true)
  })
  it('a channel change closes it, so the old command is not refused in the new channel', () => {
    const c = clock(); const w = createRefusalWindow(c.now)
    w.open(); c.tick(100)
    w.close()
    expect(w.accepts()).toBe(false)
    w.answered(); expect(w.accepts()).toBe(false)
  })
  it('keeps a longer window for a pause or resume', () => {
    const c = clock(); const w = createRefusalWindow(c.now)
    w.open(6000); c.tick(5000); expect(w.accepts()).toBe(true)
  })
})
