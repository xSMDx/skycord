import { describe, it, expect, afterEach, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useBoxHeight } from '../useBoxHeight'

afterEach(() => vi.unstubAllGlobals())

describe('the height of a box that comes, grows and goes', () => {
  it('follows whichever element there is, its bottom margin with it, and is 0 with none', async () => {
    const watched: object[] = []
    let tell = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(fn: () => void) { tell = fn }
      observe(el: object) { watched.push(el) }
      disconnect() { watched.length = 0 }
    })
    vi.stubGlobal('getComputedStyle', (el: { margin?: string }) => ({ marginBottom: el.margin ?? '0px' }))

    const el = shallowRef<{ offsetHeight: number; margin?: string } | null>(null)
    const scope = effectScope()
    const height = scope.run(() => useBoxHeight(() => el.value as unknown as HTMLElement | null))!
    expect(height.value).toBe(0)

    el.value = { offsetHeight: 60 }
    await nextTick()
    expect(height.value).toBe(60)
    el.value.offsetHeight = 140
    tell()
    expect(height.value).toBe(140)

    el.value = { offsetHeight: 44, margin: '16px' }
    await nextTick()
    expect(height.value).toBe(60)
    expect(watched).toHaveLength(1)

    el.value = null
    await nextTick()
    expect(height.value).toBe(0)
    scope.stop()
    expect(watched).toHaveLength(0)
  })
})
