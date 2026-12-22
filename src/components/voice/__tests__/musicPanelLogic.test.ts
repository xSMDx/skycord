import { describe, it, expect } from 'vitest'
import { createPushPark, nowLine, coverPathToLoad, coverToShow } from '../musicPanelLogic'

/** A promise the test settles by hand. */
const gate = () => { let go!: () => void; const p = new Promise<void>(r => { go = r }); return { p, go } }
const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

const setup = () => {
  const log: string[] = []
  const st = { openId: null as string | null, parked: false, settle: gate(), openGate: gate() }
  const park = createPushPark({
    open: async (id, from) => { log.push(`open ${id} ${from}`); st.openId = id; await st.openGate.p },
    back: () => { log.push('back'); st.openId = null },
    settled: () => st.settle.p,
    openId: () => st.openId,
    setParked: v => { st.parked = v; log.push(`parked ${v}`) },
  })
  return { park, st, log }
}

describe('the parked list: hidden only after the push, shown before any move', () => {
  it('opens with the id and the element it came from', async () => {
    const { park, st, log } = setup()
    st.openGate.go(); st.settle.go()
    await park.openCard('c1', 'row-button' as never)
    expect(log).toContain('open c1 row-button')
  })

  it('does not hide the list while the push is moving, and hides it when the move ends', async () => {
    const { park, st } = setup()
    const done = park.openCard('c1', 'b' as never)
    st.openGate.go(); await tick()
    expect(st.parked).toBe(false)
    st.settle.go(); await done
    expect(st.parked).toBe(true)
  })

  it('shows the list first thing, before the push starts', async () => {
    const { park, st, log } = setup()
    st.parked = true
    st.openGate.go(); st.settle.go()
    await park.openCard('c1', 'b' as never)
    expect(log.indexOf('parked false')).toBeLessThan(log.indexOf('open c1 b'))
  })

  it('goBack shows the list and calls back(), in that order', async () => {
    const { park, st, log } = setup()
    st.openGate.go(); st.settle.go()
    await park.openCard('c1', 'b' as never)
    log.length = 0
    park.goBack()
    expect(log).toEqual(['parked false', 'back'])
    expect(st.parked).toBe(false)
  })

  it('a push cut short by a back never hides the list afterwards', async () => {
    const { park, st } = setup()
    const done = park.openCard('c1', 'b' as never)
    st.openGate.go(); await tick()
    park.goBack()
    st.settle.go(); await done
    expect(st.parked).toBe(false)
  })

  it('a push cut short by another open does not hide the list for the first one', async () => {
    const { park, st } = setup()
    const first = park.openCard('c1', 'b' as never)
    st.openGate.go(); await tick()
    const second = park.openCard('c2', 'b' as never)
    st.settle.go(); await first
    // the second push is still the one running: its settle has also resolved,
    // so only the second may hide it, and only for the channel that is open.
    await second
    expect(st.openId).toBe('c2')
    expect(st.parked).toBe(true)
  })

  it('does not hide the list when the card it opened is no longer the open one', async () => {
    const { park, st } = setup()
    const done = park.openCard('c1', 'b' as never)
    st.openGate.go(); await tick()
    st.openId = null // closed under it, without going through goBack
    st.settle.go(); await done
    expect(st.parked).toBe(false)
  })
})

describe('the parked list: a move cut short forgets itself', () => {
  it('the first push of the same channel does not hide the list while the second is still moving', async () => {
    const log: string[] = []
    const settles = [gate(), gate()]
    let n = 0
    let parked = false
    const park = createPushPark({
      open: async () => {},
      back: () => {},
      settled: () => settles[n++].p,
      openId: () => 'c1',
      setParked: v => { parked = v; log.push(String(v)) },
    })
    const first = park.openCard('c1', 'b' as never)
    await tick()
    const second = park.openCard('c1', 'b' as never)
    await tick()
    settles[0].go(); await first
    expect(parked).toBe(false)
    settles[1].go(); await second
    expect(parked).toBe(true)
  })
})

describe('the second line', () => {
  it('is title and artist', () => {
    expect(nowLine({ title: 'Song', artist: 'Band' }, false)).toBe('Song · Band')
  })
  it('is the title alone without an artist', () => {
    expect(nowLine({ title: 'Song', artist: null }, false)).toBe('Song')
    expect(nowLine({ title: 'Song', artist: '' }, false)).toBe('Song')
  })
  it('says Paused first while it is held, and only then', () => {
    expect(nowLine({ title: 'Song', artist: 'Band' }, true)).toBe('Paused · Song · Band')
    expect(nowLine({ title: 'Song', artist: 'Band' }, false)).not.toContain('Paused')
  })
  it('names a link without a title, and an empty channel', () => {
    expect(nowLine({ title: null, artist: 'x' }, false)).toBe('A linked track')
    expect(nowLine(null, false)).toBe('Nothing playing')
    expect(nowLine(null, true)).toBe('Paused · Nothing playing')
  })
})

