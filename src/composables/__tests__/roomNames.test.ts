import { describe, it, expect, vi, afterEach } from 'vitest'
import { computed, reactive } from 'vue'
import { createRoomNames } from '../roomNames'

const settle = () => new Promise<void>(r => setTimeout(r, 0))

/** Loads that are answered by hand; `have` is what has arrived. */
const world = () => {
  const have = reactive(new Set<string>())
  const asked: string[] = []
  const open: Record<string, { ok: () => void; fail: () => void }> = {}
  const names = createRoomNames({
    needs: id => !have.has(id),
    load: id => new Promise<void>((resolve, reject) => {
      asked.push(id)
      open[id] = { ok: () => { have.add(id); resolve() }, fail: () => reject(new Error('no')) }
    }),
  })
  return { have, asked, open, names }
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i + 1}`)

afterEach(() => { vi.useRealTimers() })

describe('loading the servers whose rooms have no name', () => {
  it('asks at most four at a time, and each server once', async () => {
    const w = world()
    w.names.want(ids(6))
    w.names.want(ids(6))
    expect(w.asked).toEqual(['s1', 's2', 's3', 's4'])
    w.open.s2.ok()
    await settle()
    expect(w.asked).toEqual(['s1', 's2', 's3', 's4', 's5'])
    w.open.s1.ok(); w.open.s3.ok(); w.open.s4.ok(); w.open.s5.ok()
    await settle()
    w.open.s6.ok()
    await settle()
    w.names.want(ids(6))
    expect(w.asked).toEqual(ids(6))
  })

  it('takes in a room that fills up while others load', async () => {
    const w = world()
    w.names.want(ids(4))
    w.names.want(['late'])
    expect(w.asked).toEqual(ids(4))
    w.open.s1.ok()
    await settle()
    expect(w.asked).toEqual([...ids(4), 'late'])
  })

  it('does not ask for a server that arrived before its turn came', async () => {
    const w = world()
    w.names.want(ids(5))
    w.have.add('s5')
    w.open.s1.ok()
    await settle()
    expect(w.asked).toEqual(ids(4))
  })

  it('leaves a failed one alone until the tab is opened again', async () => {
    const w = world()
    w.names.want(['s1'])
    w.open.s1.fail()
    await settle()
    w.names.want(['s1'])
    expect(w.asked).toEqual(['s1'])
    w.names.open()
    w.names.want(['s1'])
    expect(w.asked).toEqual(['s1', 's1'])
    w.names.stop()
  })

  it('asks for nothing more once signed out', async () => {
    const w = world()
    w.names.want(ids(6))
    w.names.stop()
    w.open.s1.ok()
    await settle()
    w.names.want(['other'])
    expect(w.asked).toEqual(ids(4))
  })
})

describe('the skeleton rows of the Voice tab', () => {
  it('are up while the list of servers has not come', () => {
    const w = world()
    expect(w.names.waiting(null)).toBe(true)
    expect(w.names.waiting([])).toBe(false)
  })

  it('stay until every server has answered, a failed one too', async () => {
    const w = world()
    const loading = computed(() => w.names.waiting(['s1', 's2']))
    expect(loading.value).toBe(true)
    w.names.want(['s1', 's2'])
    w.open.s1.ok()
    await settle()
    expect(loading.value).toBe(true)
    w.open.s2.fail()
    await settle()
    expect(loading.value).toBe(false)
  })

  it('go after four seconds from the first opening, whoever has not answered', () => {
    vi.useFakeTimers()
    const w = world()
    const loading = computed(() => w.names.waiting(['s1']))
    w.names.open()
    vi.advanceTimersByTime(2000)
    w.names.open()
    vi.advanceTimersByTime(1999)
    expect(loading.value).toBe(true)
    vi.advanceTimersByTime(1)
    expect(loading.value).toBe(false)
  })

  it('never come back once they have gone', () => {
    const w = world()
    w.names.settle()
    expect(w.names.waiting(['new'])).toBe(false)
    expect(w.names.waiting(null)).toBe(false)
  })

  it('are due again when the list of servers comes after all, with the same patience', () => {
    vi.useFakeTimers()
    const w = world()
    w.names.open()
    vi.advanceTimersByTime(4000)
    expect(w.names.waiting(ids(2))).toBe(false)
    w.names.again(true)
    expect(w.names.waiting(ids(2))).toBe(true)
    vi.advanceTimersByTime(3999)
    expect(w.names.waiting(ids(2))).toBe(true)
    vi.advanceTimersByTime(1)
    expect(w.names.waiting(ids(2))).toBe(false)
  })

  it('wait from when the tab comes up, after another try made elsewhere', () => {
    vi.useFakeTimers()
    const w = world()
    w.names.open()
    w.names.again(false)
    vi.advanceTimersByTime(10_000)
    expect(w.names.waiting(ids(2))).toBe(true)
    w.names.open()
    vi.advanceTimersByTime(3999)
    expect(w.names.waiting(ids(2))).toBe(true)
    vi.advanceTimersByTime(1)
    expect(w.names.waiting(ids(2))).toBe(false)
  })

  it('leave no timer behind at sign-out', () => {
    vi.useFakeTimers()
    const w = world()
    w.names.open()
    w.names.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('what Voice says with no room drawn', () => {
  it('is loading while anything is on its way, however long it takes', async () => {
    vi.useFakeTimers()
    const w = world()
    expect(w.names.answer(null)).toBe('loading')
    w.names.open()
    w.names.want(ids(2))
    vi.advanceTimersByTime(10_000)
    expect(w.names.answer(ids(2))).toBe('loading')
    w.open.s1.ok()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.names.answer(ids(2))).toBe('loading')
  })

  it('is empty only when every server has arrived, and with no server at all', async () => {
    const w = world()
    expect(w.names.answer([])).toBe('empty')
    w.names.want(ids(2))
    w.open.s1.ok(); w.open.s2.ok()
    await settle()
    expect(w.names.answer(ids(2))).toBe('empty')
  })

  it('has failed once nothing is on its way and a server did not come', async () => {
    const w = world()
    w.names.want(ids(2))
    w.open.s1.fail()
    await settle()
    expect(w.names.answer(ids(2))).toBe('loading')
    w.open.s2.ok()
    await settle()
    expect(w.names.answer(ids(2))).toBe('failed')
  })

  it('asks again for the failed ones only, and stays busy until they have answered', async () => {
    const w = world()
    w.names.want(ids(2))
    w.open.s1.fail(); w.open.s2.ok()
    await settle()
    w.names.retry(ids(2))
    expect(w.asked).toEqual(['s1', 's2', 's1'])
    expect(w.names.retrying()).toBe(true)
    expect(w.names.answer(ids(2))).toBe('failed')
    w.open.s1.fail()
    await settle()
    expect(w.names.retrying()).toBe(false)
    expect(w.names.answer(ids(2))).toBe('failed')
    w.names.retry(ids(2))
    w.open.s1.ok()
    await settle()
    expect(w.names.retrying()).toBe(false)
    expect(w.names.answer(ids(2))).toBe('empty')
  })

  it('is not busy when nothing had failed', () => {
    const w = world()
    w.names.retry(ids(1))
    expect(w.names.retrying()).toBe(false)
    expect(w.asked).toEqual([])
  })
})
