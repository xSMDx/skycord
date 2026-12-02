import { describe, it, expect, vi } from 'vitest'
import { ref, effectScope, nextTick } from 'vue'
import { nextHighlightAction, useSharedHighlight } from '../useSharedHighlight'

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
