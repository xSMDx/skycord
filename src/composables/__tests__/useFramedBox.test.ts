/**
 * What a framed picture needs to know about its box and itself, and that an
 * unframed one asks for nothing: each question of the layout while pictures are
 * being put in costs a phone's list most of a second.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useFramedBox } from '../useFramedBox'

type Observer = { report: (w: number, h: number) => void; on: unknown; gone: boolean }
let observers: Observer[] = []

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', class {
    private o: Observer
    constructor(cb: (e: { contentRect: { width: number; height: number } }[]) => void) {
      this.o = { on: null, gone: false, report: (width, height) => cb([{ contentRect: { width, height } }]) }
      observers.push(this.o)
    }
    observe(el: unknown) { this.o.on = el }
    disconnect() { this.o.gone = true }
  })
})
afterEach(() => vi.unstubAllGlobals())

/** A picture whose layout must never be asked for. */
const picture = (natural = 0) => {
  const parent = {
    get clientWidth(): number { throw new Error('the layout was read') },
    get clientHeight(): number { throw new Error('the layout was read') },
  }
  return { parentElement: parent, naturalWidth: natural, naturalHeight: natural / 2 } as unknown as HTMLImageElement
}

const set = async (framed: boolean, img: HTMLImageElement | null = picture()) => {
  const el = shallowRef<HTMLImageElement | null>(null)
  const on = ref(framed)
  const scope = effectScope()
  const out = scope.run(() => useFramedBox(el, on))!
  el.value = img
  await nextTick()
  return { el, on, scope, ...out }
}

describe('a picture without a frame', () => {
  it('observes nothing and takes nothing in, loaded or not', async () => {
    const t = await set(false, picture(200))
    const before = [t.box.value, t.natural.value]
    t.loaded()
    expect(observers).toHaveLength(0)
    expect(t.box.value).toBe(before[0])
    expect(t.natural.value).toBe(before[1])
  })
})

describe('a framed picture', () => {
  it('takes its size from the observer, whole pixels as the layout box gave them', async () => {
    const img = picture()
    const t = await set(true, img)
    expect(observers).toHaveLength(1)
    expect(observers[0].on).toBe(img.parentElement)
    observers[0].report(47.6, 48.2)
    expect(t.box.value).toEqual({ w: 48, h: 48 })
  })

  it('takes its own size from the load, and at once when it is already there', async () => {
    const ready = await set(true, picture(200))
    expect(ready.natural.value).toEqual({ w: 200, h: 100 })
    const img = picture()
    const t = await set(true, img)
    Object.assign(img, { naturalWidth: 64, naturalHeight: 32 })
    t.loaded()
    expect(t.natural.value).toEqual({ w: 64, h: 32 })
  })

  it('keeps its size while hidden', async () => {
    const t = await set(true)
    observers[0].report(48, 48)
    const kept = t.box.value
    observers[0].report(0, 0)
    expect(t.box.value).toBe(kept)
  })

  it('writes nothing new for the same size', async () => {
    const t = await set(true, picture(200))
    observers[0].report(48, 48)
    const [box, natural] = [t.box.value, t.natural.value]
    observers[0].report(48, 48)
    t.loaded()
    expect(t.box.value).toBe(box)
    expect(t.natural.value).toBe(natural)
  })

  it('lets the observer go with the picture, and when its owner goes', async () => {
    const t = await set(true)
    t.el.value = picture()
    await nextTick()
    expect(observers.map(o => o.gone)).toEqual([true, false])
    t.scope.stop()
    expect(observers[1].gone).toBe(true)
  })

  it('works for a frame that arrives later, or goes', async () => {
    const t = await set(false, picture(200))
    t.on.value = true
    await nextTick()
    expect(observers).toHaveLength(1)
    expect(t.natural.value).toEqual({ w: 200, h: 100 })
    t.on.value = false
    await nextTick()
    expect(observers[0].gone).toBe(true)
  })
})
