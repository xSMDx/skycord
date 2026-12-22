import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { ref } from 'vue'

const listMusicTracks = vi.fn()
vi.mock('@/composables/useApi', () => ({ useApi: () => ({ listMusicTracks, musicSources: async () => ({ sources: ['library'] }) }) }))

import { createOnce, createSendGuard, createLibraryScope } from '../musicSearchLogic'
import { library, loadLibrary } from '@/composables/useMusicLibrary'
import search from '../MusicSearch.vue?raw'
import modal from '../MusicModal.vue?raw'

const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''

describe('one press on Play makes one channel', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const setup = () => {
    const guard = createSendGuard()
    const mine = ref<string[]>(['old'])
    const send = vi.fn()
    const press = (key = 'hit catalog:h-1'): boolean => createOnce({ guard, key, by: 7, mine: () => mine.value, send })
    return { guard, mine, send, press }
  }
  it('sends nothing on a second press of the same hit while the answer is on its way', () => {
    const t = setup()
    expect(t.press()).toBe(true)
    vi.advanceTimersByTime(3000)
    expect(t.press()).toBe(false)
    expect(t.send).toHaveBeenCalledTimes(1)
  })
  it('does not hold another hit', () => {
    const t = setup()
    t.press()
    expect(t.press('hit catalog:h-2')).toBe(true)
    expect(t.send).toHaveBeenCalledTimes(2)
  })
  it('lets go when the new channel is there', () => {
    const t = setup()
    t.press()
    t.mine.value = ['old', 'new']
    expect(t.press()).toBe(true)
  })
  it('keeps holding when a channel only goes away', () => {
    const t = setup()
    t.press()
    t.mine.value = []
    expect(t.press()).toBe(false)
  })
  it('lets go when the server refuses', () => {
    const t = setup()
    t.press()
    t.guard.refused(7)
    expect(t.press()).toBe(true)
  })
  it('lets go after 6 s, and an old wait never releases a newer one', () => {
    const t = setup()
    t.press()
    vi.advanceTimersByTime(5999)
    expect(t.press()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(t.press()).toBe(true)
    expect(t.press()).toBe(false)
  })
  it('is what Play in a call goes through, keyed on the hit; the personal player is not held', () => {
    const fn = /const playFresh = [\s\S]*?\n\}/.exec(scriptOf(search))?.[0] ?? ''
    expect(fn).toMatch(/createOnce\(\{\s*guard: linkSends, key: `hit \$\{keyOf\(h\)\}`, by: myId/)
    expect(fn.match(/createMusicChannel\(/g)).toHaveLength(1)
    expect(fn.slice(fn.indexOf('playFrom(') - 200, fn.indexOf('playFrom('))).not.toMatch(/createOnce\([^)]*playFrom/)
  })
})

describe('a searched list does not outlive the room', () => {
  const liked = { id: 't-liked', likedAt: '2026-01-01T00:00:00Z' }
  const other = { id: 't-other', likedAt: null }
  const answer = (tracks: unknown[]) => ({ tracks, usage: { tracks: 2, bytes: 0 }, caps: null })
  beforeEach(() => {
    listMusicTracks.mockReset()
    listMusicTracks.mockImplementation(async (q: string) => answer(q ? [other] : [liked, other]))
    library.tracks = []; library.error = ''; library.loading = false
  })
  const ids = () => library.tracks.map(t => t.id)

  it('asks for the whole library once when it closes on a filtered list', async () => {
    const scope = createLibraryScope(loadLibrary)
    await scope.load('other')
    expect(ids()).toEqual(['t-other'])
    scope.leave(); scope.leave()
    await vi.waitFor(() => expect(ids()).toEqual(['t-liked', 't-other']))
    expect(listMusicTracks.mock.calls.map(c => c[0])).toEqual(['other', ''])
  })
  it('asks for nothing when the whole library is what is held', async () => {
    const scope = createLibraryScope(loadLibrary)
    await scope.load('')
    await scope.load('other')
    await scope.load('')
    scope.leave()
    expect(listMusicTracks).toHaveBeenCalledTimes(3)
  })
  it('does not let a filtered answer still on its way win after the room closed', async () => {
    let late: (v: unknown) => void = () => {}
    listMusicTracks.mockImplementationOnce(() => new Promise(r => { late = r }))
    const scope = createLibraryScope(loadLibrary)
    const slow = scope.load('other')
    scope.leave()
    await vi.waitFor(() => expect(ids()).toEqual(['t-liked', 't-other']))
    late(answer([other]))
    await slow
    expect(ids()).toEqual(['t-liked', 't-other'])
  })
  it('says nothing when that load fails', async () => {
    const scope = createLibraryScope(loadLibrary)
    await scope.load('other')
    listMusicTracks.mockRejectedValueOnce({ message: 'boom' })
    scope.leave()
    await vi.waitFor(() => expect(library.loading).toBe(false))
    expect(library.error).toBe('')
  })
  it('is how Your music loads, and leaves', () => {
    const script = scriptOf(modal)
    expect(script).toMatch(/createLibraryScope\(loadLibrary\)/)
    expect(/const loadFor = [\s\S]*?\n\}/.exec(script)?.[0]).toMatch(/await scope\.load\(q\)/)
    expect(/onBeforeUnmount\(\(\) => \{\s*disposed = true[\s\S]*?\n\}\)/.exec(script)?.[0]).toMatch(/scope\.leave\(\)/)
  })
})
