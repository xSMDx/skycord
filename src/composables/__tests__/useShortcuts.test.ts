/**
 * A chord the person bound takes precedence over the built-in shortcuts, or
 * one press would toggle mute twice and change nothing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('vue', () => ({ onMounted: (f: () => void) => f(), onBeforeUnmount: () => {} }))

afterEach(() => { vi.unstubAllGlobals() })

const run = async (isCustomBound?: (e: KeyboardEvent) => boolean) => {
  const win = new EventTarget()
  vi.stubGlobal('window', win)
  const { useShortcuts } = await import('../useShortcuts')
  const toggleMute = vi.fn()
  useShortcuts({
    quickSwitcher: () => {}, toggleMute, toggleDeafen: () => {}, cycleChannel: () => {},
    isBlocked: () => false, isCustomBound,
  })
  const e = new Event('keydown', { cancelable: true })
  for (const [k, v] of Object.entries({ key: 'M', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, target: null }))
    Object.defineProperty(e, k, { value: v })
  win.dispatchEvent(e)
  return toggleMute
}

describe('built-in shortcuts and bound chords', () => {
  it('Ctrl+Shift+M toggles mute when nothing has claimed it', async () => {
    expect(await run()).toHaveBeenCalledTimes(1)
    expect(await run(() => false)).toHaveBeenCalledTimes(1)
  })

  it('stands aside when the press belongs to a bound chord', async () => {
    expect(await run(() => true)).not.toHaveBeenCalled()
  })
})
