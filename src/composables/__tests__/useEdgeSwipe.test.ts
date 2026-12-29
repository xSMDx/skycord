import { describe, it, expect, vi } from 'vitest'
import { useEdgeSwipe } from '../useEdgeSwipe'

/* A stand-in for the shell: it keeps the listeners and is handed plain events. */
const rig = () => {
  const on: Record<string, (e: unknown) => void> = {}
  const el = {
    addEventListener: (t: string, f: (e: unknown) => void) => { on[t] = f },
    removeEventListener: (t: string) => { delete on[t] },
  } as unknown as HTMLElement
  const onSettle = vi.fn()
  const onProgress = vi.fn()
  useEdgeSwipe({ enabled: () => true, width: () => 390, onSettle, onProgress }).bind(el)
  const send = (type: string, x = 0, y = 300) =>
    on[type]?.({ clientX: x, clientY: y, pointerType: 'touch', preventDefault: () => {} })
  return { send, onSettle, onProgress }
}

describe('a swipe the browser takes away', () => {
  it('settles back to the conversation, once, when the drag was decided', () => {
    const { send, onSettle } = rig()
    send('pointerdown', 12)
    send('pointermove', 60)
    send('pointercancel')
    send('pointercancel')
    send('pointerup', 300)
    expect(onSettle.mock.calls).toEqual([[true]])
  })

  it('says nothing when the drag was not decided yet', () => {
    const { send, onSettle, onProgress } = rig()
    send('pointerdown', 12)
    send('pointermove', 16)
    send('pointercancel')
    expect(onSettle).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalled()
  })
})

describe('where a drag that was let go lands', () => {
  it('leaves the conversation after a long one', () => {
    const { send, onSettle } = rig()
    send('pointerdown', 12)
    send('pointermove', 310)
    send('pointerup', 310)
    expect(onSettle.mock.calls).toEqual([[false]])
  })
})
