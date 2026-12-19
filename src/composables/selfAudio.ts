/**
 * Your own Mute and Deafen as you chose them, remembered on this device.
 *
 * Not what the microphone is doing right now — that is `voice.localMuted`,
 * which is also true between push-to-talk presses, under a server mute, and
 * when the microphone would not open. None of those is a choice, and keeping
 * them as one would leave someone muted in every call after the one where
 * their microphone failed. Only the Mute and Deafen controls write here.
 *
 * Before this, Mute and Deafen belonged to the call: every leave set both back
 * to off, a rejoin after a dropped connection opened the microphone whatever
 * they were, and what you chose outside a call never reached the call you then
 * joined. Now every join and every rejoin starts from this.
 *
 * `muted` is your own Mute, apart from Deafen: what undeafening gives back.
 * Deafened, the microphone is off whatever `muted` says.
 *
 * Kept apart from the Voice & Video settings: "Reset all" there is about
 * devices and levels, and should not undeafen anyone.
 */
import { reactive } from 'vue'

export interface SelfAudio {
  muted: boolean
  deafened: boolean
}

const KEY = 'sykord_self_audio'

const load = (): SelfAudio => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { muted: raw?.muted === true, deafened: raw?.deafened === true }
  } catch {
    return { muted: false, deafened: false }
  }
}

export const selfAudio = reactive<SelfAudio>(load())

export const setSelfAudio = (patch: Partial<SelfAudio>): void => {
  Object.assign(selfAudio, patch)
  try {
    localStorage.setItem(KEY, JSON.stringify({ muted: selfAudio.muted, deafened: selfAudio.deafened }))
  } catch { /* full, or private mode: it still holds until the page goes */ }
}

/** Whether a join should leave the microphone shut: muted, or deafened. */
export const holdsMicShut = (): boolean => selfAudio.muted || selfAudio.deafened