describe('the cover', () => {
  it('asks for a private music db picture only once the row is on screen and has no inline cover', () => {
    expect(coverPathToLoad(true, null, '/p')).toBe('/p')
    expect(coverPathToLoad(false, null, '/p')).toBeNull()
    expect(coverPathToLoad(true, 'data:x', '/p')).toBeNull()
    expect(coverPathToLoad(true, '', '/p')).toBe('/p')
  })
  it('shows the inline cover, else a loaded picture, else nothing', () => {
    expect(coverToShow('data:x', 'blob:y', 'ready')).toBe('data:x')
    expect(coverToShow(null, 'blob:y', 'ready')).toBe('blob:y')
    expect(coverToShow(null, null, 'none')).toBeNull()
    expect(coverToShow(null, 'blob:y', 'none')).toBeNull()
  })
  it('an empty-string cover does not hide a loaded picture', () => {
    expect(coverToShow('', 'blob:y', 'ready')).toBe('blob:y')
  })
})

import { channelMenuItems, closeCopy, menuAnchorFor } from '../musicPanelLogic'

describe('the row menu: what each person is offered', () => {
  const all = { name: 'Chill', paused: false, pausable: true, pausePending: false, canControl: true, canSkip: true, canClose: true }
  const calls: string[] = []
  const acts = { pause: () => calls.push('pause'), resume: () => calls.push('resume'), skip: () => calls.push('skip'), add: () => calls.push('add'), close: () => calls.push('close') }
  const labels = (i: Parameters<typeof channelMenuItems>[0]): string[] =>
    channelMenuItems(i, acts).map(x => ('sep' in x ? '---' : 'label' in x ? x.label : '?'))

  it('a person who controls the channel: pause, skip, add, then close apart', () => {
    expect(labels(all)).toEqual(['Pause for everyone', 'Skip', 'Add a link…', '---', 'Close for everyone…'])
  })
  it('says Resume while it is held', () => {
    expect(labels({ ...all, paused: true })[0]).toBe('Resume for everyone')
  })
  it('leaves Pause out where the music service cannot pause', () => {
    expect(labels({ ...all, pausable: false })).toEqual(['Skip', 'Add a link…', '---', 'Close for everyone…'])
  })
  it('a listener with no rights has no menu at all', () => {
    expect(channelMenuItems({ ...all, canControl: false, canSkip: false, canClose: false }, acts)).toEqual([])
  })
  it('skip only: just Skip, no separator', () => {
    expect(labels({ ...all, canControl: false, canClose: false })).toEqual(['Skip'])
  })
  it('close only: just Close, no separator', () => {
    expect(labels({ ...all, canControl: false, canSkip: false })).toEqual(['Close for everyone…'])
  })
  it('dims Pause while a pause is on its way, and marks Close as destructive', () => {
    const items = channelMenuItems({ ...all, pausePending: true }, acts)
    const pause = items[0] as { disabled?: boolean }
    expect(pause.disabled).toBe(true)
    const close = items[items.length - 1] as { danger?: boolean }
    expect(close.danger).toBe(true)
    expect((channelMenuItems(all, acts)[0] as { disabled?: boolean }).disabled).toBeFalsy()
  })
  it('each item runs its own action; Close only asks (the confirm does the closing)', () => {
    calls.length = 0
    for (const it of channelMenuItems(all, acts)) if ('onSelect' in it) void it.onSelect?.()
    expect(calls).toEqual(['pause', 'skip', 'add', 'close'])
  })
})

describe('the close confirm and the menu anchor', () => {
  it('names the channel and what stops', () => {
    expect(closeCopy('Chill')).toEqual({
      title: 'Close Chill for everyone?',
      message: 'It stops for everyone listening and drops its queue.',
      confirm: 'Close for everyone',
    })
  })
  const target = { getBoundingClientRect: () => ({ left: 10, bottom: 50 }) }
  it('a mouse event anchors where it happened', () => {
    const ev = { type: 'contextmenu', detail: 0, clientX: 7, clientY: 9, currentTarget: target, preventDefault() {}, stopPropagation() {} }
    expect(menuAnchorFor(ev)).toBe(ev)
  })
  it('a keyboard click (0,0) hangs the menu off the control', () => {
    const ev = { type: 'click', detail: 0, clientX: 0, clientY: 0, currentTarget: target, preventDefault() {}, stopPropagation() {} }
    const a = menuAnchorFor(ev)
    expect([a.clientX, a.clientY]).toEqual([10, 50])
  })
})

