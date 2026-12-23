/**
 * Voice & Video device/capture preferences. Persisted to localStorage and fed to
 * livekit-client when publishing the mic (and, in Phase 2, the camera). Separate
 * from useAppearance — these are device/IO concerns, not theming.
 */
import { reactive, computed } from 'vue'
import { permits } from './voicePermits'
import { useViewport } from './useViewport'

export type InputMode = 'voice' | 'ptt'

// 'standard'   = the browser's own suppression (the long-standing default).
// 'rnnoise'    = WASM model in the mic pipeline; Skycord turns the browser
//                filter OFF in that mode so the two can't double-process
//                each other.
// 'deepfilter' = DeepFilterNet 3, a stronger WASM model for the noise RNNoise
//                is weakest on (clatter, keyboards, reverberant rooms) — a
//                fourth mode alongside RNNoise, never a replacement for it.
//                Same double-processing rule as RNNoise.
export type NoiseMode = 'off' | 'standard' | 'rnnoise' | 'deepfilter'

// Which model, if any, needs a place in the mic graph. 'standard' and 'off'
// both leave the graph alone — 'standard' lets the browser filter the raw
// capture on its own, outside anything this app builds. Centralised here
// (rather than duplicated as a boolean in micChain/useVoice) because it's the
// one place a third mode would otherwise be missed.
export type NoiseNodeKind = 'off' | 'rnnoise' | 'deepfilter'
export const noiseNodeFor = (mode: NoiseMode): NoiseNodeKind =>
  mode === 'rnnoise' || mode === 'deepfilter' ? mode : 'off'

/**
 * The most a browser screen share may send, in kbps, or 'auto'. The steps are
 * the same as the desktop app's picker offers. It is a ceiling: the
 * connection still decides what is actually sent.
 */
export const SHARE_BITRATES = [1000, 2500, 4000, 6000, 8000, 12000] as const
export type ShareBitrate = 'auto' | typeof SHARE_BITRATES[number]

export interface VoiceSettings {
  inputDeviceId:    string   // '' = system default
  outputDeviceId:   string
  cameraDeviceId:   string
  inputVolume:      number   // 0..100 (mic gain, applied client-side)
  outputVolume:     number   // 0..100 (remote audio element volume)
  inputMode:        InputMode
  pttKey:           string   // e.g. 'Space' (KeyboardEvent.code)
  sensitivity:      number   // 0..100 voice-activity threshold
  noiseMode:        NoiseMode
  echoCancellation: boolean
  screenAudio:      boolean   // capture system/tab audio when screen sharing
  shareBitrate:     ShareBitrate // ceiling for a browser screen share; the app's picker has its own
  sharePreview:     boolean   // let people who hover you in a voice channel see a small still of your screen
  callHeightPx:     number    // call bar height in px (drag-resizable)
  showOwnCamera:    boolean   // render your own camera tile in the grid
  showNonVideo:     boolean   // render avatar tiles for participants without video
  alwaysPreviewVideo: boolean // show the camera preview before going live
  // Preferred media server for DM and group calls, '' = let the instance
  // decide. Channel calls ignore it: a voice channel's own override, or the
  // community default, wins there — the room has to be the same one for
  // everybody in it.
  defaultVoiceServer: string
}

const { isMobile, isCoarse } = useViewport()

/**
 * A phone: a small screen with a finger for a pointer, so no key to hold. Both
 * halves are asked — width alone would also catch a desktop window dragged
 * narrow, which still has its keyboard.
 */
export const noPushToTalkKey = computed(() => isMobile.value && isCoarse.value)

/**
 * The mode actually in force, as opposed to the one the person chose.
 *
 * The saved preference is never rewritten. Forcing push-to-talk by writing
 * `inputMode: 'ptt'` into settings would follow them out of the channel and
 * into every DM afterwards — a permission in one room silently reconfiguring
 * their whole client. So the preference stays theirs and this is what the
 * capture path reads.
 *
 * The same goes for a Push to Talk that is saved but cannot be used: on a phone
 * there is no key to hold, so the mic would stay shut for the whole call. There
 * it reads as voice activity. A channel that itself requires push-to-talk is
 * another matter and still wins — that is the hold-to-talk button, not a key.
 */
