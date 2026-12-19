/**
 * Your own mute and deafen state, whether or not you are in a call.
 *
 * These are one idea to a user and two implementations underneath: inside a
 * call they drive LiveKit, outside one they are a remembered preference with
 * nothing to apply them to yet. That split used to live as two plain refs
 * inside ChatApp.vue, which meant the only component that could read or write
 * them was ChatApp itself — so the Deafen row inside MicFlyout called the
 * LiveKit toggle instead, and that toggle opens with `if (!room) return`.
 * Clicking Deafen in the user panel outside a call did nothing at all.
 *
 * The preference is `selfAudio`, kept on this device. It used to be two refs
 * here that nothing else read: what you chose outside a call never reached
 * the call you joined, and a reload forgot it. Every join now starts from it,
 * and the call's own controls write it too (useVoice), so leaving a call keeps
 * what you had in it.
 *
 * "Outside a call" includes the gap while a dropped call reconnects: a press
 * there lands in `selfAudio`, and the rejoin starts from it.
 */
import { computed } from 'vue'
import { useVoice } from './useVoice'
import { selfAudio, setSelfAudio } from './selfAudio'
import { soundMute, soundUnmute, soundDeafen, soundUndeafen } from './useSocket'

export const useSelfAudio = () => {
  const { voice, toggleMute: callToggleMute, toggleDeafen: callToggleDeafen } = useVoice()

  /*
   * Deafening force-mutes — hearing nobody while still transmitting is a strange
   * state to leave someone in — so outside a call, deafened reads as muted too.
   * `selfAudio.muted` keeps the mute you had BEFORE deafening, which is what
   * undeafening restores, rather than always unmuting (wrong if you were muted
   * on purpose) or leaving you stuck muted (wrong if you weren't).
   */
  const muted    = computed(() => voice.connected ? voice.localMuted    : selfAudio.muted || selfAudio.deafened)
  const deafened = computed(() => voice.connected ? voice.localDeafened : selfAudio.deafened)

  const toggleMute = () => {
    if (voice.connected) { callToggleMute(); return }   // owns its own sounds
    if (muted.value) {
      // Unmuting while deafened would leave you transmitting audio you cannot
      // hear a reply to, so it lifts the deafen too.
      setSelfAudio({ muted: false, deafened: false })
      soundUnmute()
    } else {
      setSelfAudio({ muted: true })
      soundMute()
    }
  }

  const toggleDeafen = () => {
    if (voice.connected) { callToggleDeafen(); return }
    if (selfAudio.deafened) {
      setSelfAudio({ deafened: false })
      soundUndeafen()
    } else {
      setSelfAudio({ deafened: true })
      soundDeafen()
    }
  }

  return { muted, deafened, toggleMute, toggleDeafen }
}