import { opensRowMenu } from '../musicPanelLogic'

describe('a right-click on a channel row', () => {
  it('opens the menu for a mouse', () => {
    expect(opensRowMenu(false, false)).toBe(true)
  })
  it('leaves a long press alone on touch, where nothing changes', () => {
    expect(opensRowMenu(true, false)).toBe(false)
  })
  it('leaves the link form its own menu, so a link can be pasted', () => {
    expect(opensRowMenu(false, true)).toBe(false)
  })
})

import { openLinkForm, rowMenuShows } from '../musicPanelLogic'

describe('the menu does what its label said', () => {
  const base = { name: 'Chill', paused: false, pausable: true, pausePending: false, canControl: true, canSkip: false, canClose: false }
  const run = (paused: boolean): string[] => {
    const calls: string[] = []
    const input = { ...base, paused }
    const [first] = channelMenuItems(input, { pause: () => calls.push('pause'), resume: () => calls.push('resume'), skip() {}, add() {}, close() {} })
    input.paused = !paused // someone else presses it while the menu is open
    if (first && 'onSelect' in first) void first.onSelect?.()
    return calls
  }
  it('an item that read Pause pauses, whatever happened since', () => expect(run(false)).toEqual(['pause']))
  it('an item that read Resume resumes', () => expect(run(true)).toEqual(['resume']))
})

describe('Add a link… opens, and never closes', () => {
  const make = (openId: string | null) => {
    const log: string[] = []
    let now = openId
    return {
      log,
      deps: {
        openFor: () => now,
        open: (id: string) => { now = id; log.push('open ' + id) },
        tick: async () => { log.push('tick') },
        focus: () => { log.push('focus') },
      },
      openId: () => now,
    }
  }
  it('opens a shut form, then focuses once it is drawn', async () => {
    const m = make(null)
    await openLinkForm(m.deps, 'a')
    expect(m.log).toEqual(['open a', 'tick', 'focus'])
  })
  it('moves the form over from another channel', async () => {
    const m = make('b')
    await openLinkForm(m.deps, 'a')
    expect(m.openId()).toBe('a')
  })
  it('keeps an open form open, with what was typed, and focuses it', async () => {
    const m = make('a')
    await openLinkForm(m.deps, 'a')
    expect(m.log).toEqual(['tick', 'focus'])
    expect(m.openId()).toBe('a')
  })
})

describe('whether a row\'s own menu is the one showing', () => {
  const items: unknown[] = []
  const own = { id: 'a', items }
  it('yes while the menu holds the items this row opened', () => expect(rowMenuShows(own, { open: true, items }, 'a')).toBe(true))
  it('no for another row, a closed menu, or a menu someone else opened', () => {
    expect(rowMenuShows(own, { open: true, items }, 'b')).toBe(false)
    expect(rowMenuShows(own, { open: false, items }, 'a')).toBe(false)
    expect(rowMenuShows(own, { open: true, items: [] }, 'a')).toBe(false)
    expect(rowMenuShows(null, { open: true, items }, 'a')).toBe(false)
  })
})

import { pauseDue } from '../musicPanelLogic'
import type { MusicChannelView } from '@/composables/useMusic'
import musicFlyout from '../MusicFlyout.vue?raw'

describe('Pause or Resume chosen from a menu that has gone stale', () => {
  const at = (paused?: boolean) => [{ id: 'c1', now: { id: 's1' }, paused }] as unknown as MusicChannelView[]
  it('is sent while the channel is still in the other state', () => {
    expect(pauseDue(at(false), 'c1', true)).toBe(true)
    expect(pauseDue(at(undefined), 'c1', true)).toBe(true)
    expect(pauseDue(at(true), 'c1', false)).toBe(true)
  })
  it('is not sent once the channel is already as the label asked', () => {
    expect(pauseDue(at(true), 'c1', true)).toBe(false)
    expect(pauseDue(at(false), 'c1', false)).toBe(false)
  })
  it('is not sent for a channel that has gone', () => {
    expect(pauseDue([], 'c1', true)).toBe(false)
    expect(pauseDue(at(false), 'c2', true)).toBe(false)
  })
  it('the flyout looks the channel up as the item is chosen', () => {
    expect(musicFlyout).toMatch(/pause: \(\) => \{ if \(!pauseDue\(music\.channels, c\.id, true\)\) return; clearMusicError\(\); pauseMusic\(c\.id\) \}/)
    expect(musicFlyout).toMatch(/resume: \(\) => \{ if \(!pauseDue\(music\.channels, c\.id, false\)\) return; clearMusicError\(\); resumeMusic\(c\.id\) \}/)
  })
})
