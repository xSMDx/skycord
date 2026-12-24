import { describe, it, expect, vi } from 'vitest'
import { ref, effectScope, nextTick } from 'vue'
import { nextHighlightAction, useSharedHighlight, relativeRect } from '../useSharedHighlight'
import { setMotionSource } from '../mode'

// The shared highlight is one surface that glides to whichever item the
// pointer is over (owner-approved on M-02, O-04, N-09, K-04). Its decisions
// are pure so they can be tested here; the composable only carries them out.
describe('nextHighlightAction', () => {
  it('ignores touch pointers', () => {
    expect(nextHighlightAction({ shown: false }, { type: 'enter', pointerType: 'touch' })).toBe('ignore')
    expect(nextHighlightAction({ shown: true }, { type: 'leave', pointerType: 'touch' })).toBe('ignore')
  })

  it('first item jumps and fades in', () => {
    expect(nextHighlightAction({ shown: false }, { type: 'enter', pointerType: 'mouse' })).toBe('jump-fade-in')
  })

  it('later items spring to their place', () => {
    expect(nextHighlightAction({ shown: true }, { type: 'enter', pointerType: 'mouse' })).toBe('spring')
    expect(nextHighlightAction({ shown: true }, { type: 'enter', pointerType: 'pen' })).toBe('spring')
  })

  it('leaving waits exitDelay then fades', () => {
    expect(nextHighlightAction({ shown: true }, { type: 'leave', pointerType: 'mouse' })).toBe('schedule-fade-out')
    expect(nextHighlightAction({ shown: false }, { type: 'leave', pointerType: 'mouse' })).toBe('ignore')
  })
})

