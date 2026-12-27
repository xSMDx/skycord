/**
 * The sound of one file row. An Audio object made on the first press, not an
 * <audio> element per row: a channel full of songs then asks for nothing until
 * someone presses play. One row plays at a time across the app, so the pause of
 * the row that is playing is kept here, at module level.
 */
import { ref, onScopeDispose } from 'vue'

export type AudioRowState = 'idle' | 'loading' | 'playing' | 'paused' | 'failed'

/** "0:42", "1:02:03"; "0:00" for what is not a number yet. */
export const formatTime = (seconds: number): string => {
  const t = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60
  const s = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

let pauseCurrent: (() => void) | null = null

export const useAudioRow = (src: () => string | null) => {
  const state = ref<AudioRowState>('idle')
  const at = ref(0)
  const length = ref(0)
  let audio: HTMLAudioElement | null = null
  let gone = false
  const listeners: [string, () => void][] = []

  const pause = () => {
    if (!audio) return
    audio.pause()
    state.value = 'paused'
  }
  const release = () => { if (pauseCurrent === pause) pauseCurrent = null }

  /** Stops the download too: an Audio that is merely paused goes on loading. */
  const drop = () => {
    const a = audio
    if (!a) return
    audio = null
    for (const [type, f] of listeners.splice(0)) a.removeEventListener(type, f)
    a.pause()
    a.removeAttribute('src')
    a.load()
  }
  const fail = () => {
    state.value = 'failed'
    release()
    drop()
  }

  const make = (url: string): HTMLAudioElement => {
    const a = new Audio()
    a.preload = 'none'
    a.src = url
    const on = (type: string, f: () => void) => { listeners.push([type, f]); a.addEventListener(type, f) }
    // Events arrive late: each one checks what the element is doing by now.
    on('playing', () => { if (!a.paused) state.value = 'playing' })
    on('waiting', () => { if (!a.paused) state.value = 'loading' })
    on('pause', () => { if (a.paused) state.value = 'paused' })
    on('ended', () => { a.currentTime = 0; at.value = 0; state.value = 'paused' })
    on('timeupdate', () => { at.value = a.currentTime })
    on('durationchange', () => { length.value = Number.isFinite(a.duration) ? a.duration : 0 })
    on('error', fail)
    return a
  }

  const toggle = () => {
    if (gone || state.value === 'failed') return
    if (state.value === 'loading' || state.value === 'playing') { pause(); return }
    const url = src()
    if (!url) return
    const a = audio ?? (audio = make(url))
    if (pauseCurrent !== pause) pauseCurrent?.()
    pauseCurrent = pause
    state.value = 'loading'
    a.play()?.catch((e: unknown) => {
      if (audio !== a) return
      if ((e as Error)?.name === 'NotSupportedError') fail()
      // A pause followed by another press rejects the first play: only a still
      // element is really paused.
      else if (a.paused) state.value = 'paused'
    })
  }

  const seek = (seconds: number) => {
    if (!audio || !length.value) return
    const t = Math.min(length.value, Math.max(0, seconds))
    audio.currentTime = t
    at.value = t
  }

  onScopeDispose(() => { gone = true; release(); drop() })

  return { state, at, length, toggle, seek }
}