export const effectiveInputMode = (): InputMode => {
  if (!permits.voiceActivity) return 'ptt'
  return voiceSettings.inputMode === 'ptt' && noPushToTalkKey.value ? 'voice' : voiceSettings.inputMode
}

const KEY = 'sykord_voice'
const DEFAULTS: VoiceSettings = {
  inputDeviceId: '', outputDeviceId: '', cameraDeviceId: '',
  inputVolume: 100, outputVolume: 100,
  inputMode: 'voice', pttKey: 'Space', sensitivity: 30,
  noiseMode: 'standard', echoCancellation: true,
  screenAudio: true, shareBitrate: 'auto', showOwnCamera: true, showNonVideo: true,
  // On: what a screen share has always done. Off keeps the share but not the still.
  sharePreview: true,
  callHeightPx: 220,
  // On by default: going live with a camera you haven't checked is the kind of
  // mistake that's embarrassing rather than merely annoying.
  alwaysPreviewVideo: true,
  defaultVoiceServer: '',
}

const load = (): Partial<VoiceSettings> => {
  let raw: any = {}
  try { raw = JSON.parse(localStorage.getItem(KEY) || '{}') } catch { return {} }
  // Migrate the old boolean toggle to the three-way mode so saved settings
  // survive the upgrade: on → browser suppression, off → none.
  if (raw.noiseMode === undefined && raw.noiseSuppression !== undefined) {
    raw.noiseMode = raw.noiseSuppression ? 'standard' : 'off'
  }
  delete raw.noiseSuppression
  // The call bar height moved from a fraction of the column to plain px, so an
  // old 0.3 would otherwise be read as a 0.3px-tall bar.
  if (raw.callHeightPx === undefined) raw.callHeightPx = 220
  delete raw.callHeightPct
  // Only a step that is offered counts. Anything else — stale, edited, from a
  // build with other steps — is Auto, never a number nobody chose.
  if (raw.shareBitrate !== undefined && !(SHARE_BITRATES as readonly unknown[]).includes(raw.shareBitrate)) raw.shareBitrate = 'auto'
  return raw
}

export const voiceSettings = reactive<VoiceSettings>({ ...DEFAULTS, ...load() })

export const setVoiceSettings = (patch: Partial<VoiceSettings>) => {
  Object.assign(voiceSettings, patch)
  localStorage.setItem(KEY, JSON.stringify(voiceSettings))
}

export const resetVoiceSettings = () => setVoiceSettings({ ...DEFAULTS })

// Sensitivity 0..100 → the same 0..1 scale the level meter draws on. Single
// source of truth for the meter's marker, the speaking ring and the gate that
// actually runs on the published track, so all three agree on "loud enough".
// 0 means the gate never closes.
export const gateThreshold = () => (voiceSettings.sensitivity / 100) * 0.5

// Whether the mic needs the processing chain at all. A user with suppression
// off, no gate and unity gain gets the raw capture — no AudioContext, no
// worklet, nothing to fail.
export const micChainNeeded = () =>
  noiseNodeFor(voiceSettings.noiseMode) !== 'off' ||
  voiceSettings.sensitivity > 0 ||
  voiceSettings.inputVolume !== 100

// Capture constraints for livekit-client's mic track, derived from the settings.
export const micCaptureOptions = () => ({
  deviceId: voiceSettings.inputDeviceId || undefined,
  // Mono. Voice codecs are mono anyway, and a stereo capture left RNNoise
  // (which processes one channel) cleaning one ear while the other passed
  // through raw — audible as "noise only in my left ear".
  channelCount: 1,
  echoCancellation: voiceSettings.echoCancellation,
  // In 'rnnoise' or 'deepfilter' mode the browser filter is deliberately off —
  // a model does the work downstream, and stacking both degrades the voice.
  noiseSuppression: voiceSettings.noiseMode === 'standard',
  autoGainControl: true,
})

export const useVoiceSettings = () => ({ voiceSettings, setVoiceSettings, resetVoiceSettings })