describe('useSharedHighlight attaching', () => {
  // Settings renders its nav only after the modal's open flag flips, so the
  // group is not there when the component mounts. The surface has to attach
  // when the group appears, and again if it is re-rendered.
  const fakeDocument = () => ({
    createElement: () => ({ style: {} as Record<string, string>, className: '', setAttribute() {}, remove() {}, animate() {} }),
  })
  const fakeGroup = () => {
    const prepended: unknown[] = []
    return { prepended, el: { prepend: (x: unknown) => prepended.push(x), addEventListener() {}, removeEventListener() {}, style: {} } }
  }

  it('attaches when its group appears after mount, and re-attaches to a new group', async () => {
    vi.stubGlobal('document', fakeDocument())
    vi.stubGlobal('getComputedStyle', () => ({ position: 'relative' }))
    try {
      const group = ref<HTMLElement | null>(null)
      const scope = effectScope()
      const hl = scope.run(() => useSharedHighlight(group, '.item', { hover: false }))!
      expect(hl.el.value).toBeNull()
      const a = fakeGroup()
      group.value = a.el as unknown as HTMLElement
      await nextTick()
      expect(a.prepended).toHaveLength(1)
      expect(hl.el.value).toBe(a.prepended[0])
      group.value = null
      await nextTick()
      expect(hl.el.value).toBeNull()
      const b = fakeGroup()
      group.value = b.el as unknown as HTMLElement
      await nextTick()
      expect(b.prepended).toHaveLength(1)
      scope.stop()
      expect(hl.el.value).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('relativeRect', () => {
  // Found in the Wave 1 browser pass: Settings measured its selected row while
  // the modal was still scaling in, so the surface landed 2px off and 9px
  // narrow. Positions are taken in the group's own (unscaled) pixels.
  it('undoes a scale on the group, so a surface measured mid-zoom fits', () => {
    const group = { rect: { left: 10, top: 20, width: 190, height: 380 }, offsetWidth: 200, offsetHeight: 400, scrollLeft: 0, scrollTop: 0 }
    const item = { left: 29, top: 39, width: 95, height: 38 }
    expect(relativeRect(group, item)).toEqual([20, 20, 100, 40])
  })
  it('adds the group scroll offset', () => {
    const group = { rect: { left: 0, top: 0, width: 200, height: 400 }, offsetWidth: 200, offsetHeight: 400, scrollLeft: 0, scrollTop: 120 }
    expect(relativeRect(group, { left: 8, top: 30, width: 184, height: 36 })).toEqual([8, 150, 184, 36])
  })
})

describe('useSharedHighlight riding content', () => {
  // M-02: the message action bar rides the surface. The list needs every frame
  // of the surface, the row it is on, and ways to drop it at once or re-check it
  // when rows move under it.
  const item = (top: number) =>
    ({ isConnected: true, getBoundingClientRect: () => ({ left: 0, top, width: 300, height: 40 }) }) as unknown as Element & { isConnected: boolean }
  const setup = async () => {
    vi.stubGlobal('document', { createElement: () => ({ style: {}, className: '', setAttribute() {}, remove() {}, animate() {} }) })
    vi.stubGlobal('getComputedStyle', () => ({ position: 'relative' }))
    const frames: number[][] = []
    const g = {
      prepend() {}, addEventListener() {}, removeEventListener() {}, style: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 600 }),
      offsetWidth: 300, offsetHeight: 600, scrollLeft: 0, scrollTop: 0,
    }
    const scope = effectScope()
    const hl = scope.run(() => useSharedHighlight(ref(g as unknown as HTMLElement), '.msg', { onFrame: r => frames.push(r) }))!
    await nextTick()
    return { hl, frames, scope }
  }

  it('reports each frame of the surface and the row it is on', async () => {
    const { hl, frames, scope } = await setup()
    try {
      const a = item(100)
      hl.to(a)
      expect(frames.at(-1)).toEqual([0, 100, 300, 40])
      expect(hl.current.value).toBe(a)
    } finally { scope.stop(); vi.unstubAllGlobals() }
  })

  it('hide drops the surface at once', async () => {
    const { hl, scope } = await setup()
    try {
      hl.to(item(100))
      hl.hide()
      expect(hl.current.value).toBeNull()
    } finally { scope.stop(); vi.unstubAllGlobals() }
  })

  it('refresh follows a row that moved, and lets go of one that left the list', async () => {
    const { hl, frames, scope } = await setup()
    setMotionSource(() => 'off')
    try {
      let top = 100
      const a = { isConnected: true, getBoundingClientRect: () => ({ left: 0, top, width: 300, height: 40 }) } as unknown as Element & { isConnected: boolean }
      hl.to(a)
      top = 160
      hl.refresh()
      expect(frames.at(-1)).toEqual([0, 160, 300, 40])
      a.isConnected = false
      hl.refresh()
      expect(hl.current.value).toBeNull()
    } finally { setMotionSource(() => 'full'); scope.stop(); vi.unstubAllGlobals() }
  })
})

describe('relativeRect and a bordered group', () => {
  // Found in the Wave 4 browser pass: the context menu has a 1px border, and
  // the surface (positioned inside the border) sat 1px right and down of its row.
  it('measures from inside the group border', () => {
    const group = { rect: { left: 300, top: 200, width: 200, height: 160 }, offsetWidth: 200, offsetHeight: 160, scrollLeft: 0, scrollTop: 0, clientLeft: 1, clientTop: 1 }
    expect(relativeRect(group, { left: 301, top: 207, width: 198, height: 31 })).toEqual([0, 6, 198, 31])
  })
})

describe('a surface that is not shown takes no room', () => {
  // It is absolutely positioned inside a scroller, so wherever it is left is
  // part of what can be scrolled to. Left at the foot of a long chat, it kept
  // a three-message chat as tall as the long one, which then opened below its
  // own messages (reported 2026-12-24).
  const setup = async () => {
    const faded: (() => void)[] = []
    const surface = {
      style: {} as Record<string, string>, className: '', setAttribute() {}, remove() {}, getAnimations: () => [],
      animate: () => ({ finished: new Promise<void>(r => faded.push(r)) }),
    }
    vi.stubGlobal('document', { createElement: () => surface })
    vi.stubGlobal('getComputedStyle', () => ({ position: 'relative' }))
    const box = (top: number, height: number) => ({ left: 0, top, width: 800, height })
    const group = ref({
      offsetWidth: 800, offsetHeight: 600, scrollLeft: 0, scrollTop: 0, clientLeft: 0, clientTop: 0,
      getBoundingClientRect: () => box(0, 600), prepend() {}, addEventListener() {}, removeEventListener() {}, style: {},
    } as unknown as HTMLElement)
    const frames: number[][] = []
    const hl = effectScope().run(() => useSharedHighlight(group, '.item', { onFrame: r => frames.push(r) }))!
    await nextTick()
    const item = (top: number) => ({ getBoundingClientRect: () => box(top, 28), isConnected: true }) as unknown as Element
    return { hl, surface, frames, faded, item }
  }
  const empty = { transform: 'translate(0px, 0px)', width: '0px', height: '0px' }

  it('when it is hidden', async () => {
    try {
      const t = await setup()
      t.hl.jump(t.item(1800))
      expect(t.surface.style.transform).toBe('translate(0px, 1800px)')
      t.hl.hide()
      expect(t.surface.style).toMatchObject(empty)
      expect(t.frames.at(-1)).toEqual([0, 0, 0, 0])
    } finally { vi.unstubAllGlobals() }
  })

  it('when it has faded after the pointer left', async () => {
    vi.useFakeTimers()
    try {
      const t = await setup()
      t.hl.jump(t.item(1800))
      t.hl.leave()
      vi.advanceTimersByTime(250)
      // Still where it was while it fades.
      expect(t.surface.style.height).toBe('28px')
      t.faded.at(-1)!()
      await Promise.resolve()
      expect(t.surface.style).toMatchObject(empty)
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })

  it('but not when the pointer came back before the fade ended', async () => {
    vi.useFakeTimers()
    try {
      const t = await setup()
      t.hl.jump(t.item(1800))
      t.hl.leave()
      vi.advanceTimersByTime(250)
      const fadeOut = t.faded.at(-1)!
      t.hl.jump(t.item(1700))
      fadeOut()
      await Promise.resolve()
      expect(t.surface.style).toMatchObject({ transform: 'translate(0px, 1700px)', height: '28px' })
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })
})
