/**
 * The Roles page's save queue.
 *
 * Every edit on the Roles page is a debounced PATCH, coalesced per role. The
 * page's own comment promised that "typing a name while a permission toggle is
 * still in flight must not have one overwrite the other" — but the queue kept
 * only the LAST body, so a toggle followed by a rename inside the debounce was
 * never sent, while the screen went on showing it as saved.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoleSaver, type RoleBody } from '../roleSaver'
import type { WireRole } from '../useApi'

const wire = (id: string, body: RoleBody = {}): WireRole => ({
  id, name: 'r', color: null, position: 1, permissions: '0',
  hoist: false, mentionable: false, isEveryone: false, ...body,
})

describe('createRoleSaver', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const setup = (send = vi.fn(async (id: string, b: RoleBody) => ({ role: wire(id, b) }))) => {
    const onError = vi.fn()
    const onSaved = vi.fn()
    const saver = createRoleSaver({ delay: 400, send, onError, onSaved })
    return { saver, send, onError, onSaved }
  }

  it('sends one PATCH after the debounce', async () => {
    const { saver, send, onSaved } = setup()
    saver.save('r1', { name: 'Mods' })
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('r1', { name: 'Mods' })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', name: 'Mods' }))
  })

  it('keeps an earlier edit to a different field of the same role', async () => {
    const { saver, send } = setup()
    saver.save('r1', { permissions: '4' })
    await vi.advanceTimersByTimeAsync(100)
    saver.save('r1', { name: 'Mods' })
    await vi.advanceTimersByTimeAsync(400)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('r1', { permissions: '4', name: 'Mods' })
  })

  it('lets the later value of the same field win', async () => {
    const { saver, send } = setup()
    saver.save('r1', { name: 'Mo' })
    saver.save('r1', { name: 'Mods' })
    await vi.advanceTimersByTimeAsync(400)
    expect(send).toHaveBeenCalledWith('r1', { name: 'Mods' })
  })

  it('keeps roles apart', async () => {
    const { saver, send } = setup()
    saver.save('r1', { name: 'A' })
    saver.save('r2', { name: 'B' })
    await vi.advanceTimersByTimeAsync(400)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith('r1', { name: 'A' })
    expect(send).toHaveBeenCalledWith('r2', { name: 'B' })
  })

  it('never lets a newer save for a role overtake the one still in flight', async () => {
    const order: string[] = []
    let release!: () => void
    const send = vi.fn(async (id: string, b: RoleBody) => {
      order.push(`start ${b.name}`)
      if (b.name === 'one') await new Promise<void>(r => { release = r })
      order.push(`end ${b.name}`)
      return { role: wire(id, b) }
    })
    const { saver } = setup(send)
    saver.save('r1', { name: 'one' })
    await vi.advanceTimersByTimeAsync(400)       // 'one' is on the wire
    saver.save('r1', { name: 'two' })
    await vi.advanceTimersByTimeAsync(400)       // 'two' is due, must wait
    expect(order).toEqual(['start one'])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['start one', 'end one', 'start two', 'end two'])
  })

  it('reports the refused body so the page can put those fields back', async () => {
    const refusal = new Error('That role is above yours')
    const send = vi.fn(async () => { throw refusal })
    const { saver, onError, onSaved } = setup(send as never)
    saver.save('r1', { permissions: '4' })
    saver.save('r1', { hoist: true })
    await vi.advanceTimersByTimeAsync(400)
    expect(onError).toHaveBeenCalledWith('r1', { permissions: '4', hoist: true }, refusal)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('says which fields are not settled yet, queued or on the wire', async () => {
    let release!: () => void
    const send = vi.fn(async (id: string, b: RoleBody) => {
      await new Promise<void>(r => { release = r })
      return { role: wire(id, b) }
    })
    const { saver } = setup(send)
    saver.save('r1', { name: 'A' })
    expect([...saver.unsettled('r1')]).toEqual(['name'])
    await vi.advanceTimersByTimeAsync(400)       // on the wire
    saver.save('r1', { color: '#3498db' })      // queued behind it
    expect(new Set(saver.unsettled('r1'))).toEqual(new Set(['name', 'color']))
    release()
    await vi.advanceTimersByTimeAsync(400)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.unsettled('r1').size).toBe(0)
  })

  it('drops what is queued for a role that is forgotten', async () => {
    const { saver, send } = setup()
    saver.save('r1', { name: 'A' })
    saver.forget('r1')
    await vi.advanceTimersByTimeAsync(400)
    expect(send).not.toHaveBeenCalled()
  })

  it('sends what is queued straight away when flushed', async () => {
    const { saver, send } = setup()
    saver.save('r1', { name: 'A' })
    saver.flushAll()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledWith('r1', { name: 'A' })
    await vi.advanceTimersByTimeAsync(400)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
