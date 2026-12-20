/**
 * "Someone is watching your stream", wired (spec, "Sounds"): the server's list
 * of who watches you, in the call you are in, while you share. The rules for
 * when it plays are shareCues.ts's; this pins what feeds them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'

const h = vi.hoisted(() => ({ play: vi.fn() }))

vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return { streamWatchers: ref({}) }
})
vi.mock('../useVoice', async () => {
  const { reactive, ref } = await import('vue')
  return { voice: reactive({ connected: true }), currentCallRoom: ref<string | null>('voice:c1') }
})
vi.mock('../useVoiceMedia', async () => {
  const { reactive } = await import('vue')
  return { media: reactive({ localScreenOn: false }) }
})
vi.mock('../useAuth', async () => {
  const { ref } = await import('vue')
  const user = ref({ id: 'me' })
  return { useAuth: () => ({ user }) }
})
vi.mock('../useSounds', () => ({ soundStreamWatcher: () => h.play() }))

import { installWatcherCue } from '../watcherCue'
import { streamWatchers } from '../useSocket'
import { voice, currentCallRoom as callRoom } from '../useVoice'
import { media } from '../useVoiceMedia'

/** A computed in the app; the stand-in above is a ref, which the tests set. */
const currentCallRoom = callRoom as unknown as { value: string | null }


let stop: () => void
beforeEach(() => {
  h.play.mockReset()
  streamWatchers.value = {}
  voice.connected = true
  currentCallRoom.value = 'voice:c1'
  media.localScreenOn = true
  stop = installWatcherCue()
})
afterEach(() => stop())

describe('installWatcherCue', () => {
  it('plays when someone starts watching your share in this call', async () => {
    streamWatchers.value = { 'voice:c1': { me: ['b'] } }
    await nextTick()
    expect(h.play).toHaveBeenCalledTimes(1)
  })

  it('is not about anyone else’s share, or another call', async () => {
    streamWatchers.value = { 'voice:c1': { x: ['b'] }, 'voice:c2': { me: ['c'] } }
    await nextTick()
    expect(h.play).not.toHaveBeenCalled()
  })

  it('says nothing while you are not sharing, and a new share starts from nobody', async () => {
    media.localScreenOn = false
    streamWatchers.value = { 'voice:c1': { me: ['b'] } }
    await nextTick()
    expect(h.play).not.toHaveBeenCalled()
    media.localScreenOn = true
    await nextTick()
    expect(h.play).toHaveBeenCalledTimes(1)
  })

  it('stops listening when uninstalled', async () => {
    stop()
    streamWatchers.value = { 'voice:c1': { me: ['b'] } }
    await nextTick()
    expect(h.play).not.toHaveBeenCalled()
  })
})

describe('the app', () => {
  it('installs it for as long as it is up, as it does the voice seat', async () => {
    const chat = (await import('@/views/ChatApp.vue?raw')).default
    expect(chat).toMatch(/onBeforeUnmount\(installWatcherCue\(\)\)/)
  })
})
