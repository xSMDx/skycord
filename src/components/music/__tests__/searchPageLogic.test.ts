import { describe, it, expect } from 'vitest'
import {
  roomEscapeStep, escapeStep, createPaneScroll, libraryReturn, pageDirection, pageSwitchPlan, pinStyle, queueClick, scrollMemory, lostNote,
} from '../searchPageLogic'

describe('Escape on the search page', () => {
  it('clears text first, then goes back, and is not its business with no pane', () => {
    expect(escapeStep({ paneOpen: true, hasText: true })).toBe('clear')
    expect(escapeStep({ paneOpen: true, hasText: false })).toBe('back')
    expect(escapeStep({ paneOpen: false, hasText: true })).toBe('pass')
    expect(escapeStep({ paneOpen: false, hasText: false })).toBe('pass')
  })
})

describe('Escape on the Search page in the room', () => {
  it('clears text, goes back to the library while a bulk run is going, else is the room\'s', () => {
    expect(roomEscapeStep({ searching: true, hasText: true, running: false })).toBe('clear')
    expect(roomEscapeStep({ searching: true, hasText: true, running: true })).toBe('clear')
    expect(roomEscapeStep({ searching: true, hasText: false, running: true })).toBe('back')
    expect(roomEscapeStep({ searching: true, hasText: false, running: false })).toBe('pass')
    expect(roomEscapeStep({ searching: false, hasText: false, running: true })).toBe('pass')
  })
})

describe('the page switch', () => {
  it('slides in from -1 into Search (the top item) and +1 out of it', () => {
    expect(pageDirection(true)).toBe(-1)
    expect(pageDirection(false)).toBe(1)
  })
  it('is skipped on a phone', () => {
    expect(pageSwitchPlan({ phone: true, toSearch: true })).toBeNull()
    expect(pageSwitchPlan({ phone: false, toSearch: true })).toBe(-1)
    expect(pageSwitchPlan({ phone: false, toSearch: false })).toBe(1)
  })
  it('pins the leaving page to the slot it had, not its scroll height', () => {
    expect(pinStyle(678)).toEqual({ height: '678px', maxHeight: '678px', overflow: 'hidden' })
  })
})

describe('Queue while searching', () => {
  it('leaves Search and opens the drawer', () => {
    expect(queueClick({ searching: true, showQueue: false })).toEqual({ searching: false, showQueue: true })
    expect(queueClick({ searching: true, showQueue: true })).toEqual({ searching: false, showQueue: true })
  })
  it('toggles the drawer otherwise', () => {
    expect(queueClick({ searching: false, showQueue: false })).toEqual({ searching: false, showQueue: true })
    expect(queueClick({ searching: false, showQueue: true })).toEqual({ searching: false, showQueue: false })
  })
})

describe('the list position', () => {
  it('is remembered once and given back once', () => {
    const m = scrollMemory()
    expect(m.pending()).toBe(false)
    m.save(420)
    expect(m.pending()).toBe(true)
    expect(m.take()).toBe(420)
    expect(m.pending()).toBe(false)
    expect(m.take()).toBe(0)
  })
})

/** The sheet as createPaneScroll sees it, with a slide that ends when the test says. */
const sheetAt = (top: number) => {
  const body = { scrollTop: top }
  let held = 0
  const slides: (() => void)[] = []
  const pane = createPaneScroll({
    body: () => body,
    listHeight: () => 4000,
    hold: px => { held = px },
    slid: () => new Promise<void>(done => { slides.push(done) }),
    tick: () => Promise.resolve(),
  })
  const flush = () => new Promise(r => setTimeout(r, 0))
  return { body, pane, held: () => held, finish: async () => { slides.splice(0).forEach(f => f()); await flush() }, flush }
}

describe('a pane over the phone list', () => {
  it('opens at its own top and lets the list height go once the slide is done', async () => {
    const s = sheetAt(600)
    const released = s.pane.open(false)()
    expect(s.body.scrollTop).toBe(0)
    expect(s.held()).toBe(4000)
    await s.flush()
    await s.finish()
    await released
    expect(s.held()).toBe(0)
  })
  it('keeps the list\'s height and place when Back comes during the open slide', async () => {
    const s = sheetAt(600)
    const released = s.pane.open(false)()
    await s.flush()
    s.pane.back()
    await s.finish() // the cancelled slide settles after Back
    await released
    expect(s.held()).toBe(4000)
    expect(s.body.scrollTop).toBe(600)
  })
  it('a release belongs to the open that asked for it, not to a later one', async () => {
    const s = sheetAt(600)
    const first = s.pane.open(false)()
    await s.flush()
    s.pane.back()
    s.pane.closed()
    await s.flush()
    const second = s.pane.open(false)
    void second
    await s.finish()
    await first
    expect(s.held()).toBe(4000)
  })
  it('restores a pane that closed with no slide, and leaves the list its own height', async () => {
    const s = sheetAt(300)
    s.pane.open(false)
    s.pane.closed()
    await s.flush()
    expect(s.body.scrollTop).toBe(300)
    expect(s.held()).toBe(0)
  })
  it('keeps the first place when a second pane opens over an open one', async () => {
    const s = sheetAt(500)
    s.pane.open(false)
    s.pane.open(true)
    s.pane.back()
    await s.flush()
    expect(s.body.scrollTop).toBe(500)
  })
})

describe('coming back to the library from Search', () => {
  it('returns to its place, or keeps that place for when the queue drawer closes', () => {
    expect(libraryReturn(600, false)).toEqual({ scrollTop: 600, drawerKeeps: null })
    expect(libraryReturn(600, true)).toEqual({ scrollTop: 0, drawerKeeps: 600 })
  })
})

it('says it plainly when control is lost', () => {
  expect(lostNote('Chill')).toBe('You can no longer add songs to Chill.')
})

describe('a held Escape in the room', () => {
  const step = (searching: boolean, hasText: boolean, running: boolean, repeat: boolean) => roomEscapeStep({ searching, hasText, running, repeat })
  it('a repeated keydown never cancels a run, on the library or on an empty Search page', () => {
    expect(step(false, false, true, true)).toBe('hold')
    expect(step(true, false, true, true)).toBe('hold')
  })
  it('a second, separate press still reaches the run', () => expect(step(false, false, true, false)).toBe('pass'))
  it('with no run, or with text to clear, a repeat is as it was', () => {
    expect(step(false, false, false, true)).toBe('pass')
    expect(step(true, true, true, true)).toBe('clear')
  })
})
