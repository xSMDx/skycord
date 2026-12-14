import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { pushToast, dismissToast, pauseToasts, toasts, TOAST_MAX, TOAST_MS } from '../useToasts'

// O-07 (owner-approved): one stack of at most three toasts, newest in front.
describe('useToasts', () => {
  beforeEach(() => { vi.useFakeTimers(); toasts.value.slice().forEach(t => dismissToast(t.id)) })
  afterEach(() => { vi.useRealTimers() })

  it('carries an optional image, null by default', () => {
    pushToast('plain')
    pushToast('cover', { image: '/c.jpg' })
    expect(toasts.value.map(t => t.image)).toEqual(['/c.jpg', null])
  })

  it('keeps at most three, newest first', () => {
    ;['a', 'b', 'c', 'd'].forEach(t => pushToast(t))
    expect(TOAST_MAX).toBe(3)
    expect(toasts.value.map(t => t.text)).toEqual(['d', 'c', 'b'])
  })

  it('a fourth push drops the oldest that is not sticky', () => {
    pushToast('update', { sticky: true })
    ;['a', 'b', 'c'].forEach(t => pushToast(t))
    expect(toasts.value.map(t => t.text)).toEqual(['c', 'b', 'update'])
  })

  it('dismisses an ordinary toast after 3.5s and never a sticky one', () => {
    pushToast('saved')
    pushToast('update', { sticky: true })
    vi.advanceTimersByTime(TOAST_MS + 10)
    expect(TOAST_MS).toBe(3500)
    expect(toasts.value.map(t => t.text)).toEqual(['update'])
  })

  it('removes by id', () => {
    const id = pushToast('x')
    pushToast('y')
    dismissToast(id)
    expect(toasts.value.map(t => t.text)).toEqual(['y'])
  })

  it('holds the clock while paused (the pointer is on the stack), then resumes it', () => {
    pushToast('read me')
    vi.advanceTimersByTime(3000)
    pauseToasts(true)
    vi.advanceTimersByTime(10_000)
    expect(toasts.value).toHaveLength(1)
    pauseToasts(false)
    vi.advanceTimersByTime(600)
    expect(toasts.value).toHaveLength(0)
  })
})
