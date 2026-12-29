/**
 * Why a call's microphone button is shut, or null when it works: one rule for
 * the call screen's circle and the bar's button, so that they never differ.
 */
import type { MicState } from './micState'

export const callMicLock = (s: {
  /** The join said a moderator muted you. */
  serverMuted: boolean
  /** The live grant allows a microphone. */
  audioPermitted: boolean
  pushToTalk: boolean
  mic: MicState
}): string | null =>
  s.serverMuted || !s.audioPermitted ? 'Muted by the server'
  // The bar is then the only way to transmit (Hold to talk, on the screen).
  : s.pushToTalk ? 'This channel uses push to talk'
  : s.mic === 'insecure' ? 'No microphone'
  : null
