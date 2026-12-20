/**
 * "Someone is watching your stream" (spec, "Sounds"), heard by the sharer.
 *
 * Fed by the server's list of who watches you in the call you are in, while
 * you share; when it plays is shareCues.ts's to decide (once per change, not
 * again within ten seconds for the same person, a new share starting from
 * nobody watching).
 *
 * Installed by ChatApp for as long as the signed-in app is up, as voiceSeat
 * is, rather than from useVoice itself: it reads the watcher list from
 * useSocket, and keeping that read out of useVoice keeps every test that
 * stubs the socket module for useVoice working unchanged.
 */
import { watch } from 'vue'
import { streamWatchers } from './useSocket'
import { voice, currentCallRoom } from './useVoice'
import { media } from './useVoiceMedia'
import { useAuth } from './useAuth'
import { watchersFor } from './streamWatchers'
import { createWatcherCue } from './shareCues'
import { soundStreamWatcher } from './useSounds'

/** Starts listening; the returned function stops it. */
export const installWatcherCue = (): (() => void) => {
  const cue = createWatcherCue(() => soundStreamWatcher(), () => Date.now())
  const { user } = useAuth()
  return watch(
    () => [
      watchersFor(streamWatchers.value, currentCallRoom.value, user.value?.id ?? null),
      voice.connected && media.localScreenOn,
    ] as const,
    ([ids, sharing]) => cue.next(ids, sharing),
    { immediate: true },
  )
}
